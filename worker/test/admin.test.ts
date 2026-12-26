import { describe, expect, it, vi } from 'vitest';
import { body, captureLogs, person, setup } from './helpers.ts';
import { personOf } from '../src/plan.ts';
import { recheckPlans } from '../src/billing.ts';

const ADMIN = 'admin@example.test';
const AD = { user: ADMIN } as const;

describe('admin access', () => {
  it('refuses a signed-in non-admin on every admin route', async () => {
    const { call, post } = setup();
    for (const path of ['/api/admin/overview', '/api/admin/users', '/api/admin/usage', '/api/admin/payments', '/api/admin/services', '/api/admin/secrets', '/api/admin/settings', '/api/admin/logs']) {
      const r = await call(path, { user: 'ana@example.test' });
      expect(r.status, path).toBe(403);
      expect((await body(r)).code).toBe('admin_only');
    }
    for (const [path, b] of [['/api/admin/plan/grant', { userId: 'x' }], ['/api/admin/suspend', { userId: 'x', suspended: true }], ['/api/admin/delete', { userId: 'x' }]] as const) {
      expect((await post(path, b, { user: 'ana@example.test' })).status, path).toBe(403);
    }
  });

  it('lets an administrator in', async () => {
    const { call } = setup();
    expect((await call('/api/admin/overview', AD)).status).toBe(200);
  });
});

describe('admin overview and users', () => {
  it('counts users, plans, free tries and shows plan per user', async () => {
    const s = setup();
    await s.who(ADMIN);
    await person(s.env, 'paid@example.test', { plan: true });
    await person(s.env, 'free@example.test', { plan: false });
    await person(s.env, 'triedit@example.test', { plan: false });
    await s.env.DB.prepare('INSERT INTO free_tries (person, use_id, used_at) VALUES (?1, ?2, ?3)').bind(await personOf(s.env, 'triedit@example.test'), crypto.randomUUID(), Date.now()).run();

    const over = await body(await s.call('/api/admin/overview', AD));
    expect(over.users).toBeGreaterThanOrEqual(4);
    expect(over.freeUsed).toBe(1);
    expect(over.priceCents).toBe(600);

    const list = await body(await s.call('/api/admin/users', AD));
    const plan = (email: string) => list.rows.find((r: { email: string }) => r.email === email)?.plan;
    expect(plan('paid@example.test')).toBe('paid');
    expect(plan('free@example.test')).toBe('free');
    expect(plan('triedit@example.test')).toBe('free-used');
    expect(list.rows.find((r: { email: string }) => r.email === ADMIN)?.admin).toBe(true);

    const found = await body(await s.call('/api/admin/users?q=paid', AD));
    expect(found.rows.every((r: { email: string }) => r.email.includes('paid'))).toBe(true);

    // The "free" filter is everyone not paying and not suspended (free and free-used both).
    const freeOnly = await body(await s.call('/api/admin/users?status=free', AD));
    const freeEmails = freeOnly.rows.map((r: { email: string }) => r.email);
    expect(freeEmails).toContain('free@example.test');
    expect(freeEmails).toContain('triedit@example.test');
    expect(freeEmails).not.toContain('paid@example.test');
  });
});

describe('admin search', () => {
  it('finds people by part of a name or address, however long', async () => {
    const app = setup();
    const long = `${'a.very.long.address.'.repeat(3)}of_somebody@example.test`;
    for (const user of [ADMIN, long, 'ben@example.test']) await app.who(user);
    const find = async (q: string) => (await body(app.call(`/api/admin/users?q=${encodeURIComponent(q)}`, { user: ADMIN }))).rows.map((r: { email: string }) => r.email);
    expect(await find(long.toUpperCase())).toEqual([long]);
    expect(await find('of_some')).toEqual([long]);
    expect(await find('BEN')).toEqual(['ben@example.test']);
    expect(await find('%')).toEqual([]);
  });
});

describe('admin plan actions', () => {
  it('grants and revokes a complimentary plan', async () => {
    const s = setup();
    await s.who(ADMIN);
    const bob = await s.who('bob@example.test', { plan: false });
    expect((await body(await s.call('/api/config', { user: 'bob@example.test' }))).user.paid).toBe(false);

    expect((await s.post('/api/admin/plan/grant', { userId: bob.id, days: 30 }, AD)).status).toBe(200);
    expect((await body(await s.call('/api/config', { user: 'bob@example.test' }))).user.paid).toBe(true);
    const row = await s.env.DB.prepare('SELECT status FROM subscriptions WHERE user_id = ?').bind(bob.id).first<{ status: string }>();
    expect(row?.status).toBe('comp');

    expect((await s.post('/api/admin/plan/revoke', { userId: bob.id }, AD)).status).toBe(200);
    expect((await body(await s.call('/api/config', { user: 'bob@example.test' }))).user.paid).toBe(false);
  });

  it('will not grant a comp plan over a Stripe customer', async () => {
    const s = setup();
    await s.who(ADMIN);
    const cid = await person(s.env, 'cust@example.test', { plan: false });
    await s.env.DB.prepare(`INSERT INTO subscriptions (user_id, customer_id, status, paid_until, updated_at) VALUES (?1, 'cus_1', 'active', ?2, ?3)`).bind(cid.id, Date.now() + 1000, Date.now()).run();
    expect((await s.post('/api/admin/plan/grant', { userId: cid.id }, AD)).status).toBe(409);
  });
});

describe('admin suspend and delete', () => {
  it('suspends a person, signs them out, then restores them', async () => {
    const s = setup();
    await s.who(ADMIN);
    const bob = await person(s.env, 'bob@example.test');
    expect((await s.call('/api/account', { user: 'bob@example.test' })).status).toBe(200);

    expect((await s.post('/api/admin/suspend', { userId: bob.id, suspended: true }, AD)).status).toBe(200);
    expect((await s.call('/api/account', { user: 'bob@example.test' })).status).toBe(401);
    expect(await s.env.DB.prepare('SELECT COUNT(*) AS n FROM session WHERE userId = ?').bind(bob.id).first<{ n: number }>().then((r) => r?.n)).toBe(0);

    await s.post('/api/admin/suspend', { userId: bob.id, suspended: false }, AD);
    expect(await s.env.DB.prepare('SELECT suspended FROM "user" WHERE id = ?').bind(bob.id).first<{ suspended: number }>().then((r) => r?.suspended)).toBe(0);
  });

  it('refuses to suspend yourself or another administrator', async () => {
    const s = setup();
    const admin = await s.who(ADMIN);
    // Suspending your own account is refused (it is also an admin address).
    expect((await s.post('/api/admin/suspend', { userId: admin.id, suspended: true }, AD)).status).toBe(400);
    // A second administrator, by a different address, is also protected.
    const live = setup({ ADMIN_EMAILS: `${ADMIN},boss@example.test` });
    await live.who(ADMIN);
    const boss = await person(live.env, 'boss@example.test', { plan: false });
    expect((await live.post('/api/admin/suspend', { userId: boss.id, suspended: true }, AD)).status).toBe(400);
  });

  it('deletes a person and their session', async () => {
    const s = setup();
    await s.who(ADMIN);
    const bob = await person(s.env, 'bob@example.test', { plan: false });
    expect((await s.post('/api/admin/delete', { userId: bob.id }, AD)).status).toBe(200);
    expect(await s.env.DB.prepare('SELECT COUNT(*) AS n FROM "user" WHERE id = ?').bind(bob.id).first<{ n: number }>().then((r) => r?.n)).toBe(0);
    expect(await s.env.DB.prepare('SELECT COUNT(*) AS n FROM session WHERE userId = ?').bind(bob.id).first<{ n: number }>().then((r) => r?.n)).toBe(0);
  });
});

describe('admin settings and services', () => {
  it('overlays a changed numeric setting onto the running config', async () => {
    const s = setup();
    await s.who(ADMIN);
    expect((await body(await s.call('/api/config'))).plan.freeSeconds).toBe(300);
    expect((await s.post('/api/admin/settings', { key: 'FREE_MAX_SECONDS', value: '60' }, AD)).status).toBe(200);
    expect((await body(await s.call('/api/config'))).plan.freeSeconds).toBe(60);
    // Clearing it restores the deployed default.
    await s.post('/api/admin/settings', { key: 'FREE_MAX_SECONDS', value: '' }, AD);
    expect((await body(await s.call('/api/config'))).plan.freeSeconds).toBe(300);
  });

  it('refuses a setting that is not on the allowlist', async () => {
    const s = setup();
    await s.who(ADMIN);
    expect((await s.post('/api/admin/settings', { key: 'AUTH_SECRET', value: 'x' }, AD)).status).toBe(400);
    expect((await s.post('/api/admin/settings', { key: 'ADMIN_EMAILS', value: 'x' }, AD)).status).toBe(400);
  });

  it('switches a service off so its route refuses', async () => {
    const s = setup();
    await s.who(ADMIN);
    await s.post('/api/admin/settings', { key: 'SERVICE_VIDEO', value: 'off' }, AD);
    const r = await s.post('/api/media/info', { url: 'https://example.com/a.mp4' }, { user: 'ana@example.test' });
    expect(r.status).toBe(503);
    expect((await body(r)).code).toBe('service_off');
  });

  it('pauses the tools for maintenance but never the admin panel', async () => {
    const s = setup();
    await s.who(ADMIN);
    await s.post('/api/admin/settings', { key: 'MAINTENANCE', value: 'on' }, AD);
    expect((await s.call('/api/jobs', { user: 'ana@example.test' })).status).toBe(503);
    expect((await s.call('/api/admin/overview', AD)).status).toBe(200);
  });
});

describe('admin secrets', () => {
  it('reports which secrets are set without ever returning a value', async () => {
    const live = setup({ GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsecret-value' });
    await live.who(ADMIN);
    const r = await live.call('/api/admin/secrets', AD);
    const text = await r.clone().text();
    expect(text).not.toContain('gsecret-value');
    const data = await body(r);
    expect(data.connected).toBe(false);
    expect(data.secrets.find((x: { key: string }) => x.key === 'GOOGLE_CLIENT_ID').set).toBe(true);
    expect(data.secrets.find((x: { key: string }) => x.key === 'STRIPE_SECRET_KEY').set).toBe(false);
  });

  it('cannot set a secret without a Cloudflare token, and never logs the value', async () => {
    const s = setup();
    await s.who(ADMIN);
    const logs = captureLogs();
    const r = await s.post('/api/admin/secrets', { key: 'GOOGLE_CLIENT_SECRET', value: 'super-secret-xyz' }, AD);
    expect(r.status).toBe(503);
    expect((await body(r)).code).toBe('cf_unconfigured');
    expect(logs.join('\n')).not.toContain('super-secret-xyz');
    const log = await s.env.DB.prepare('SELECT COUNT(*) AS n FROM admin_log').first<{ n: number }>();
    expect(log?.n).toBe(0); // nothing recorded because it never succeeded
  });

  it('refuses a secret that is not on the allowlist', async () => {
    const s = setup();
    await s.who(ADMIN);
    expect((await s.post('/api/admin/secrets', { key: 'AUTH_SECRET', value: 'x' }, AD)).status).toBe(400);
  });
});

describe('admin step-up and safety', () => {
  it('requires a fresh session to delete a person or set a secret', async () => {
    const s = setup();
    await s.who(ADMIN, { signedInAt: Date.now() - 16 * 60 * 1000 }); // signed in long ago
    const bob = await person(s.env, 'bob@example.test', { plan: false });
    expect((await s.post('/api/admin/delete', { userId: bob.id }, AD)).status).toBe(401);
    const sec = await s.post('/api/admin/secrets', { key: 'GOOGLE_CLIENT_SECRET', value: 'x' }, AD);
    expect(sec.status).toBe(401);
    expect((await body(sec)).code).toBe('reauth');
    // a read-only action still works with an older session
    expect((await s.call('/api/admin/overview', AD)).status).toBe(200);
  });

  it('writes a secret to Cloudflare, sends the token, and records no value', async () => {
    const calls: Array<{ url: string; auth: string | null; body: string; method?: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method, auth: new Headers(init?.headers).get('authorization'), body: String(init?.body ?? '') });
      return Response.json({ success: true, result: null });
    }));
    try {
      const s = setup({ ENVIRONMENT: 'local', LOCAL_CF: 'http://cf.local/api', CF_API_TOKEN: 'tok-123', CF_ACCOUNT_ID: 'acct', CF_SCRIPT_NAME: 'mysmsapp-test' });
      await s.who(ADMIN);
      const r = await s.post('/api/admin/secrets', { key: 'GOOGLE_CLIENT_SECRET', value: 'hidden-value-123' }, AD);
      expect(r.status).toBe(200);
      expect(calls).toHaveLength(1);
      expect(calls[0].method).toBe('PUT');
      expect(calls[0].url).toContain('/secrets');
      expect(calls[0].auth).toBe('Bearer tok-123');
      expect(calls[0].body).toContain('secret_text');
      expect(calls[0].body).toContain('hidden-value-123'); // the value does go to Cloudflare
      const log = await s.env.DB.prepare(`SELECT detail FROM admin_log WHERE action = 'secret'`).first<{ detail: string }>();
      expect(log?.detail).toBe('set');
      expect(JSON.stringify(log)).not.toContain('hidden-value-123'); // but it is never stored
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('will not zero a Stripe subscription it cannot actually cancel', async () => {
    const s = setup(); // payments are off: no Stripe keys
    await s.who(ADMIN);
    const payer = await person(s.env, 'payer@example.test', { plan: false });
    await s.env.DB.prepare(`INSERT INTO subscriptions (user_id, customer_id, status, paid_until, updated_at) VALUES (?1, 'cus_x', 'active', ?2, ?3)`).bind(payer.id, Date.now() + 100000, Date.now()).run();
    expect((await s.post('/api/admin/plan/revoke', { userId: payer.id }, AD)).status).toBe(503);
    const row = await s.env.DB.prepare('SELECT status FROM subscriptions WHERE user_id = ?').bind(payer.id).first<{ status: string }>();
    expect(row?.status).toBe('active'); // left untouched
  });

  it('leaves a complimentary plan untouched by the plan re-check', async () => {
    const s = setup();
    await s.who(ADMIN);
    const bob = await person(s.env, 'bob@example.test', { plan: false });
    // a stale customer id from an abandoned checkout should not block a comp
    await s.env.DB.prepare(`INSERT INTO subscriptions (user_id, customer_id, status, paid_until, updated_at) VALUES (?1, 'cus_old', 'none', 0, ?2)`).bind(bob.id, Date.now() - 2 * 86_400_000).run();
    expect((await s.post('/api/admin/plan/grant', { userId: bob.id, days: 30 }, AD)).status).toBe(200);
    await recheckPlans(s.env, Date.now());
    const row = await s.env.DB.prepare('SELECT status, paid_until FROM subscriptions WHERE user_id = ?').bind(bob.id).first<{ status: string; paid_until: number }>();
    expect(row?.status).toBe('comp');
    expect(row?.paid_until).toBeGreaterThan(Date.now());
  });
});
