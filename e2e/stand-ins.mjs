/**
 * A pretend inbox and payment service for running the app on this machine: nothing is sent and nothing
 * is charged. Used by the browser tests (stack.mjs) and by `npm run dev` (scripts/local.mjs).
 */
import fs from 'node:fs';
import { pretendStripe, sign } from './pretend-stripe.mjs';

export const SIGNING = 'whsec_only_for_this_machine';

/** `app` gives the app's address, `self` is where these answer. With `file`, bought plans survive a restart. */
export function standIns({ app, self, file }) {
  const inbox = [];
  const stripe = pretendStripe({ payUrl: `${self}/pay` });
  const KINDS = ['prices', 'customers', 'subscriptions', 'sessions', 'portals'];
  if (file && fs.existsSync(file)) { const old = JSON.parse(fs.readFileSync(file, 'utf8')); for (const k of KINDS) stripe.state[k].push(...(old[k] ?? [])); }
  const keep = () => { if (file) fs.writeFileSync(file, JSON.stringify(Object.fromEntries(KINDS.map((k) => [k, stripe.state[k]])))); };
  const read = async (req) => { const parts = []; for await (const p of req) parts.push(p); return Buffer.concat(parts).toString(); };
  const page = (res, title, button) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!doctype html><link rel="icon" href="data:,"><title>${title}</title><h1>${title}</h1><form method="post"><button>${button}</button></form>`); };
  /** True when it answered. */
  async function answer(req, res, url) {
    const at = `${req.method} ${url.pathname}`;
    const json = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); return true; };
    const to = (location) => { keep(); res.writeHead(303, { location }); res.end(); return true; };
    if (at === 'POST /mail') { inbox.push(JSON.parse(await read(req))); return json({}); }
    if (at === 'GET /mail') return json(inbox.filter((m) => m.to === url.searchParams.get('to')));
    if (url.pathname.startsWith('/v1/')) {
      const reply = await stripe.handle(new Request(url, { method: req.method, headers: req.headers, body: req.method === 'GET' ? undefined : await read(req) }));
      res.writeHead(reply.status, { 'content-type': 'application/json' }); res.end(await reply.text()); keep();
      return true;
    }
    const tell = async (type, object) => { const text = stripe.event(type, object); await fetch(`${app()}/api/billing/webhook`, { method: 'POST', body: text, headers: { 'stripe-signature': await sign(text, SIGNING) } }); };
    const [, what, id] = /^\/(pay|manage|change)\/(\w+)$/.exec(url.pathname) ?? [];
    if (what && req.method === 'GET') {
      const session = stripe.state.sessions.find((s) => s.id === id);
      const cents = stripe.state.prices.find((p) => p.id === session?.price)?.unit_amount ?? 600;
      const [title, button] = { pay: ['Pretend payment page', `Pay $${(cents / 100).toFixed(2)}`], manage: ['Pretend plan page', 'Cancel plan'], change: ['Pretend change page', 'Change to Max'] }[what];
      page(res, title, button);
      return true;
    }
    if (what === 'pay') { const session = stripe.state.sessions.find((s) => s.id === id); await tell('customer.subscription.created', stripe.pay(id)); return to(session.success_url); }
    if (what === 'change') { await tell('customer.subscription.updated', stripe.change(id)); return to(url.searchParams.get('back')); }
    if (what === 'manage') { for (const s of stripe.state.subscriptions) if (s.customer === id) { s.cancel_at_period_end = true; await tell('customer.subscription.updated', s); } return to(url.searchParams.get('back')); }
    return false;
  }
  return answer;
}
