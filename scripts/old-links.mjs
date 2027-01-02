/**
 * Looks at what is left of the first version of file sharing, where a link was enough to open a file. It only reads:
 * nothing is changed, and no link, name or address is printed. Those links open nothing any more, and each file is
 * deleted at its own end by the Worker.
 *   node scripts/old-links.mjs local | staging | production
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const where = process.argv[2];
if (!['local', 'staging', 'production'].includes(where)) { console.error('Say where: local, staging or production.'); process.exit(1); }
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const cf = (args) => execFileSync(path.join(root, 'node_modules/.bin/cf'), args, { cwd: root, encoding: 'utf8', env: { ...process.env, MYSMS_CF: '1', CI: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
const sql = `SELECT status, COUNT(*) AS links, COALESCE(SUM(size), 0) AS bytes, COALESCE(MIN(expires_at), 0) AS first_end, COALESCE(MAX(expires_at), 0) AS last_end FROM transfers GROUP BY status`;
/** On this machine the database is a file, which is opened for reading only. */
async function here() {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = path.join(root, '.cloudflare/state/v3/d1/miniflare-D1DatabaseObject');
  for (const file of existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite') : []) {
    const db = new DatabaseSync(path.join(dir, file), { readOnly: true });
    try { if (db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'transfers'`).get()) return db.prepare(sql).all(); } finally { db.close(); }
  }
  return null;
}
function there() {
  const id = JSON.parse(cf(['d1', 'list', '--name', `mysmsapp-db-${where}`])).find((d) => d.name === `mysmsapp-db-${where}`)?.uuid;
  if (!id) return null;
  const out = JSON.parse(cf(['d1', 'query', id, '--sql', sql]));
  return (Array.isArray(out) ? out[0]?.results : out.results ?? out.result?.[0]?.results) ?? [];
}
const rows = where === 'local' ? await here() : there();
if (!rows) { console.error('There is no such database.'); process.exit(1); }
console.log(`Old links in ${where}: ${rows.reduce((n, r) => n + r.links, 0)}`);
for (const r of rows) console.log(`  ${r.status}: ${r.links}, ${(r.bytes / 1048576).toFixed(1)} MB, the last one ends ${new Date(r.last_end).toISOString().slice(0, 10)}`);
