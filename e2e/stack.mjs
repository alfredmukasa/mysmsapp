/**
 * The whole app on this machine for browser tests: the Worker, D1, R2 and Queues
 * (simulated), the real Linux container, and stand-ins for the outside world: a host for test
 * videos, an inbox and a payment service.
 *
 * The malware check is pretend (pretend-scanner.mjs); the real one has a test of its own, scanner/test/real.js.
 *
 *   node e2e/stack.mjs           PORT=5188, mocks on PORT+1, pretend scanner on PORT+2
 *   NO_DOCKER=1 ...              without the container: everything but video, transcripts and server conversion
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pretendScanner } from './pretend-scanner.mjs';
import { SIGNING, standIns } from './stand-ins.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const port = Number(process.env.PORT) || 5188;
const mocks = `http://localhost:${port + 1}`;
const fixtures = path.join(root, 'backend/test/fixtures');

const scannerToken = randomUUID();
await pretendScanner({ port: port + 2, token: scannerToken, slow: 300 });
const outside = standIns({ app: () => `http://localhost:${port}`, self: mocks });

/* ---- fixture videos ---- */
http.createServer(async (req, res) => {
  const url = new URL(req.url, mocks);
  if (await outside(req, res, url).catch((e) => { console.error(e); res.writeHead(500); res.end(); return true; })) return undefined;
  if (url.pathname === '/to-internal.mp4') { res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }); return res.end(); }
  const file = path.join(fixtures, path.basename(url.pathname));
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  const size = fs.statSync(file).size;
  const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
  const start = range ? Number(range[1]) : 0;
  const end = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  res.writeHead(range ? 206 : 200, { 'content-type': 'video/mp4', 'content-length': end - start + 1, 'accept-ranges': 'bytes', ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) });
  if (req.method === 'HEAD') return res.end();
  return fs.createReadStream(file, { start, end }).pipe(res);
}).listen(port + 1);

const env = {
  ...process.env, MYSMS_CF: '1', EGRESS_FIXTURE_ORIGIN: mocks, ADMIN_EMAILS: process.env.ADMIN_EMAILS || 'admin@example.test', CONFIRM_EMAIL: process.env.CONFIRM_EMAIL || '',
  PUBLIC_ORIGIN: `http://localhost:${port}`, LOCAL_MAIL: mocks, STRIPE_WEBHOOK_SECRET: SIGNING,
  // With a sandbox key in the environment, the real Stripe is used instead of the stand-in.
  ...(process.env.STRIPE_SECRET_KEY ? {} : { LOCAL_PAYMENTS: mocks, STRIPE_SECRET_KEY: 'sk_test_only_for_this_machine' }),
  JOBS_USER_DAILY: '50', FREE_MAX_SECONDS: '60',
  LOCAL_SCANNER: `http://127.0.0.1:${port + 2}`, LOCAL_SCANNER_TOKEN: scannerToken,
  ...(process.env.NO_DOCKER === '1' ? { MEDIA_CONTAINER: 'off' } : {}),
};
const cf = path.join(root, 'node_modules/.bin/cf');
const migrated = spawnSync(cf, ['d1', 'migrations', 'apply', '00000000-0000-4000-8000-000000000002', '--local', '--mode', 'test'], { cwd: root, env, stdio: 'inherit' });
if (migrated.status) process.exit(migrated.status);
const dev = spawn(cf, ['dev', '--mode', 'test', '--', '--port', String(port), '--strictPort'], { cwd: root, env, stdio: 'inherit' });
dev.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => dev.kill(signal));
