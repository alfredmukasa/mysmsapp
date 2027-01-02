import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pretendStripe, sign } from '../../e2e/pretend-stripe.mjs';
import type { User } from '../src/auth.ts';
import { checkout } from '../src/billing.ts';
import { mailbox } from '../src/plan.ts';
import { finish, claim } from '../src/jobs.ts';
import { dispatch } from '../src/index.ts';
import { sweep } from '../src/sweep.ts';
import { ORIGIN, body, setup } from './helpers.ts';

type App = ReturnType<typeof setup>;
const DAY_MS = 86_400_000;
const FREE = 'free@example.test';
const free = { user: FREE };
const LINK = { url: 'https://example.com/a.mp4' };
async function freeApp(overrides = {}) { const app = setup(overrides); await app.who(FREE, { plan: false }); return app; }
/** Start a transcription and leave the stream. Gives the status and the job. */
async function start(app: App, init: object = free, input: object = LINK) {
  const r = await app.post('/api/media/transcribe', input, init);
  if (r.status !== 200) return { status: r.status, id: '', code: (await body(r)).code as string };
  const reader = r.body!.getReader();
  const text = new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  return { status: 200, id: JSON.parse(text.split('data: ')[1]).id as string, code: '' };
}
const convertDirect = (app: App, size: number, init: object = free) => app.call('/api/convert-to-image', { method: 'POST', body: 'x', ...init, headers: { 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(size) } });
const freeLeft = async (app: App, user = FREE) => (await body(app.call('/api/config', { user }))).user.freeLeft as boolean;
const MB = 1024 * 1024;

describe('the free try', () => {
  it('is one piece of work, then the plan is needed', async () => {
    const app = await freeApp();
    const { id } = await start(app);
    expect(await freeLeft(app)).toBe(false);
    await dispatch(id, app.env, app.ctx);
    expect(app.runner.startJob.mock.calls[0][0]).toMatchObject({ id, free: 1 }); // the container is told to stop at five minutes
    const job = (await app.env.DB.prepare('SELECT attempts FROM jobs').first<{ attempts: number }>())!;
    await finish(app.env, id, job.attempts, 'done', { resultKey: 'results/x.json' });
    expect(await start(app)).toMatchObject({ status: 402, code: 'plan_needed' });
    expect((await convertDirect(app, 1000)).status).toBe(402);
    expect((await app.post('/api/media/download', LINK, free)).status).toBe(402);
    expect((await app.post('/api/uploads', { purpose: 'convert', name: 'a.docx', size: 10 }, free)).status).toBe(402);
    expect(app.runner.fetch).not.toHaveBeenCalled();
    expect((await app.call(`/api/jobs/${id}`, free)).status).toBe(200); // what they made is still theirs
  });

  it('cannot be used twice by asking many times at once', async () => {
    const app = await freeApp();
    const all = await Promise.all([...Array.from({ length: 6 }, () => convertDirect(app, 1000)), ...Array.from({ length: 6 }, () => app.post('/api/media/download', LINK, free))]);
    expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    expect(all.filter((r) => r.status === 402)).toHaveLength(11);
    expect(app.runner.fetch).toHaveBeenCalledTimes(1);
  });

  it('is for small files only', async () => {
    const app = await freeApp({ FREE_MAX_MB: '25' });
    const up = (size: number) => app.post('/api/uploads', { purpose: 'transcribe', name: 'a.mp4', size }, free);
    expect([(await up(25 * MB)).status, (await up(25 * MB + 1)).status]).toEqual([201, 402]);
    expect((await convertDirect(app, 26 * MB)).status).toBe(402);
    expect((await body(app.call('/api/config', free))).plan).toMatchObject({ freeBytes: 25 * MB, freeSeconds: 300, cents: 600 });
    expect(await freeLeft(app)).toBe(true);
    expect((await app.post('/api/uploads', { purpose: 'transcribe', name: 'a.mp4', size: 200 * MB })).status).toBe(201); // on the plan
  });

  it('comes back when the work fails, but not for ever', async () => {
    const app = await freeApp();
    app.runner.fetch.mockImplementation(async () => Response.json({ message: 'Broken file.' }, { status: 500 }));
    const outcomes = [];
    for (let n = 0; n < 6; n += 1) outcomes.push((await convertDirect(app, 1000)).status);
    expect(outcomes).toEqual([500, 500, 500, 500, 402, 402]);
  });

  it('comes back when a job fails or never starts, not when it was cancelled half way', async () => {
    const app = await freeApp();
    const one = await start(app);
    await app.call(`/api/jobs/${one.id}`, { method: 'DELETE', ...free });
    expect(await freeLeft(app)).toBe(true);
    const two = await start(app);
    const job = (await claim(app.env, two.id, 'media-0'))!;
    await finish(app.env, two.id, job.attempts, 'failed', { error: 'Too long.' });
    expect(await freeLeft(app)).toBe(true);
    const three = await start(app);
    await claim(app.env, three.id, 'media-0');
    await app.call(`/api/jobs/${three.id}`, { method: 'DELETE', ...free });
    expect(await freeLeft(app)).toBe(false);
  });

  it('is per person, however the address is written, and after deleting the account', async () => {
    expect(['Ann@Gmail.com', 'a.n.n+shop@gmail.com', 'ann@googlemail.com'].map(mailbox)).toEqual(Array(3).fill('ann@gmail.com'));
    expect([mailbox('a.b+c@example.test'), mailbox('a.b@example.test')]).toEqual(['a.b@example.test', 'a.b@example.test']);
    const app = setup();
    for (const user of ['ann@gmail.com', 'a.nn+2@gmail.com']) await app.who(user, { plan: false });
    expect((await start(app, { user: 'ann@gmail.com' })).status).toBe(200);
    expect((await start(app, { user: 'a.nn+2@gmail.com' })).status).toBe(402);
    expect((await app.post('/api/auth/delete-user', {}, { user: 'ann@gmail.com' })).status).toBe(200);
    app.env.DB.prepare('SELECT 1');
    const again = setup();
    await again.who('ann@gmail.com', { plan: false });
    expect(await freeLeft(again, 'ann@gmail.com')).toBe(false);
    expect(JSON.stringify((await app.env.DB.prepare('SELECT * FROM free_tries').all()).results)).not.toContain('ann');
  });

  it('is limited per connection and for the whole site, without using anyone’s try', async () => {
    const app = setup({ FREE_SITE_DAILY: '12' });
    const go = async (n: number, ip: string) => {
      const user = `p${n}@example.test`;
      await app.who(user, { plan: false });
      const { status } = await start(app, { user, headers: { 'cf-connecting-ip': ip } });
      return [status, await freeLeft(app, user)];
    };
    const same = [];
    for (let n = 0; n < 11; n += 1) same.push(await go(n, '203.0.113.5'));
    expect(same.filter(([s]) => s === 200)).toHaveLength(10);
    expect(same[10]).toEqual([429, true]);
    expect([await go(20, '203.0.113.6'), await go(21, '203.0.113.7'), await go(22, '203.0.113.8')]).toEqual([[200, false], [200, false], [429, true]]);
  });

  it('allows a few link look-ups, and plays only what was looked up', async () => {
    const app = await freeApp({ FREE_LINKS_DAILY: '2' });
    const play = (url: string) => app.call(`/api/media/stream?url=${encodeURIComponent(url)}`, free).then((r) => r.status);
    expect(await play(LINK.url)).toBe(402);
    expect((await app.post('/api/media/info', LINK, free)).status).toBe(200);
    expect([await play(LINK.url), await play('https://example.com/other.mp4')]).toEqual([200, 402]);
    expect(await Promise.all([1, 2].map(async (n) => (await app.post('/api/media/info', { url: `https://example.com/${n}.mp4` }, free)).status)).then((s) => s.sort())).toEqual([200, 429]);
    expect(await freeLeft(app)).toBe(true);
  });
});

describe('the monthly plan', () => {
  const SECRET = 'whsec_for_tests';
  const keys = { STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: SECRET };
  let stripe: ReturnType<typeof pretendStripe>;
  beforeEach(() => {
    stripe = pretendStripe();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      if (new URL(request.url).host !== 'api.stripe.com') throw new Error(`unexpected request to ${request.url}`);
      return stripe.handle(request);
    }));
  });
  const buy = async (app: App, init: object = free) => body(app.post('/api/billing/checkout', {}, init));
  const tell = async (app: App, type: string, object: object, { secret = SECRET, at }: { secret?: string; at?: number } = {}) => {
    const text = stripe.event(type, object);
    return app.call('/api/billing/webhook', { method: 'POST', body: text, user: null, headers: { origin: 'https://stripe.com', 'stripe-signature': await sign(text, secret, at) } });
  };
  const plan = async (app: App, init: object = free) => (await body(app.call('/api/account', init))) as { paid: boolean; plan: { active: boolean; status: string; renews: number | null; ending: boolean } };
  const last = () => stripe.state.sessions.at(-1).id as string;

  it('renames a plan that Stripe still has under an earlier name', async () => {
    const app = await freeApp(keys);
    await buy(app);
    Object.assign(stripe.state.prices[0].product, { name: 'My SMS App monthly plan', tax_code: 'txcd_chosen_by_owner' });
    stripe.state.sessions[0].status = 'expired';
    await buy(app);
    expect(stripe.state.prices).toMatchObject([{ product: { name: 'Stationarry Monthly plan', tax_code: 'txcd_chosen_by_owner' } }]);
  });

  it('is bought on Stripe’s page and switched on by Stripe', async () => {
    const app = await freeApp(keys);
    expect((await buy(app)).url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    expect(stripe.state.prices).toMatchObject([{ unit_amount: 600, currency: 'usd', interval: 'month', product: { name: 'Stationarry Monthly plan', tax_code: 'txcd_10103000' } }]);
    expect(stripe.state.sessions[0]).toMatchObject({ success_url: `${ORIGIN}/account?paid=1`, managed_payments: { enabled: true } }); // Stripe adds the sales tax
    expect((await plan(app)).paid).toBe(false); // opening the page buys nothing
    const sub = stripe.pay(last());
    expect((await tell(app, 'customer.subscription.created', sub)).status).toBe(200);
    expect(await plan(app)).toMatchObject({ paid: true, plan: { active: true, status: 'active', renews: sub.items.data[0].current_period_end * 1000, ending: false } });
    for (let n = 0; n < 3; n += 1) expect((await convertDirect(app, 50 * MB)).status).toBe(200);
    expect(await freeLeft(app)).toBe(true); // paid work does not use the free try
    expect((await buy(app)).code).toBe('has_plan');
  });

  it('works straight after paying even if Stripe’s message is late', async () => {
    const app = await freeApp(keys);
    await buy(app);
    expect((await body(app.post('/api/billing/refresh', {}, free))).active).toBe(false); // saying "I paid" is not paying
    stripe.pay(last());
    expect((await body(app.post('/api/billing/refresh', {}, free))).active).toBe(true);
  });

  it('cannot be faked, replayed later or sent without a signature', async () => {
    const app = await freeApp(keys);
    await buy(app);
    const { id: user } = await app.who(FREE);
    const lie = { id: 'sub_x', object: 'subscription', customer: stripe.state.customers[0].id, status: 'active', metadata: { app: 'mysmsapp', user_id: user } };
    expect((await tell(app, 'customer.subscription.created', lie, { secret: 'whsec_guess' })).status).toBe(400);
    expect((await tell(app, 'customer.subscription.created', lie, { at: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(400);
    expect((await app.call('/api/billing/webhook', { method: 'POST', body: stripe.event('x', lie), user: null })).status).toBe(400);
    expect((await plan(app)).paid).toBe(false);
    // Even a correctly signed message only makes us ask Stripe, which knows of no such plan.
    expect((await tell(app, 'customer.subscription.created', lie)).status).toBe(200);
    expect((await plan(app)).paid).toBe(false);
  });

  it('goes by what Stripe says now, so repeated, late and swapped messages change nothing', async () => {
    const app = await freeApp(keys);
    await app.post('/api/billing/checkout', { plan: 'premium' }, free);
    const sub = stripe.pay(last());
    const early = structuredClone(sub); // the message from when it was paid
    await app.env.DB.prepare('INSERT INTO share_senders (user_id, email, proven_at) SELECT id, email, 1 FROM "user" WHERE email = ?').bind(FREE).run();
    const share = async () => (await app.post('/api/transfers', { files: [{ name: 'a.pdf', size: 5 }], people: ['friend@example.test'], agree: true }, free)).status;
    for (let n = 0; n < 3; n += 1) expect((await tell(app, 'customer.subscription.created', early)).status).toBe(200);
    expect((await app.env.DB.prepare('SELECT COUNT(*) AS n FROM subscriptions').first<{ n: number }>())!.n).toBe(1);
    expect(await share()).toBe(201);
    // Cancelled at once, for example after a refund. "Deleted" arrives first, and then the older messages come again.
    Object.assign(stripe.state.subscriptions[0], { status: 'canceled' });
    expect((await tell(app, 'customer.subscription.deleted', stripe.state.subscriptions[0])).status).toBe(200);
    expect((await plan(app)).paid).toBe(false);
    for (const type of ['customer.subscription.updated', 'customer.subscription.created']) expect((await tell(app, type, early)).status).toBe(200);
    expect((await tell(app, 'invoice.paid', { id: 'in_1', object: 'invoice', customer: early.customer })).status).toBe(200);
    expect((await plan(app)).paid).toBe(false); // an old "active" does not bring it back
    expect(await share()).toBe(402);
  });

  it('ignores customers and plans of other things sold from the same Stripe account', async () => {
    const app = await freeApp(keys);
    await buy(app);
    stripe.pay(last(), { metadata: {} });
    expect((await tell(app, 'customer.subscription.created', stripe.state.subscriptions[0])).status).toBe(200);
    expect((await tell(app, 'invoice.paid', { id: 'in_1', customer: 'cus_somebody_else' })).status).toBe(200);
    expect((await plan(app)).paid).toBe(false);
  });

  it('ends when it is cancelled, unpaid or runs out', async () => {
    const app = await freeApp(keys);
    await buy(app);
    const sub = stripe.pay(last());
    const update = async (over: object) => { Object.assign(sub, over); expect((await tell(app, 'customer.subscription.updated', sub)).status).toBe(200); return plan(app); };
    expect(await update({ cancel_at_period_end: true })).toMatchObject({ paid: true, plan: { ending: true } });
    const [item] = sub.items.data;
    const start = item.current_period_start;
    expect(await update({ status: 'past_due' })).toMatchObject({ paid: true, plan: { status: 'past_due', renews: null } }); // three days to fix the card
    item.current_period_start = start - 4 * 86400;
    expect((await update({ status: 'past_due' })).paid).toBe(false);
    for (const status of ['unpaid', 'incomplete', 'incomplete_expired', 'paused', 'canceled']) expect((await update({ status })).paid, status).toBe(false);
    item.current_period_start = start;
    expect((await update({ status: 'active' })).paid).toBe(true);
    vi.useFakeTimers({ now: Date.now() + 34 * DAY_MS, toFake: ['Date'] });
    await app.env.DB.prepare('UPDATE session SET expiresAt = ?').bind(new Date(Date.now() + DAY_MS).toISOString()).run();
    expect((await plan(app)).paid).toBe(false); // no news from Stripe for a month
    item.current_period_end += 30 * 86400;
    await sweep(app.env);
    expect((await plan(app)).paid).toBe(true); // asked again: it had renewed
    vi.useRealTimers();
  });

  it('is never bought twice from two windows', async () => {
    const app = await freeApp(keys);
    const [a, b] = await Promise.all([buy(app), buy(app)]);
    expect(a.url).toBe(b.url);
    expect((await buy(app)).url).toBe(a.url);
    expect([stripe.state.customers.length, stripe.state.sessions.length, stripe.state.prices.length]).toEqual([1, 1, 1]);
  });

  it('starts over when Stripe does not know the customer, but never on the live site', async () => {
    const app = await freeApp(keys);
    await buy(app);
    await tell(app, 'customer.subscription.created', stripe.pay(last()));
    expect((await plan(app)).paid).toBe(true);
    for (const all of [stripe.state.customers, stripe.state.subscriptions, stripe.state.sessions]) all.length = 0; // another key: none of it is there
    const known = () => app.env.DB.prepare('SELECT user_id, customer_id, paid_until FROM subscriptions').first<{ user_id: string; customer_id: string; paid_until: number }>();
    const before = (await known())!;
    const live = { ...app.env, ENVIRONMENT: 'production', STRIPE_SECRET_KEY: 'sk_live_x' } as Env;
    await expect(checkout(live, { id: before.user_id, email: 'a@example.test' } as User, ORIGIN, 'monthly')).rejects.toMatchObject({ code: 'payments_failed' });
    expect(await known()).toEqual(before); // nothing is forgotten
    expect((await body(app.post('/api/billing/portal', {}, free))).code).toBe('no_plan');
    expect((await plan(app)).paid).toBe(false);
    expect((await buy(app)).url).toMatch(/^https:/);
    expect(stripe.state.customers.length).toBe(1);
    await tell(app, 'customer.subscription.created', stripe.pay(last()));
    expect((await plan(app)).paid).toBe(true);
  });

  it('can be Max, which holds more', async () => {
    const app = await freeApp(keys);
    await app.post('/api/billing/checkout', { plan: 'max' }, free);
    expect(stripe.state.prices).toMatchObject([{ unit_amount: 1500, currency: 'usd', interval: 'month' }]);
    await tell(app, 'customer.subscription.created', stripe.pay(last()));
    expect(await plan(app)).toMatchObject({ paid: true, tier: 'max', storage: { limit: 15 * 1024 * MB, keepHours: 720 }, plan: { cents: 1500 } });
    expect((await app.post('/api/uploads', { purpose: 'convert', name: 'big.docx', size: 1024 * MB }, free)).status).toBe(201);
    expect((await app.post('/api/uploads', { purpose: 'convert', name: 'big.docx', size: 101 * MB })).status).toBe(413); // the monthly plan
    expect((await buy(app)).code).toBe('has_plan');
  });

  it('changes from Monthly to Max on Stripe’s own page, without a second subscription', async () => {
    const app = await freeApp(keys);
    await buy(app);
    await tell(app, 'customer.subscription.created', stripe.pay(last()));
    expect(await plan(app)).toMatchObject({ tier: 'monthly', plan: { cents: 600 } });
    const sessions = stripe.state.sessions.length;
    const { url } = await body(app.post('/api/billing/checkout', { plan: 'max' }, free));
    expect(url).toContain('/change/');
    expect(await plan(app)).toMatchObject({ tier: 'monthly' }); // opening the page changes nothing
    await tell(app, 'customer.subscription.updated', stripe.change());
    expect(await plan(app)).toMatchObject({ paid: true, tier: 'max' });
    expect([stripe.state.sessions.length, stripe.state.subscriptions.length]).toEqual([sessions, 1]);
  });

  it('can be Premium, which is never mistaken for a smaller plan', async () => {
    const GB = 1024 * MB;
    const app = await freeApp({ ...keys, ADMIN_EMAILS: 'owner@example.test' });
    await app.post('/api/billing/checkout', { plan: 'premium' }, free);
    expect(stripe.state.prices).toMatchObject([{ unit_amount: 2500, currency: 'usd', interval: 'month', product: { name: 'Stationarry Premium plan' } }]);
    await tell(app, 'customer.subscription.created', stripe.pay(last()));
    expect(await plan(app)).toMatchObject({ paid: true, tier: 'premium', storage: { limit: 15 * GB }, plan: { cents: 2500 } });
    const share = () => app.post('/api/transfers', { files: [{ name: 'a.zip', size: GB }], people: ['friend@example.test'], agree: true }, free);
    expect((await body(share())).code).toBe('confirm_address'); // the plan is enough, once the mailbox was shown to be theirs
    await app.env.DB.prepare('INSERT INTO share_senders (user_id, email, proven_at) SELECT id, email, 1 FROM "user" WHERE email = ?').bind(FREE).run();
    expect((await share()).status).toBe(201);
    expect((await app.post('/api/uploads', { purpose: 'convert', name: 'big.docx', size: GB }, free)).status).toBe(201); // everything in Max
    for (const smaller of ['monthly', 'max', 'premium']) expect((await body(app.post('/api/billing/checkout', { plan: smaller }, free))).code, smaller).toBe('has_plan');
    const owner = { user: 'owner@example.test' };
    expect((await body(app.call('/api/admin/overview', owner))).mrrCents).toBe(2500);
    expect((await body(app.call('/api/admin/payments', owner))).counts.mrrCents).toBe(2500);
  });

  it('changes up to Premium from either smaller plan, on Stripe’s page and in the phone app', async () => {
    for (const from of ['monthly', 'max']) {
      stripe = pretendStripe({ payUrl: 'https://pay.example.test/checkout' });
      const app = await freeApp(keys);
      await app.post('/api/billing/checkout', { plan: from }, free);
      await tell(app, 'customer.subscription.created', stripe.pay(last()));
      expect((await body(app.post('/api/billing/checkout', { plan: 'premium' }, free))).url, from).toContain('/change/');
      await tell(app, 'customer.subscription.updated', stripe.change());
      expect(await plan(app), from).toMatchObject({ tier: 'premium' });
      expect(stripe.state.subscriptions.length, from).toBe(1);
      await app.env.DB.prepare('DELETE FROM subscriptions').run();
    }
  });

  it('lets somebody pick the other plan before paying, and only one can be paid', async () => {
    const app = await freeApp(keys);
    const monthly = await buy(app);
    const max = await body(app.post('/api/billing/checkout', { plan: 'max' }, free));
    expect(max.url).not.toBe(monthly.url);
    expect(stripe.state.sessions.map((s) => s.status)).toEqual(['expired', 'open']);
    expect((await body(app.post('/api/billing/checkout', { plan: 'max' }, free))).url).toBe(max.url);
  });

  describe('bought inside the phone app', () => {
    const inApp = { ...keys, STRIPE_PUBLISHABLE_KEY: 'pk_test_x', APP_PAYMENTS: 'ios,android' };
    const start = (app: App, plan = 'monthly', init: object = free) => body(app.post('/api/billing/app', { plan }, init));
    const subs = () => stripe.state.subscriptions as Array<{ id: string; status: string }>;

    it('opens Stripe’s panel, and starts the plan only when the payment went through', async () => {
      const app = await freeApp(inApp);
      const got = await start(app);
      expect(got).toMatchObject({ key: 'pk_test_x', country: 'CA', cents: 600, currency: 'usd', customer: stripe.state.customers[0].id });
      expect(got.payment).toMatch(/_secret_/); expect(got.customerSession).toMatch(/secret/);
      expect(stripe.state.subscriptions[0]).toMatchObject({ status: 'incomplete', behavior: 'default_incomplete', metadata: { app: 'mysmsapp', made: 'app' } });
      expect((await body(app.post('/api/billing/refresh', {}, free))).active).toBe(false);
      stripe.payInApp(subs()[0].id);
      expect((await body(app.post('/api/billing/refresh', {}, free))).active).toBe(true);
      expect(await plan(app)).toMatchObject({ paid: true, tier: 'monthly' });
      expect((await start(app)).code).toBe('has_plan');
      expect(JSON.stringify(got)).not.toContain('sk_test');
    });

    it('never leaves two plans that could both be paid', async () => {
      const app = await freeApp(inApp);
      const [a, b] = await Promise.all([start(app), start(app)]);
      expect(a.payment).toBe(b.payment);
      expect((await start(app)).payment).toBe(a.payment);
      expect((await start(app, 'max')).cents).toBe(1500); // the other plan instead
      expect(subs().map((s) => s.status)).toEqual(['canceled', 'incomplete']);
      await buy(app); // and then on the website
      expect(subs().map((s) => s.status)).toEqual(['canceled', 'canceled']);
      expect((await start(app)).cents).toBe(600); // and back in the app
      expect(stripe.state.sessions.map((s) => s.status)).toEqual(['expired']);
      expect(subs().filter((s) => s.status === 'incomplete').length).toBe(1);
    });

    it('goes from Monthly to Max for the price that was shown', async () => {
      const app = await freeApp(inApp);
      const change = (at?: unknown) => body(app.post('/api/billing/upgrade', at === undefined ? {} : { at }, free));
      expect((await change()).code).toBe('not_monthly');
      await start(app); stripe.payInApp(subs()[0].id);
      const shown = await change();
      expect(shown).toMatchObject({ cents: 900, currency: 'usd' });
      expect(await plan(app)).toMatchObject({ tier: 'monthly' }); // asking changes nothing
      for (const bad of ['now', shown.at - 7200, shown.at + 9999, 1.5]) expect((await change(bad)).code, String(bad)).toBe('price_old');
      stripe.state.cardFails = true;
      expect((await change(shown.at)).code).toBe('card_declined');
      expect(await plan(app)).toMatchObject({ tier: 'monthly' });
      stripe.state.cardFails = false;
      expect(await change(shown.at)).toMatchObject({ active: true, cents: 1500 });
      expect(await plan(app)).toMatchObject({ tier: 'max' });
      expect(subs().length).toBe(1);
      const next = (at?: number) => body(app.post('/api/billing/upgrade', { plan: 'premium', ...(at ? { at } : {}) }, free));
      expect(await next((await next()).at)).toMatchObject({ active: true, cents: 2500 });
      expect(await plan(app)).toMatchObject({ tier: 'premium' });
      expect((await change()).code).toBe('not_monthly'); // not back down to Max
    });

    it('can be ended for the end of the month, and kept after all', async () => {
      const app = await freeApp(inApp);
      const end = (value: unknown, init: object = free) => body(app.post('/api/billing/end', { end: value }, init));
      expect((await end(true)).code).toBe('no_plan');
      await start(app); stripe.payInApp(subs()[0].id); await app.post('/api/billing/refresh', {}, free);
      expect(await end(true)).toMatchObject({ active: true, ending: true });
      expect(await end(false)).toMatchObject({ active: true, ending: false });
      Object.assign(stripe.state.subscriptions[0], { cancel_at: Math.floor(Date.now() / 1000) + 86400 }); // set on Stripe's page
      expect(await end(false)).toMatchObject({ ending: false });
      expect((await end('yes')).code).toBe('bad_request');
      await app.who('ben@example.test', { plan: false });
      expect((await end(true, { user: 'ben@example.test' })).code).toBe('no_plan');
      for (const all of [stripe.state.customers, stripe.state.subscriptions]) all.length = 0; // another test account: the plan is not there
      expect((await end(true)).code).toBe('no_plan');
      expect(await plan(app)).toMatchObject({ paid: false });
    });

    it('is off without its key, with the wrong kind of key, and in each store that is not named', async () => {
      const sells = async (over: object) => (await body((await freeApp({ ...inApp, ...over })).call('/api/config', { user: null }))).plan.inApp;
      expect(await sells({})).toEqual({ ios: true, android: true });
      expect(await sells({ APP_PAYMENTS: 'android' })).toEqual({ ios: false, android: true });
      const off = { ios: false, android: false };
      for (const over of [{ APP_PAYMENTS: '' }, { STRIPE_PUBLISHABLE_KEY: '' }, { STRIPE_PUBLISHABLE_KEY: 'pk_live_x' }, { STRIPE_PUBLISHABLE_KEY: 'sk_test_x' }, { STRIPE_SECRET_KEY: '' }]) expect(await sells(over), JSON.stringify(over)).toEqual(off);
      const app = await freeApp({ ...inApp, APP_PAYMENTS: '' });
      expect((await start(app)).code).toBe('app_payments_unavailable');
      expect((await app.post('/api/billing/app', {}, { user: null })).status).toBe(401);
      expect((await app.post('/api/billing/app', {}, { ...free, headers: { origin: 'https://evil.example' } })).status).toBe(403);
    });
  });

  it('is private: nobody can open or change somebody else’s', async () => {
    const app = await freeApp(keys);
    await buy(app);
    stripe.pay(last());
    await app.post('/api/billing/refresh', {}, free);
    await app.who('ben@example.test', { plan: false });
    const ben = { user: 'ben@example.test' };
    const { id } = await app.who(FREE);
    expect((await app.post('/api/billing/portal', { customer: stripe.state.customers[0].id, user_id: id }, ben)).status).toBe(404);
    expect((await body(app.post('/api/billing/refresh', { customer: stripe.state.customers[0].id }, ben))).active).toBe(false);
    expect((await plan(app, ben)).paid).toBe(false);
    expect((await body(app.post('/api/billing/portal', {}, free))).url).toContain(stripe.state.customers[0].id);
    expect((await app.post('/api/billing/checkout', {}, { ...ben, headers: { origin: 'https://evil.example' } })).status).toBe(403);
  });

  it('is cancelled when the account is deleted, and the account stays if that fails', async () => {
    const app = await freeApp(keys);
    await buy(app);
    stripe.pay(last());
    await app.post('/api/billing/refresh', {}, free);
    stripe.state.down = true; (stripe as { down?: boolean }).down = true;
    const kept = await app.post('/api/auth/delete-user', {}, free);
    expect([kept.status, (await body(kept)).code]).toEqual([502, 'PLAN_NOT_ENDED']);
    expect((await app.call('/api/jobs', free)).status).toBe(200);
    stripe.state.down = false;
    expect((await app.post('/api/auth/delete-user', {}, free)).status).toBe(200);
    expect(stripe.state.subscriptions.map((s) => s.status)).toEqual(['canceled']);
    expect((await app.call('/api/jobs', free)).status).toBe(401);
  });

  it('leaves a plan the owner gave alone until a paid one takes over', async () => {
    const app = await freeApp({ ...keys, ADMIN_EMAILS: 'owner@example.test' });
    await buy(app); // opened the payment page once, so Stripe knows this person
    const { id } = await app.who(FREE);
    expect((await app.post('/api/admin/plan/grant', { userId: id, days: '30' }, { user: 'owner@example.test' })).status).toBe(200);
    expect((await body(app.post('/api/billing/refresh', {}, free))).active).toBe(true);
    expect((await app.post('/api/billing/checkout', { plan: 'max' }, free)).status).toBe(200);
    await tell(app, 'invoice.paid', { id: 'in_1', customer: stripe.state.customers[0].id });
    expect(await plan(app)).toMatchObject({ paid: true, tier: 'monthly', plan: { status: 'comp' } });
    await tell(app, 'customer.subscription.created', stripe.pay(last()));
    expect(await plan(app)).toMatchObject({ paid: true, tier: 'max', plan: { status: 'active' } });
  });

  it('takes only test money on a test site, and only real money on the live one', async () => {
    const live = 'https://app.example.com';
    const onSale = async (over: object) => (await body(setup({ ...keys, PUBLIC_ORIGIN: live, ...over }).call('/api/config', { user: null, origin: live }))).plan.onSale;
    expect(await onSale({ ENVIRONMENT: 'production' })).toBe(false); // anybody can "pay" with Stripe's public test card
    expect(await onSale({ ENVIRONMENT: 'production', STRIPE_SECRET_KEY: 'rk_test_x' })).toBe(false);
    expect(await onSale({ ENVIRONMENT: 'production', STRIPE_SECRET_KEY: 'sk_live_x' })).toBe(true);
    expect(await onSale({ ENVIRONMENT: 'staging', STRIPE_SECRET_KEY: 'sk_live_x' })).toBe(false);
    expect(await onSale({ ENVIRONMENT: 'staging' })).toBe(true);
  });

  it('cannot be used to flood Stripe', async () => {
    const app = await freeApp(keys);
    await buy(app); // the first of the 200
    const codes: number[] = [];
    for (let n = 0; n < 210; n += 1) codes.push((await app.post('/api/billing/refresh', {}, free)).status);
    expect(codes.slice(0, 199).every((c) => c === 200)).toBe(true);
    expect(codes.slice(199).every((c) => c === 429)).toBe(true);
    expect((await app.post('/api/billing/checkout', {}, free)).status).toBe(429);
  });

  it('stays closed without keys, and refuses a real key outside the live site', async () => {
    for (const over of [{}, { STRIPE_SECRET_KEY: 'sk_test_x' }, { ...keys, STRIPE_SECRET_KEY: 'sk_live_x' }]) {
      const app = await freeApp(over);
      expect((await app.post('/api/billing/checkout', {}, free)).status).toBe(503);
      expect((await tell(app, 'x', {})).status).toBe(503);
      expect((await body(app.call('/api/config', free))).plan.onSale).toBe(false);
    }
  });

  it('says so plainly when Stripe is down', async () => {
    const app = await freeApp(keys);
    stripe.state.down = true;
    const r = await app.post('/api/billing/checkout', {}, free);
    expect([r.status, (await body(r)).message]).toEqual([502, expect.stringContaining('Nothing was charged')]);
  });
});
