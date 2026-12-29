/**
 * Real Stripe with test money, on this machine. Used when `.env.stripe.local` holds a test key.
 * Stripe can't send messages to a computer at home, so they are fetched here and handed to the app,
 * signed the way Stripe signs them. Nothing has to be installed for it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { sign } from '../e2e/pretend-stripe.mjs';

const KINDS = ['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'invoice.paid', 'invoice.payment_failed'];

/** The test key, or nothing. A live key is refused: this copy is for trying things out. */
export function testKey(root) {
  const file = path.join(root, '.env.stripe.local');
  const key = fs.existsSync(file) ? /^\s*STRIPE_SECRET_KEY\s*=\s*["']?([^\s"']+)/m.exec(fs.readFileSync(file, 'utf8'))?.[1] : undefined;
  if (!key) return undefined;
  if (/^(sk|rk)_test_/.test(key)) return key;
  console.warn('  .env.stripe.local does not hold a test key, so payments stay pretend.');
  return undefined;
}

/** Its public half, which the phone app needs for Stripe's payment panel. Without it the app sends people to the website. */
export function publishableKey(root) {
  const file = path.join(root, '.env.stripe.local');
  return fs.existsSync(file) ? /^\s*STRIPE_PUBLISHABLE_KEY\s*=\s*["']?(pk_test_[^\s"']+)/m.exec(fs.readFileSync(file, 'utf8'))?.[1] : undefined;
}

/** Hands every new message to the app, once each. Returns a function that stops it. */
export function passMessagesOn({ key, secret, app, every = 10_000, stripe = 'https://api.stripe.com' }) {
  const done = new Set(); const since = Math.floor(Date.now() / 1000) - 60;
  let busy = false; let said = false;
  const look = async () => {
    if (busy) return;
    busy = true;
    try {
      const q = new URLSearchParams({ limit: '100', 'created[gte]': String(Math.max(since, Math.floor(Date.now() / 1000) - 3600)) });
      KINDS.forEach((k, i) => q.append(`types[${i}]`, k));
      const r = await fetch(`${stripe}/v1/events?${q}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(`Stripe answered ${r.status}`);
      for (const event of (await r.json()).data.reverse()) {
        if (done.has(event.id)) continue;
        const text = JSON.stringify(event);
        const sent = await fetch(`${app()}/api/billing/webhook`, { method: 'POST', body: text, headers: { 'stripe-signature': await sign(text, secret) }, signal: AbortSignal.timeout(20_000) });
        if (sent.ok) done.add(event.id); // otherwise it is tried again
      }
      said = false;
    } catch (e) {
      if (!said) console.warn(`  Messages from Stripe can't be fetched right now (${e.message}). Trying again.`);
      said = true;
    } finally { busy = false; }
  };
  const timer = setInterval(look, every); timer.unref?.();
  return () => clearInterval(timer);
}
