/**
 * A pretend Stripe for tests: just the calls worker/src/billing.ts makes, with the same shapes.
 * No Node or browser APIs beyond Web Crypto, so the Worker tests can use it too.
 */
const enc = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);

export async function sign(text, secret, at = now()) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(`${at}.${text}`));
  return `t=${at},v1=${[...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function pretendStripe({ payUrl = 'https://checkout.stripe.com/c/pay' } = {}) {
  let n = 0;
  // Never repeated, also not after a restart: the local database remembers the old ones.
  const run = Math.random().toString(36).slice(2, 10);
  const id = (kind) => `${kind}_test_${run}${(n += 1)}`;
  const s = { prices: [], customers: [], subscriptions: [], sessions: [], portals: [], cardFails: false, calls: [], down: false, keys: new Map(), changes: new Map() };
  const list = (data) => ({ object: 'list', data, has_more: false });
  const get = (all, key) => all.find((x) => x.id === key);

  function answer(method, path, q) {
    const [, kind, key, action] = /^\/v1\/(prices|products|customers|customer_sessions|invoices|subscriptions|checkout\/sessions|billing_portal\/configurations|billing_portal\/sessions)(?:\/([\w]+))?(?:\/(\w+))?$/.exec(path) ?? [];
    if (path === '/v1/account') return { id: 'acct_test', object: 'account', country: 'CA' };
    const make = (all, o) => { all.push(o); return o; };
    if (kind === 'prices') return method === 'GET' ? list(s.prices.filter((p) => p.lookup_key === q.get('lookup_keys[0]'))) : make(s.prices, { id: id('price'), object: 'price', lookup_key: q.get('lookup_key'), unit_amount: Number(q.get('unit_amount')), currency: q.get('currency'), interval: q.get('recurring[interval]'), product: { id: id('prod'), object: 'product', name: q.get('product_data[name]'), tax_code: q.get('product_data[tax_code]') } });
    if (kind === 'products') return Object.assign(s.prices.find((p) => p.product.id === key).product, Object.fromEntries(['name', 'tax_code'].filter((k) => q.has(k)).map((k) => [k, q.get(k)])));
    if (kind === 'customers' && method === 'GET') return get(s.customers, key);
    if (kind === 'customers') return make(s.customers, { id: id('cus'), object: 'customer', email: q.get('email') });
    if (kind === 'subscriptions' && method === 'GET' && key) return get(s.subscriptions, key);
    if (kind === 'subscriptions' && method === 'GET') return list(s.subscriptions.filter((x) => x.customer === q.get('customer') && ['all', null, x.status].includes(q.get('status'))));
    if (kind === 'subscriptions' && method === 'DELETE') return Object.assign(get(s.subscriptions, key), { status: 'canceled' });
    if (kind === 'subscriptions' && !key) { // begun in the phone app, not paid yet
      const price = get(s.prices, q.get('items[0][price]'));
      const metadata = Object.fromEntries(['app', 'user_id', 'made'].map((k) => [k, q.get(`metadata[${k}]`)]));
      return make(s.subscriptions, { id: id('sub'), object: 'subscription', customer: q.get('customer'), status: 'incomplete', behavior: q.get('payment_behavior'), created: now(), cancel_at_period_end: false, cancel_at: null, metadata, items: list([{ id: id('si'), price, current_period_start: now(), current_period_end: now() + 30 * 86400 }]), latest_invoice: { id: id('in'), object: 'invoice', amount_due: price.unit_amount, currency: price.currency, confirmation_secret: { type: 'payment_intent', client_secret: `${id('pi')}_secret_x` } } });
    }
    if (kind === 'subscriptions') {
      const sub = get(s.subscriptions, key);
      if (q.get('items[0][price]')) { if (s.cardFails) return { declined: true }; sub.items.data[0].price = get(s.prices, q.get('items[0][price]')); }
      if (q.get('cancel_at_period_end')) Object.assign(sub, { cancel_at_period_end: q.get('cancel_at_period_end') === 'true', cancel_at: null });
      if (q.get('cancel_at') === '') sub.cancel_at = null;
      return sub;
    }
    if (kind === 'customer_sessions') return { object: 'customer_session', customer: q.get('customer'), client_secret: id('cuss_secret') };
    if (kind === 'invoices') return { object: 'invoice', amount_due: 900, currency: 'usd' }; // what a change would cost today
    if (kind === 'checkout/sessions' && !key) {
      const made = { id: id('cs'), object: 'checkout.session', status: 'open', customer: q.get('customer'), price: q.get('line_items[0][price]'), success_url: q.get('success_url'), cancel_url: q.get('cancel_url'), metadata: { tier: q.get('metadata[tier]') }, managed_payments: { enabled: q.get('managed_payments[enabled]') === 'true' }, plan: { app: q.get('subscription_data[metadata][app]'), user_id: q.get('subscription_data[metadata][user_id]') } };
      return make(s.sessions, { ...made, url: `${payUrl}/${made.id}` });
    }
    if (kind === 'checkout/sessions') return action === 'expire' ? Object.assign(get(s.sessions, key), { status: 'expired', url: null }) : get(s.sessions, key);
    if (kind === 'billing_portal/configurations') return method === 'GET' ? list(s.portals) : make(s.portals, { id: id('bpc'), object: 'billing_portal.configuration', metadata: { app: q.get('metadata[app]'), version: q.get('metadata[version]') } });
    if (kind === 'billing_portal/sessions' && !get(s.customers, q.get('customer'))) return null;
    if (kind === 'billing_portal/sessions' && q.get('flow_data[type]')) {
      s.change = { customer: q.get('customer'), subscription: q.get('flow_data[subscription_update_confirm][subscription]'), price: q.get('flow_data[subscription_update_confirm][items][0][price]') };
      s.changes.set(s.change.customer, s.change);
      return { id: id('bps'), object: 'billing_portal.session', url: `${payUrl.replace(/\/[^/]*$/, '/change')}/${q.get('customer')}?back=${encodeURIComponent(q.get('flow_data[after_completion][redirect][return_url]'))}` };
    }
    if (kind === 'billing_portal/sessions') return { id: id('bps'), object: 'billing_portal.session', url: `${payUrl.replace(/\/[^/]*$/, '/manage')}/${q.get('customer')}?back=${encodeURIComponent(q.get('return_url'))}` };
    return null;
  }

  return {
    ...s, state: s,
    /** Answers one API request. The same idempotency key gives the same answer, as with the real one. */
    async handle(request) {
      const url = new URL(request.url);
      const body = await request.text();
      s.calls.push(`${request.method} ${url.pathname}`);
      if (s.down) return Response.json({ error: { type: 'api_error', message: 'Down.' } }, { status: 500, headers: { 'stripe-should-retry': 'false' } });
      const key = request.method === 'POST' ? request.headers.get('idempotency-key') : null;
      if (key && s.keys.has(key)) return Response.json(s.keys.get(key));
      const result = answer(request.method, url.pathname, request.method === 'GET' || !body ? url.searchParams : new URLSearchParams(body));
      if (!result) return Response.json({ error: { type: 'invalid_request_error', code: 'resource_missing', message: 'No such thing.' } }, { status: 404 });
      if (result.declined) return Response.json({ error: { type: 'card_error', code: 'card_declined', message: 'Your card was declined.' } }, { status: 402 });
      if (key) s.keys.set(key, result);
      return Response.json(result);
    },
    /** What happens when somebody pays on the checkout page. */
    pay(sessionId, over = {}) {
      const session = get(s.sessions, sessionId);
      if (session?.status !== 'open') throw new Error('That checkout is closed.');
      Object.assign(session, { status: 'complete', url: null });
      const sub = { id: id('sub'), object: 'subscription', customer: session.customer, status: 'active', created: now(), cancel_at_period_end: false, cancel_at: null, metadata: session.plan, items: list([{ id: id('si'), price: get(s.prices, session.price), current_period_start: now(), current_period_end: now() + 30 * 86400 }]), ...over };
      s.subscriptions.push(sub);
      return sub;
    },
    /** What happens when somebody pays in the phone app. */
    payInApp(subscriptionId) {
      const sub = get(s.subscriptions, subscriptionId);
      if (sub?.status !== 'incomplete') throw new Error('That payment is closed.');
      return Object.assign(sub, { status: 'active' });
    },
    /** Agreeing to the change on Stripe's page. Without a customer: the change asked for last. */
    change(customer = s.change.customer) {
      const wanted = s.changes.get(customer);
      const sub = get(s.subscriptions, wanted.subscription);
      sub.items.data[0].price = get(s.prices, wanted.price);
      return sub;
    },
    event: (type, object) => JSON.stringify({ id: id('evt'), object: 'event', type, created: now(), data: { object } }),
  };
}
