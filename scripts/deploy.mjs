/**
 * Deploy one environment, in an order that is safe to repeat:
 *   resources → database migrations → Worker, app and container.
 *
 *   node scripts/deploy.mjs staging --check    build and validate only; no account needed
 *   node scripts/deploy.mjs staging --plan     also look up resources, and show what would change
 *   node scripts/deploy.mjs staging            deploy
 *   CONFIRM_PRODUCTION=yes node scripts/deploy.mjs production
 *
 * Settings come from the environment (see docs/CLOUDFLARE.md). The app
 * itself needs no secrets.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
process.chdir(root);
const [environment, ...flags] = process.argv.slice(2);
const check = flags.includes('--check');
const plan = flags.includes('--plan');
const fail = (message) => { console.error(`\n✖ ${message}`); process.exit(1); };
const step = (message) => console.log(`\n▸ ${message}`);

if (!['staging', 'production'].includes(environment)) fail('Say which environment: staging or production.');
const production = environment === 'production';
const name = (part) => `mysmsapp-${part}-${environment}`;
const env = { ...process.env, MYSMS_CF: '1' };
const cf = path.join(root, 'node_modules/.bin/cf');
const run = (args) => { const r = spawnSync(cf, args, { stdio: 'inherit', env }); if (r.status) fail(`cf ${args.slice(0, 3).join(' ')} failed. Nothing after this step was changed.`); };
const read = (args) => JSON.parse(execFileSync(cf, args, { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'inherit'] }));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

if (check) {
  if (production) env.MYSMS_BUILD_ONLY = '1';
  step(`Building and validating ${environment}`);
  // Leave no unconfirmed build behind that `cf deploy --prebuilt` could upload.
  process.on('exit', () => fs.rmSync('.cloudflare/output', { recursive: true, force: true }));
  run(['deploy', '--mode', environment, '--dry-run']);
  process.exit(0);
}

if (!plan) {
  if (production && env.CONFIRM_PRODUCTION !== 'yes') fail('Production needs CONFIRM_PRODUCTION=yes.');
  if (production && git('status', '--porcelain')) fail('Commit your changes first, so the release can be traced and rolled back.');
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) console.warn('\n! ACCESS_TEAM_DOMAIN and ACCESS_AUD are not set: video and server conversion will stay switched off.');
  if (production && !/^https:\/\/[^/]+$/.test(env.PUBLIC_ORIGIN ?? '')) fail('Production needs PUBLIC_ORIGIN, like https://app.example.com (no trailing slash).');
}

step('Checking resources');
const ensure = (kind, found, create) => {
  if (found) { console.log(`  ${kind}: exists`); return; }
  console.log(`  ${kind}: ${plan ? 'would be created' : 'creating'}`);
  if (!plan) run(create);
};
const database = () => read(['d1', 'list', '--name', name('db')]).find((d) => d.name === name('db'));
ensure('database', database(), ['d1', 'create', '--name', name('db')]);
const buckets = read(['r2', 'buckets', 'list', '--name-contains', name('files')]);
ensure('file storage', (buckets.buckets ?? buckets).some((b) => b.name === name('files')), ['r2', 'buckets', 'create', '--name', name('files')]);
const queues = read(['queues', 'list']);
ensure('queue', queues.some((q) => q.queue_name === name('jobs')), ['queues', 'create', '--queue-name', name('jobs')]);
if (plan) { console.log('\nPlan only. Nothing was changed.'); process.exit(0); }

// The Worker deletes files itself; these rules catch anything it misses.
const age = (days) => ({ condition: { type: 'Age', maxAge: days * 86400 } });
run(['r2', 'buckets', 'lifecycle', 'replace', name('files'), '--force', '--rules', JSON.stringify([
  { id: 'expire-everything', enabled: true, conditions: { prefix: '' }, deleteObjectsTransition: age(3), abortMultipartUploadsTransition: age(2) },
])]);

const db = database();
if (!db) fail('The database was not found after creating it.');
env.D1_DATABASE_ID = db.uuid;
step('Database restore point (keep this for a rollback)');
run(['d1', 'time-travel', 'get-bookmark', db.uuid]);
step('Applying migrations');
run(['d1', 'migrations', 'apply', db.uuid, '--mode', environment]);

step(`Deploying ${environment}`);
run(['deploy', '--mode', environment, '--message', `${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain') ? ' + local changes' : ''}`]);
console.log(`\n✔ Deployed. Now check it:\n  npm run smoke -- ${env.PUBLIC_ORIGIN || 'https://<the address printed above>'}`);
