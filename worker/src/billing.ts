/**
 * The monthly plan, sold by Stripe. Cards are only ever typed on Stripe's own pages. A message from
 * Stripe is used as a hint that something changed: the truth is then read back from Stripe, so
 * messages that arrive late, twice or out of order cannot leave the wrong plan behind.
 * The phone app shows Stripe's own payment panel, so a card number never reaches this app there either.
 */
import { note } from './sharing/events.ts';
import Stripe from 'stripe';
import type { User } from './auth.ts';
import { ApiError, DAY_MS, countUse, json, log, readText } from './http.ts';
import { PLAN, RANK, TIERS, sharingOffered, tierNamed, type Tier } from './plan.ts';

const APP = 'mysmsapp';
type Paid = Exclude<Tier, 'free'>;
const LOOKUP: Record<Paid, string> = { monthly: `mysms_monthly_${PLAN.currency}_${TIERS.monthly.cents}`, max: `mysms_max_${PLAN.currency}_${TIERS.max.cents}`, premium: `mysms_premium_${PLAN.currency}_${TIERS.premium.cents}` };
/** Which plan a price is for, also an older price of it. */
const tierOfPrice = (lookup: string | null | undefined): Paid => (lookup?.startsWith('mysms_premium_') ? 'premium' : lookup?.startsWith('mysms_max_') ? 'max' : 'monthly');
/** What somebody asks to buy. Premium is for file sharing, so it is not sold where that is off. */
function asked(env: Env, wanted: unknown): Paid {
  const tier = tierNamed(wanted) as Paid;
  if (tier === 'premium' && !sharingOffered(env)) throw new ApiError(503, 'That plan is not on sale yet.', 'payments_unavailable');
  return tier;
}
const TITLE: Record<Paid, string> = { monthly: 'Stationarry Monthly plan', max: 'Stationarry Max plan', premium: 'Stationarry Premium plan' };
/** Software used online, for personal use. Stripe needs it to work out sales tax. */
const TAX_CODE = 'txcd_10103000';
/** Room for a renewal to be charged and reported, and for a failed card to be fixed. */
const GRACE_MS = 3 * DAY_MS;

type Row = { user_id: string; customer_id: string | null; subscription_id: string | null; status: string; paid_until: number; cancel_at_end: number; checkout_id: string | null; tier: string };
const rowOf = (env: Env, userId: string) => env.DB.prepare('SELECT * FROM subscriptions WHERE user_id = ?').bind(userId).first<Row>();

export const paymentsReady = (env: Env) => Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET)
  // Real money only in production, whatever key was typed in elsewhere. And only real money there: with
  // a test key anybody could "buy" a plan with the card number Stripe publishes for testing.
  && !(env.ENVIRONMENT === 'production' ? /^(sk|rk)_test_/ : /^(sk|rk)_live_/).test(env.STRIPE_SECRET_KEY);

/** Where the phone app may sell plans by itself: APP_PAYMENTS is "ios", "android" or both. The app stores have rules about it, so each can be switched off without a new app. */
export const appPayments = (env: Env) => {
  const ready = paymentsReady(env) && !(env.ENVIRONMENT === 'local' && env.LOCAL_PAYMENTS)
    && (env.ENVIRONMENT === 'production' ? /^pk_live_/ : /^pk_test_/).test(env.STRIPE_PUBLISHABLE_KEY ?? '');
  const on = (env.APP_PAYMENTS ?? '').split(',').map((x) => x.trim());
  return { ios: ready && on.includes('ios'), android: ready && on.includes('android') };
};

/** Each of these asks Stripe something. One person must not be able to use up what Stripe allows everyone. */
const DAILY = 200;
const counted = (env: Env, user: User) => countUse(env, user.id, 'billing', DAILY, 'You have opened the payment pages many times today. Try again tomorrow.');

function stripeFor(env: Env): Stripe {
  if (!paymentsReady(env)) throw new ApiError(503, 'The monthly plan is not on sale yet.', 'payments_unavailable');
  const local = env.ENVIRONMENT === 'local' && env.LOCAL_PAYMENTS ? new URL(env.LOCAL_PAYMENTS) : null;
  return new Stripe(env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient((...a: Parameters<typeof fetch>) => fetch(...a)), maxNetworkRetries: 2, timeout: 20_000, telemetry: false,
    ...(local ? { protocol: 'http' as const, host: local.hostname, port: local.port } : {}),
  });
}

/** Created the first time it is needed, so there is nothing to set up by hand. */
async function price(stripe: Stripe, tier: Paid): Promise<{ id: string; product: string }> {
  const lookup = LOOKUP[tier];
  const { data: [known] } = await stripe.prices.list({ lookup_keys: [lookup], active: true, limit: 1, expand: ['data.product'] });
  if (!known) {
    const made = await stripe.prices.create({ currency: PLAN.currency, unit_amount: TIERS[tier].cents, recurring: { interval: 'month' }, lookup_key: lookup, product_data: { name: TITLE[tier], tax_code: TAX_CODE } }, { idempotencyKey: `${lookup}-${TAX_CODE}` });
    return { id: made.id, product: typeof made.product === 'string' ? made.product : made.product.id };
  }
  const product = known.product as Stripe.Product;
  // Receipts show this name, so a plan made under an earlier one is renamed.
  if (!product.tax_code || product.name !== TITLE[tier]) await stripe.products.update(product.id, { name: TITLE[tier], ...(!product.tax_code && { tax_code: TAX_CODE }) });
  return { id: known.id, product: product.id };
}

/**
 * Stripe has no such customer, because it was made with another test key or by the pretend Stripe. Never so in
 * production: there it means a wrong key, and forgetting who pays could sell somebody a second plan.
 */
const unknown = (env: Env, e: unknown) => env.ENVIRONMENT !== 'production' && (e as { code?: string }).code === 'resource_missing';

async function customer(env: Env, stripe: Stripe, user: User): Promise<string> {
  const known = (await rowOf(env, user.id))?.customer_id;
  if (known) {
    const there = await stripe.customers.retrieve(known).catch((e) => { if (unknown(env, e)) return null; throw e; });
    if (there && !there.deleted) return known;
    // What was remembered belongs to the old customer. A plan the owner gave stays.
    await env.DB.prepare(`UPDATE subscriptions SET customer_id = NULL, subscription_id = NULL, checkout_id = NULL WHERE user_id = ?1 AND customer_id = ?2`).bind(user.id, known).run();
  }
  const made = await stripe.customers.create({ email: user.email, metadata: { app: APP, user_id: user.id } }, { idempotencyKey: `customer-${user.id}${known ? `-after-${known}` : ''}` });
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

/** Read this person's plan from Stripe and remember it. A plan the owner gave them stays until it ends or a paid one replaces it. */
async function sync(env: Env, stripe: Stripe, customerId: string): Promise<void> {
  const { data } = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 20 }).catch((e) => { if (unknown(env, e)) return { data: [] as Stripe.Subscription[] }; throw e; });
  const ours = data.filter((s) => s.metadata.app === APP).sort((a, b) => paidUntil(b) - paidUntil(a) || b.created - a.created);
  const best = ours[0];
  await env.DB.prepare(`UPDATE subscriptions SET subscription_id = ?2, status = ?3, paid_until = ?4, cancel_at_end = ?5, updated_at = ?6, tier = ?7 WHERE customer_id = ?1 AND NOT (status = 'comp' AND paid_until > ?6 AND ?4 <= ?6)`)
    .bind(customerId, best?.id ?? null, best?.status ?? 'none', best ? paidUntil(best) : 0, best && (best.cancel_at_period_end || best.cancel_at) ? 1 : 0, Date.now(), tierOfPrice(best?.items.data[0]?.price.lookup_key)).run();
  if (ours.filter((s) => paidUntil(s) > Date.now()).length > 1) log('billing.two_plans', { status: best.status });
}

/** Stripe's reasons can name the customer, so people see a plain sentence and the log gets the code. */
async function withStripe<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (e) {
    if (e instanceof ApiError) throw e;
    if ((e as { type?: string }).type === 'StripeCardError') throw new ApiError(402, 'Your card was declined. Nothing was charged and your plan is as it was.', 'card_declined');
    log('billing.failed', { type: (e as { type?: string }).type ?? (e as Error).name, code: (e as { code?: string }).code, reason: String((e as Error).message).replace(/\S+@\S+/g, '…').slice(0, 200) });
    throw new ApiError(502, 'The payment service did not answer. Nothing was charged. Try again in a moment.', 'payments_failed');
  }
}

/** Where to pay. One checkout is open at a time, so two tabs cannot buy two plans. */
export const checkout = (env: Env, user: User, origin: string, wanted: unknown) => withStripe(async () => {
  const tier = asked(env, wanted);
  const stripe = stripeFor(env);
  await counted(env, user);
  const customerId = await customer(env, stripe, user);
  await sync(env, stripe, customerId);
  const row = (await rowOf(env, user.id))!;
  // Already paying for a smaller plan: Stripe's own page shows what the change costs today, and asks before charging it.
  if (RANK[tier] > RANK[tierNamed(row.tier)] && row.subscription_id && row.status === 'active' && row.paid_until > Date.now()) return changePlan(env, stripe, row, origin, tier);
  if ((row.paid_until > Date.now() && row.status !== 'comp') || row.status === 'past_due') throw new ApiError(409, 'You already have a plan.', 'has_plan');
  for (const s of await startedInApp(stripe, customerId)) await stripe.subscriptions.cancel(s.id); // they are paying here instead
  if (row.checkout_id) {
    const earlier = await stripe.checkout.sessions.retrieve(row.checkout_id);
    if (earlier.status === 'open' && earlier.url) {
      if ((earlier.metadata?.tier || 'monthly') === tier) return json({ url: earlier.url });
      await stripe.checkout.sessions.expire(earlier.id); // they chose the other plan instead
    }
  }
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription', customer: customerId, client_reference_id: user.id,
    line_items: [{ price: (await price(stripe, tier)).id, quantity: 1 }],
    metadata: { tier },
    // Stripe is the seller ("Sold through Link"): it adds sales tax, pays it to each country and handles disputes, for a fee.
    // Only a purchase on this page can have it, and a plan keeps what it was bought with.
    managed_payments: { enabled: true },
    subscription_data: { metadata: { app: APP, user_id: user.id } },
    success_url: `${origin}/account?paid=1`, cancel_url: `${origin}/pricing`,
  }, { idempotencyKey: `checkout-${customerId}-${tier}-${row.checkout_id ?? 'first'}` });
  await env.DB.prepare('UPDATE subscriptions SET checkout_id = ? WHERE user_id = ?').bind(session.id, user.id).run();
  return json({ url: session.url });
});

/* ---- inside the phone app ---- */

/** Plans whose payment panel was opened in the app and not paid. Nobody was charged for them, and Stripe drops them after a day. */
async function startedInApp(stripe: Stripe, customerId: string): Promise<Stripe.Subscription[]> {
  const { data } = await stripe.subscriptions.list({ customer: customerId, status: 'incomplete', limit: 20, expand: ['data.latest_invoice.confirmation_secret'] });
  return data.filter((s) => s.metadata.app === APP && s.metadata.made === 'app');
}
const invoiceOf = (s: Stripe.Subscription) => (typeof s.latest_invoice === 'string' ? null : s.latest_invoice);

/** What the app needs to open Stripe's payment panel. Opening it buys nothing: the plan starts when the payment went through. */
export const payInApp = (env: Env, user: User, wanted: unknown) => withStripe(async () => {
  const tier = asked(env, wanted);
  const stripe = stripeFor(env);
  const { ios, android } = appPayments(env);
  if (!ios && !android) throw new ApiError(503, 'Plans can’t be bought in the app yet.', 'app_payments_unavailable');
  await counted(env, user);
  const customerId = await customer(env, stripe, user);
  await sync(env, stripe, customerId);
  const row = (await rowOf(env, user.id))!;
  if ((row.paid_until > Date.now() && row.status !== 'comp') || row.status === 'past_due') throw new ApiError(409, 'You already have a plan.', 'has_plan');
  if (row.checkout_id) { // left open on the website: it could still be paid
    const earlier = await stripe.checkout.sessions.retrieve(row.checkout_id).catch((e) => { if (unknown(env, e)) return null; throw e; });
    if (earlier?.status === 'open') await stripe.checkout.sessions.expire(earlier.id);
  }
  const { id: priceId } = await price(stripe, tier);
  const begun = await startedInApp(stripe, customerId);
  let sub = begun.find((s) => s.items.data[0]?.price.id === priceId && invoiceOf(s)?.confirmation_secret);
  for (const s of begun) if (s !== sub) await stripe.subscriptions.cancel(s.id); // one at a time, so nobody pays for two
  sub ??= await stripe.subscriptions.create({
    customer: customerId, items: [{ price: priceId, quantity: 1 }], payment_behavior: 'default_incomplete',
    // Google Pay and Apple Pay are cards too.
    payment_settings: { save_default_payment_method: 'on_subscription', payment_method_types: ['card'] },
    metadata: { app: APP, user_id: user.id, made: 'app' }, expand: ['latest_invoice.confirmation_secret'],
  }, { idempotencyKey: `app-${customerId}-${priceId}-${row.subscription_id ?? 'first'}` });
  const invoice = invoiceOf(sub);
  if (!invoice?.confirmation_secret) throw new Error('The first payment has no secret.');
  const session = await stripe.customerSessions.create({
    customer: customerId,
    components: { mobile_payment_element: { enabled: true, features: { payment_method_save: 'enabled', payment_method_redisplay: 'enabled', payment_method_remove: 'enabled' } } },
  });
  // Google Pay and Apple Pay ask where the business is.
  const country = await stripe.accounts.retrieveCurrent().then((a) => a.country, () => undefined) ?? 'US';
  return json({ key: env.STRIPE_PUBLISHABLE_KEY, country, customer: customerId, customerSession: session.client_secret, payment: invoice.confirmation_secret.client_secret, cents: invoice.amount_due, currency: invoice.currency });
});

/** To a larger plan with the card on file, Max unless another is named. First asked without `at`, it only says what it costs today. */
export const upgradeInApp = (env: Env, user: User, at: unknown, wanted: unknown = 'max') => withStripe(async () => {
  const tier = asked(env, wanted);
  const stripe = stripeFor(env);
  await counted(env, user);
  const row = await rowOf(env, user.id);
  if (row?.customer_id) await sync(env, stripe, row.customer_id);
  const now = await rowOf(env, user.id);
  if (!now?.subscription_id || RANK[tier] <= RANK[tierNamed(now.tier)] || now.status !== 'active' || now.paid_until < Date.now()) throw new ApiError(409, 'This is for people on a smaller plan.', 'not_monthly');
  const sub = await stripe.subscriptions.retrieve(now.subscription_id);
  const items = [{ id: sub.items.data[0].id, price: (await price(stripe, tier)).id, quantity: 1 }];
  const seconds = Math.floor(Date.now() / 1000);
  if (at === undefined || at === null) {
    const preview = await stripe.invoices.createPreview({ customer: now.customer_id!, subscription: sub.id, subscription_details: { items, proration_behavior: 'always_invoice', proration_date: seconds } });
    return json({ cents: preview.amount_due, currency: preview.currency, at: seconds });
  }
  // The moment the price was shown for, so exactly that is charged.
  if (typeof at !== 'number' || !Number.isInteger(at) || at > seconds || at < seconds - 1800) throw new ApiError(409, 'That price is out of date. Look at it again.', 'price_old');
  await stripe.subscriptions.update(sub.id, { items, proration_behavior: 'always_invoice', proration_date: at, payment_behavior: 'error_if_incomplete' }, { idempotencyKey: `${tier}-${sub.id}-${at}` });
  await sync(env, stripe, now.customer_id!);
  return json(await planView(env, user.id));
});

/** End the plan when the paid month is over, or keep it after all. */
export const setEnding = (env: Env, user: User, end: unknown) => withStripe(async () => {
  if (typeof end !== 'boolean') throw new ApiError(400, 'Say whether the plan should end.', 'bad_request');
  const stripe = stripeFor(env);
  const row = await rowOf(env, user.id);
  if (!row?.subscription_id || row.status === 'comp' || row.paid_until < Date.now()) throw new ApiError(404, 'You do not have a plan yet.', 'no_plan');
  await counted(env, user);
  const sub = await stripe.subscriptions.retrieve(row.subscription_id).catch(async (e) => {
    if (!unknown(env, e)) throw e;
    await sync(env, stripe, row.customer_id!); // that plan is not at Stripe, so it is not shown any more
    throw new ApiError(404, 'You do not have a plan yet.', 'no_plan');
  });
  // Stripe's own page can also set a day to end on, which is taken back in another way.
  await stripe.subscriptions.update(sub.id, end || sub.cancel_at_period_end || !sub.cancel_at ? { cancel_at_period_end: end } : { cancel_at: '' });
  await sync(env, stripe, row.customer_id!);
  return json(await planView(env, user.id));
});

/** Raise when the settings below change, so a new one is made. Each set of plans has its own. */
const portalVersion = (env: Env) => (sharingOffered(env) ? '3' : '2');
async function portalSettings(env: Env, stripe: Stripe): Promise<string> {
  const version = portalVersion(env);
  const { data } = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const known = data.find((c) => c.metadata?.app === APP && c.metadata.version === version);
  if (known) return known.id;
  const sold: Paid[] = sharingOffered(env) ? ['monthly', 'max', 'premium'] : ['monthly', 'max'];
  const products: Array<{ product: string; prices: string[] }> = [];
  for (const tier of sold) { const p = await price(stripe, tier); products.push({ product: p.product, prices: [p.id] }); }
  return (await stripe.billingPortal.configurations.create({
    metadata: { app: APP, version },
    features: {
      customer_update: { enabled: false }, invoice_history: { enabled: true }, payment_method_update: { enabled: true }, subscription_cancel: { enabled: true, mode: 'at_period_end' },
      subscription_update: { enabled: true, default_allowed_updates: ['price'], proration_behavior: 'always_invoice', products },
    },
  }, { idempotencyKey: `mysms-portal-${version}` })).id;
}

async function changePlan(env: Env, stripe: Stripe, row: Row, origin: string, tier: Paid): Promise<Response> {
  const now = await stripe.subscriptions.retrieve(row.subscription_id!);
  const session = await stripe.billingPortal.sessions.create({
    customer: row.customer_id!, configuration: await portalSettings(env, stripe), return_url: `${origin}/pricing`,
    flow_data: {
      type: 'subscription_update_confirm',
      subscription_update_confirm: { subscription: now.id, items: [{ id: now.items.data[0].id, price: (await price(stripe, tier)).id, quantity: 1 }] },
      after_completion: { type: 'redirect', redirect: { return_url: `${origin}/account?paid=1` } },
    },
  });
  return json({ url: session.url });
}

/** Stripe's page for changing the card, seeing receipts and cancelling. */
export const portal = (env: Env, user: User, origin: string) => withStripe(async () => {
  const stripe = stripeFor(env);
  const row = await rowOf(env, user.id);
  if (!row?.customer_id) throw new ApiError(404, 'You do not have a plan yet.', 'no_plan');
  await counted(env, user);
  const configuration = await portalSettings(env, stripe);
  const session = await stripe.billingPortal.sessions.create({ customer: row.customer_id, configuration, return_url: `${origin}/account?managed=1` })
    .catch(async (e) => {
      if (!unknown(env, e)) throw e;
      await sync(env, stripe, row.customer_id!); // that plan is not at Stripe, so it is not shown any more
      throw new ApiError(404, 'You do not have a plan yet.', 'no_plan');
    });
  return json({ url: session.url });
});

/** Just back from paying: ask Stripe now instead of waiting for its message. */
export const refresh = (env: Env, user: User) => withStripe(async () => {
  const row = await rowOf(env, user.id);
  if (row?.customer_id) { await counted(env, user); await sync(env, stripeFor(env), row.customer_id); }
  return json(await planView(env, user.id));
});

export async function planView(env: Env, userId: string) {
  const row = await rowOf(env, userId);
  const until = row?.paid_until ?? 0;
  return { active: until > Date.now(), status: row?.status ?? 'none', renews: until > Date.now() && row!.status !== 'past_due' ? until - GRACE_MS : null, ending: Boolean(row?.cancel_at_end), onSale: paymentsReady(env), cents: until > Date.now() ? TIERS[tierNamed(row?.tier)].cents : PLAN.cents };
}

/** POST /api/billing/webhook, called by Stripe. Without a fresh, valid signature nothing happens. */
export async function webhook(request: Request, env: Env): Promise<Response> {
  const stripe = stripeFor(env);
  const text = await readText(request, 512 * 1024);
  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(text, request.headers.get('stripe-signature') ?? '', env.STRIPE_WEBHOOK_SECRET, undefined, Stripe.createSubtleCryptoProvider());
  } catch { log('billing.bad_signature'); await note(env, 'webhook_failed', 'system', '', '', 'signature'); throw new ApiError(400, 'Bad signature.', 'bad_signature'); }
  const about = (event.data.object as { customer?: string | { id: string } | null }).customer;
  const customerId = typeof about === 'string' ? about : about?.id;
  // Other things can be sold from the same Stripe account; those customers are not ours.
  if (customerId && await env.DB.prepare('SELECT 1 FROM subscriptions WHERE customer_id = ?').bind(customerId).first()) {
    // What counts is what Stripe says now, not what this message says, so old, repeated and swapped messages do no harm.
    try { await withStripe(() => sync(env, stripe, customerId)); } catch (e) { await note(env, 'webhook_failed', 'system', '', '', 'sync'); throw e; } // a 502, and Stripe sends the message again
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
    const there = await stripe.customers.retrieve(row.customer_id!).catch((e) => { if (unknown(env, e)) return null; throw e; });
    if (!there) return; // nobody Stripe could charge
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
