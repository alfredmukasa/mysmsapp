/**
 * The whole app on this machine for browser tests: the Worker, D1, R2 and Queues
 * (simulated), the real Linux container, and stand-ins for the outside world: a host for test
 * videos, an inbox and a payment service.
 *
 *   node e2e/stack.mjs           PORT=5188, mocks on PORT+1
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pretendStripe, sign } from './pretend-stripe.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const port = Number(process.env.PORT) || 5188;
const mocks = `http://localhost:${port + 1}`;
const fixtures = path.join(root, 'backend/test/fixtures');

/* ---- inbox and payments ---- */
const SIGNING = 'whsec_only_for_this_machine';
const inbox = [];
const stripe = pretendStripe({ payUrl: `${mocks}/pay` });
const read = async (req) => { const parts = []; for await (const p of req) parts.push(p); return Buffer.concat(parts).toString(); };
const page = (res, title, button) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!doctype html><link rel="icon" href="data:,"><title>${title}</title><h1>${title}</h1><form method="post"><button>${button}</button></form>`); };
/** True when it answered. */
async function outside(req, res, url) {
  const at = `${req.method} ${url.pathname}`;
  const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); return true; };
  const to = (location) => { res.writeHead(303, { location }); res.end(); return true; };
  if (at === 'POST /mail') { inbox.push(JSON.parse(await read(req))); return json({}); }
  if (at === 'GET /mail') return json(inbox.filter((m) => m.to === url.searchParams.get('to')));
  if (url.pathname.startsWith('/v1/')) {
    const reply = await stripe.handle(new Request(url, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await read(req) }));
    res.writeHead(reply.status, { 'content-type': 'application/json' }); res.end(await reply.text());
    return true;
  }
  const tell = async (type, object) => { const text = stripe.event(type, object); await fetch(`http://localhost:${port}/api/billing/webhook`, { method: 'POST', body: text, headers: { 'stripe-signature': await sign(text, SIGNING) } }); };
  const [, what, id] = /^\/(pay|manage|change)\/(\w+)$/.exec(url.pathname) ?? [];
  if (what && req.method === 'GET') { 
    const session = stripe.state.sessions.find((s) => s.id === id);
    const cents = stripe.state.prices.find((p) => p.id === session?.price)?.unit_amount ?? 600;
    const [title, button] = { pay: ['Pretend payment page', `Pay $${(cents / 100).toFixed(2)}`], manage: ['Pretend plan page', 'Cancel plan'], change: ['Pretend change page', 'Change to Max'] }[what];
    page(res, title, button);
    return true;
  }
  if (what === 'pay') { const session = stripe.state.sessions.find((s) => s.id === id); await tell('customer.subscription.created', stripe.pay(id)); return to(session.success_url); }
  if (what === 'change') { await tell('customer.subscription.updated', stripe.change()); return to(url.searchParams.get('back')); }
  if (what === 'manage') { for (const s of stripe.state.subscriptions) if (s.customer === id) { s.cancel_at_period_end = true; await tell('customer.subscription.updated', s); } return to(url.searchParams.get('back')); }
  return false;
}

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
  LOCAL_MAIL: mocks, STRIPE_WEBHOOK_SECRET: SIGNING,
  // With a sandbox key in the environment, the real Stripe is used instead of the stand-in.
  ...(process.env.STRIPE_SECRET_KEY ? {} : { LOCAL_PAYMENTS: mocks, STRIPE_SECRET_KEY: 'sk_test_only_for_this_machine' }),
  JOBS_USER_DAILY: '50', FREE_MAX_SECONDS: '60',
};
const cf = path.join(root, 'node_modules/.bin/cf');
const migrated = spawnSync(cf, ['d1', 'migrations', 'apply', '00000000-0000-4000-8000-000000000002', '--local', '--mode', 'test'], { cwd: root, env, stdio: 'inherit' });
if (migrated.status) process.exit(migrated.status);
const dev = spawn(cf, ['dev', '--mode', 'test', '--', '--port', String(port), '--strictPort'], { cwd: root, env, stdio: 'inherit' });
dev.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => dev.kill(signal));
