/**
 * The monthly plan, sold by Stripe. Cards are only ever typed on Stripe's own pages. A message from
 * Stripe is used as a hint that something changed: the truth is then read back from Stripe, so
 * messages that arrive late, twice or out of order cannot leave the wrong plan behind.
 */
import Stripe from 'stripe';
import type { User } from './auth.ts';
import { ApiError, DAY_MS, json, log, readText } from './http.ts';
import { PLAN } from './plan.ts';

const APP = 'mysmsapp';
const LOOKUP = `mysms_monthly_${PLAN.currency}_${PLAN.cents}`;
/** Software used online, for personal use. Stripe needs it to work out sales tax, which it does by default on newer accounts. */
const TAX_CODE = 'txcd_10103000';
/** Room for a renewal to be charged and reported, and for a failed card to be fixed. */
const GRACE_MS = 3 * DAY_MS;

type Row = { user_id: string; customer_id: string | null; subscription_id: string | null; status: string; paid_until: number; cancel_at_end: number; checkout_id: string | null };
const rowOf = (env: Env, userId: string) => env.DB.prepare('SELECT * FROM subscriptions WHERE user_id = ?').bind(userId).first<Row>();

export const paymentsReady = (env: Env) => Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET)
  // Real money only in production, whatever key was typed in elsewhere.
  && (env.ENVIRONMENT === 'production' || !/^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY));

function stripeFor(env: Env): Stripe {
  if (!paymentsReady(env)) throw new ApiError(503, 'The monthly plan is not on sale yet.', 'payments_unavailable');
  const local = env.ENVIRONMENT === 'local' && env.LOCAL_PAYMENTS ? new URL(env.LOCAL_PAYMENTS) : null;
  return new Stripe(env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient((...a: Parameters<typeof fetch>) => fetch(...a)), maxNetworkRetries: 2, timeout: 20_000, telemetry: false,
    ...(local ? { protocol: 'http' as const, host: local.hostname, port: local.port } : {}),
  });
}

/** Created the first time it is needed, so there is nothing to set up by hand. */
async function price(stripe: Stripe): Promise<string> {
  const { data: [known] } = await stripe.prices.list({ lookup_keys: [LOOKUP], active: true, limit: 1, expand: ['data.product'] });
  if (!known) return (await stripe.prices.create({ currency: PLAN.currency, unit_amount: PLAN.cents, recurring: { interval: 'month' }, lookup_key: LOOKUP, product_data: { name: 'My SMS App monthly plan', tax_code: TAX_CODE } }, { idempotencyKey: `${LOOKUP}-${TAX_CODE}` })).id;
  const product = known.product as Stripe.Product;
  if (!product.tax_code) await stripe.products.update(product.id, { tax_code: TAX_CODE });
  return known.id;
}

async function customer(env: Env, stripe: Stripe, user: User): Promise<string> {
  const known = (await rowOf(env, user.id))?.customer_id;
  if (known) return known;
  const made = await stripe.customers.create({ email: user.email, metadata: { app: APP, user_id: user.id } }, { idempotencyKey: `customer-${user.id}` });
  await env.DB.prepare('INSERT INTO subscriptions (user_id, customer_id, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (user_id) DO UPDATE SET customer_id = ?2, updated_at = ?3').bind(user.id, made.id, Date.now()).run();
  return made.id;
}

/** How long this subscription pays for. */
function paidUntil(s: Stripe.Subscription): number {
  const item = s.items.data[0];
  if (!item) return 0;
  if (s.status === 'active' || s.status === 'trialing') return item.current_period_end * 1000 + GRACE_MS;
  // The card failed: Stripe already moved to the new month, which is not paid.
  if (s.status === 'past_due') return item.current_period_start * 1000 + GRACE_MS;
  return 0;
}

/** Read this person's plan from Stripe and remember it. */
async function sync(env: Env, stripe: Stripe, customerId: string): Promise<void> {
  const { data } = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 20 });
  const ours = data.filter((s) => s.metadata.app === APP).sort((a, b) => paidUntil(b) - paidUntil(a) || b.created - a.created);
  const best = ours[0];
  await env.DB.prepare('UPDATE subscriptions SET subscription_id = ?2, status = ?3, paid_until = ?4, cancel_at_end = ?5, updated_at = ?6 WHERE customer_id = ?1')
    .bind(customerId, best?.id ?? null, best?.status ?? 'none', best ? paidUntil(best) : 0, best && (best.cancel_at_period_end || best.cancel_at) ? 1 : 0, Date.now()).run();
  if (ours.filter((s) => paidUntil(s) > Date.now()).length > 1) log('billing.two_plans', { status: best.status });
}

/** Stripe's reasons can name the customer, so people see a plain sentence and the log gets the code. */
async function withStripe<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (e) {
    if (e instanceof ApiError) throw e;
    log('billing.failed', { type: (e as { type?: string }).type ?? (e as Error).name, code: (e as { code?: string }).code, reason: String((e as Error).message).replace(/\S+@\S+/g, '…').slice(0, 200) });
    throw new ApiError(502, 'The payment service did not answer. Nothing was charged. Try again in a moment.', 'payments_failed');
  }
}

/** Where to pay. One checkout is open at a time, so two tabs cannot buy two plans. */
export const checkout = (env: Env, user: User, origin: string) => withStripe(async () => {
  const stripe = stripeFor(env);
  const customerId = await customer(env, stripe, user);
  await sync(env, stripe, customerId);
  const row = (await rowOf(env, user.id))!;
  if (row.paid_until > Date.now() || row.status === 'past_due') throw new ApiError(409, 'You already have the monthly plan.', 'has_plan');
  if (row.checkout_id) {
    const earlier = await stripe.checkout.sessions.retrieve(row.checkout_id);
    if (earlier.status === 'open' && earlier.url) return json({ url: earlier.url });
  }
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription', customer: customerId, client_reference_id: user.id,
    line_items: [{ price: await price(stripe), quantity: 1 }],
    subscription_data: { metadata: { app: APP, user_id: user.id } },
    success_url: `${origin}/account?paid=1`, cancel_url: `${origin}/account`,
  }, { idempotencyKey: `checkout-${user.id}-${row.checkout_id ?? 'first'}` });
  await env.DB.prepare('UPDATE subscriptions SET checkout_id = ? WHERE user_id = ?').bind(session.id, user.id).run();
  return json({ url: session.url });
});

/** Stripe's page for changing the card, seeing receipts and cancelling. */
export const portal = (env: Env, user: User, origin: string) => withStripe(async () => {
  const stripe = stripeFor(env);
  const row = await rowOf(env, user.id);
  if (!row?.customer_id) throw new ApiError(404, 'You do not have a plan yet.', 'no_plan');
  const { data } = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const configuration = data.find((c) => c.metadata?.app === APP)?.id ?? (await stripe.billingPortal.configurations.create({
    metadata: { app: APP },
    features: { customer_update: { enabled: false }, invoice_history: { enabled: true }, payment_method_update: { enabled: true }, subscription_cancel: { enabled: true, mode: 'at_period_end' } },
  }, { idempotencyKey: 'mysms-portal-1' })).id;
  const session = await stripe.billingPortal.sessions.create({ customer: row.customer_id, configuration, return_url: `${origin}/account` });
  return json({ url: session.url });
});

/** Just back from paying: ask Stripe now instead of waiting for its message. */
export const refresh = (env: Env, user: User) => withStripe(async () => {
  const row = await rowOf(env, user.id);
  if (row?.customer_id) await sync(env, stripeFor(env), row.customer_id);
  return json(await planView(env, user.id));
});

export async function planView(env: Env, userId: string) {
  const row = await rowOf(env, userId);
  const until = row?.paid_until ?? 0;
  return { active: until > Date.now(), status: row?.status ?? 'none', renews: until > Date.now() && row!.status !== 'past_due' ? until - GRACE_MS : null, ending: Boolean(row?.cancel_at_end), onSale: paymentsReady(env), cents: PLAN.cents };
}

/** POST /api/billing/webhook, called by Stripe. Without a fresh, valid signature nothing happens. */
export async function webhook(request: Request, env: Env): Promise<Response> {
  const stripe = stripeFor(env);
  const text = await readText(request, 512 * 1024);
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(text, request.headers.get('stripe-signature') ?? '', env.STRIPE_WEBHOOK_SECRET, undefined, Stripe.createSubtleCryptoProvider());
  } catch { log('billing.bad_signature'); throw new ApiError(400, 'Bad signature.', 'bad_signature'); }
  const about = (event.data.object as { customer?: string | { id: string } | null }).customer;
  const customerId = typeof about === 'string' ? about : about?.id;
  // Other things can be sold from the same Stripe account; those customers are not ours.
  if (customerId && await env.DB.prepare('SELECT 1 FROM subscriptions WHERE customer_id = ?').bind(customerId).first()) {
    await withStripe(() => sync(env, stripe, customerId)); // a failure is a 502, and Stripe sends the message again
    log('billing.updated', { event: event.type });
  }
  return json({ received: true });
}

/** Before an account is deleted: end the plan now, so a card is never charged for nobody. */
export async function endPlan(env: Env, userId: string): Promise<void> {
  const row = await rowOf(env, userId);
  if (!row?.customer_id) return;
  await withStripe(async () => {
    const stripe = stripeFor(env);
    if (row.checkout_id) {
      const open = await stripe.checkout.sessions.retrieve(row.checkout_id);
      if (open.status === 'open') await stripe.checkout.sessions.expire(row.checkout_id); // it could still be paid
    }
    const { data } = await stripe.subscriptions.list({ customer: row.customer_id!, status: 'all', limit: 20 });
    for (const s of data) if (s.metadata.app === APP && !['canceled', 'incomplete_expired'].includes(s.status)) await stripe.subscriptions.cancel(s.id);
  });
}

/** Messages can get lost. Ask again about plans that ran out without a word. */
export async function recheckPlans(env: Env, now: number): Promise<void> {
  if (!paymentsReady(env)) return;
  const { results } = await env.DB.prepare(`SELECT customer_id FROM subscriptions WHERE status IN ('active', 'trialing', 'past_due') AND paid_until < ?1 AND updated_at < ?2 LIMIT 10`).bind(now, now - DAY_MS).all<{ customer_id: string }>();
  for (const { customer_id } of results) await sync(env, stripeFor(env), customer_id);
}
