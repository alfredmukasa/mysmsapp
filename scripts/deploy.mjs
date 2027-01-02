/**
 * Deploy one environment, in an order that is safe to repeat:
 *   resources → database migrations → Worker, app and container.
 *
 *   node scripts/deploy.mjs staging --check    build and validate only; no account needed
 *   node scripts/deploy.mjs staging --plan     also look up resources, and show what would change
 *   node scripts/deploy.mjs staging            deploy
 *   CONFIRM_PRODUCTION=yes node scripts/deploy.mjs production
 *
 * Settings come from the environment, and secret keys from `.secrets.<environment>`, a file
 * git ignores (see docs/CLOUDFLARE.md). Key values are never printed.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openAddresses } from './private-buckets.mjs';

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
  if ((production || env.MAIL_FROM) && !/^https:\/\/[^/]+$/.test(env.PUBLIC_ORIGIN ?? '')) fail('Production, and accounts anywhere, need PUBLIC_ORIGIN, like https://app.example.com (no trailing slash).');
  if (!env.MAIL_FROM) console.warn('\n! MAIL_FROM is not set: accounts, video and server conversion will stay switched off.');
}

/** The secret keys this deployment needs, by name. Refuses to go on without one, before anything changes. */
const secretsFile = `.secrets.${environment}`;
const on = (key) => env[key] === 'on';
const needed = [
  ...(env.MAIL_FROM ? ['AUTH_SECRET'] : []),
  ...(on('GOOGLE_SIGN_IN') ? ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] : []),
  ...(on('APPLE_SIGN_IN') ? ['APPLE_CLIENT_ID', 'APPLE_CLIENT_SECRET'] : []),
  ...(on('FACEBOOK_SIGN_IN') ? ['FACEBOOK_CLIENT_ID', 'FACEBOOK_CLIENT_SECRET'] : []),
  ...(on('DROPBOX_FILES') ? ['DROPBOX_KEY', 'DROPBOX_SECRET'] : []),
  ...(on('ONEDRIVE_FILES') ? ['MICROSOFT_ID', 'MICROSOFT_SECRET'] : []),
  ...(on('PAYMENTS') ? ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'] : []),
];
if (needed.length && !plan) {
  const text = () => (fs.existsSync(secretsFile) ? fs.readFileSync(secretsFile, 'utf8') : '');
  const value = (key) => new RegExp(`^${key}=(.+)$`, 'm').exec(text())?.[1].trim() ?? '';
  if (needed.includes('AUTH_SECRET') && !value('AUTH_SECRET')) {
    // Signs sessions. Keep the file: a new value signs everybody out.
    fs.appendFileSync(secretsFile, `${text() && !text().endsWith('\n') ? '\n' : ''}AUTH_SECRET=${randomBytes(32).toString('hex')}\n`, { mode: 0o600 });
    console.log(`\n  A new AUTH_SECRET was made and saved in ${secretsFile}. Keep that file safe.`);
  }
  if (fs.existsSync(secretsFile)) fs.chmodSync(secretsFile, 0o600);
  const missing = needed.filter((key) => !value(key));
  if (missing.length) fail(`${secretsFile} has no ${missing.join(', ')}. Add a line like NAME=value for each.`);
  if (!production && /^(sk|rk)_live_/.test(value('STRIPE_SECRET_KEY'))) fail('That is a live Stripe key. Staging uses test keys only.');
  if (production && /^(sk|rk)_test_/.test(value('STRIPE_SECRET_KEY'))) fail('That is a Stripe test key. On the live site anybody could get a plan with Stripe’s public test card. Use the live key.');
}

step('Checking resources');
const ensure = (kind, found, create) => {
  if (found) { console.log(`  ${kind}: exists`); return; }
  console.log(`  ${kind}: ${plan ? 'would be created' : 'creating'}`);
  if (!plan) run(create);
};
const database = () => read(['d1', 'list', '--name', name('db')]).find((d) => d.name === name('db'));
ensure('database', database(), ['d1', 'create', '--name', name('db')]);
// Shared files wait in "quarantine" until they were checked; only checked copies are in "approved". None of the three
// is ever made public: no public address, no address of their own, and only the Worker can read them.
for (const [part, what] of [['files', 'file storage'], ['quarantine', 'storage for files that wait for their check'], ['approved', 'storage for checked files']]) {
  const found = read(['r2', 'buckets', 'list', '--name-contains', name(part)]);
  ensure(what, (found.buckets ?? found).some((b) => b.name === name(part)), ['r2', 'buckets', 'create', '--name', name(part)]);
}
if (!plan && process.env.SECURE_SHARING === 'on') {
  const open = openAddresses(['files', 'quarantine', 'approved'].map(name), read);
  if (open.length) fail(`File sharing needs storage that nobody can reach:\n  ${open.join('\n  ')}\nTurn public access off in Cloudflare (R2 → the bucket → Settings), then publish again.`);
  console.log('  storage: private');
}
const queues = read(['queues', 'list']);
ensure('queue', queues.some((q) => q.queue_name === name('jobs')), ['queues', 'create', '--queue-name', name('jobs')]);
if (plan) { console.log('\nPlan only. Nothing was changed.'); process.exit(0); }

// The Worker deletes files itself; these rules catch anything it misses, and where two fit, the first to act wins.
// Files people keep are under uploads/ and stay for up to 30 days (TIERS in worker/src/plan.ts). Files sent with a
// link of the first version of sharing are under sent/, for up to 40 days (worker/src/sharing/legacy.ts).
const age = (days) => ({ condition: { type: 'Age', maxAge: days * 86400 } });
run(['r2', 'buckets', 'lifecycle', 'replace', name('files'), '--force', '--rules', JSON.stringify([
  ...['results/', 'shares/'].map((prefix) => ({ id: `expire-${prefix.slice(0, -1)}`, enabled: true, conditions: { prefix }, deleteObjectsTransition: age(3) })),
  { id: 'expire-uploads', enabled: true, conditions: { prefix: 'uploads/' }, deleteObjectsTransition: age(32), abortMultipartUploadsTransition: age(2) },
  { id: 'expire-everything', enabled: true, conditions: { prefix: '' }, deleteObjectsTransition: age(45), abortMultipartUploadsTransition: age(8) },
])]);
// Shared files end after 7 days at most. Should the Worker ever fail to delete one, storage does it a day later. The
// small notes under closed/ say which transfers are over, and have to outlast every copy the database can be put back to.
run(['r2', 'buckets', 'lifecycle', 'replace', name('quarantine'), '--force', '--rules', JSON.stringify([
  { id: 'expire-everything', enabled: true, conditions: { prefix: '' }, deleteObjectsTransition: age(9), abortMultipartUploadsTransition: age(2) },
])]);
run(['r2', 'buckets', 'lifecycle', 'replace', name('approved'), '--force', '--rules', JSON.stringify([
  ...[...'0123456789abcdef'].map((prefix) => ({ id: `expire-${prefix}`, enabled: true, conditions: { prefix }, deleteObjectsTransition: age(9) })),
  { id: 'expire-closed', enabled: true, conditions: { prefix: 'closed/' }, deleteObjectsTransition: age(45) },
])]);

const db = database();
if (!db) fail('The database was not found after creating it.');
env.D1_DATABASE_ID = db.uuid;
step('Database restore point (keep this for a rollback)');
run(['d1', 'time-travel', 'get-bookmark', db.uuid]);
step('Applying migrations');
run(['d1', 'migrations', 'apply', db.uuid, '--mode', environment]);

step(`Deploying ${environment}`);
run(['deploy', '--mode', environment, ...(needed.length ? ['--secrets-file', secretsFile] : []), '--message', `${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain') ? ' + local changes' : ''}`]);
console.log(`\n✔ Deployed. Now check it:\n  npm run smoke -- ${env.PUBLIC_ORIGIN || 'https://<the address printed above>'}`);
