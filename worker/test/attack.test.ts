/**
 * Attacks on a private copy of the app: hostile text in every input, and requests that claim more
 * than they should. Each one must be refused or stored as plain text, never run and never a crash.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pretendStripe } from '../../e2e/pretend-stripe.mjs';
import { body, captureLogs, setup } from './helpers.ts';

type App = ReturnType<typeof setup>;
const OWNER = 'admin@example.test'; // ADMIN_EMAILS in the test settings
const owner = { user: OWNER };
const EVE = 'eve@example.test';
const eve = { user: EVE };
const VICTIM = 'victim@example.test';
const anyone = { user: null };
const PASSWORD = 'correct horse battery';

/** Breaking out of quotes, stacked statements, always-true, reading other tables, timing, and odd bytes. */
const SQL = [
  `'`, `"`, `\\'`, `' OR '1'='1`, `' OR 1=1 --`, `") OR ("1"="1`, `'; DROP TABLE user; --`, `'); DELETE FROM subscriptions; --`,
  `' UNION SELECT token, token, token, token, token, 0, 0, '', '', 0 FROM session --`, `x' AND (SELECT COUNT(*) FROM user) > 0 --`,
  `1; UPDATE subscriptions SET paid_until = 99999999999999`, `'||(SELECT password FROM account LIMIT 1)||'`, `' AND randomblob(100000000) --`,
  `?1`, `?999`, `:id`, `@id`, `$id`, `%`, `_`, `%' ESCAPE '\\`, `/**/`, `\u0000`, `’ OR ’1’=’1`, `ʼ; DROP TABLE jobs; --`,
];
const TABLES = ['user', 'session', 'account', 'subscriptions', 'free_tries', 'jobs', 'uploads', 'shares', 'settings', 'admin_log', 'saving'];

async function rows(app: App): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of TABLES) out[t] = (await app.env.DB.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).first<{ n: number }>())!.n;
  return out;
}
const victimIs = async (app: App) => (await app.env.DB.prepare('SELECT u.email, u.name, u.suspended, s.status, s.paid_until FROM "user" u JOIN subscriptions s ON s.user_id = u.id WHERE u.email = ?').bind(VICTIM).first());

async function town(over: Partial<Record<keyof Env, string>> = {}) {
  const app = setup({ JOBS_USER_DAILY: '9999', MEDIA_USER_DAILY: '9999', CONVERT_USER_DAILY: '9999', ...over });
  await app.who(OWNER, { plan: false });
  await app.who(EVE, { plan: false });
  await app.who(VICTIM);
  return app;
}
/** No crash, no database wording, and nothing of the victim's. */
async function harmless(what: string, r: Response, secrets: string[]) {
  const text = await r.text();
  expect(r.status, `${what} → ${r.status} ${text.slice(0, 200)}`).not.toBe(500); // 503 is a tool that is switched off
  expect(text, what).not.toMatch(/sqlite|syntax error|D1_ERROR|no such (table|column)|unrecognized token/i);
  for (const s of secrets) expect(text, what).not.toContain(s);
}

describe('SQL injection', () => {
  let app: App; let secrets: string[]; let before: Record<string, number>; let victim: unknown;
  beforeEach(async () => {
    captureLogs();
    app = await town();
    const { id, cookie } = await app.who(VICTIM);
    const { results } = await app.env.DB.prepare('SELECT token FROM session').all<{ token: string }>();
    secrets = [id, cookie, ...results.map((r) => r.token)];
    before = await rows(app); victim = await victimIs(app);
  });
  const unchanged = async (...may: string[]) => {
    const now = await rows(app);
    for (const t of TABLES) if (!may.includes(t)) expect(now[t], t).toBe(before[t]);
    expect(await victimIs(app)).toEqual(victim);
  };

  it('finds nothing in the sign-in forms', async () => {
    for (const [n, bad] of SQL.entries()) {
      const from = { ...anyone, headers: { 'cf-connecting-ip': `203.0.113.${n + 1}` } };
      for (const [path, input] of [
        ['sign-in/email', { email: bad, password: PASSWORD }], ['sign-in/email', { email: `${VICTIM}${bad}`, password: bad }], ['sign-in/email', { email: VICTIM, password: `${bad} or 1=1 --` }],
        ['request-password-reset', { email: `${VICTIM}${bad}` }], ['reset-password', { token: bad, newPassword: PASSWORD }], ['send-verification-email', { email: `a${bad}@example.test` }],
      ] as Array<[string, object]>) {
        const r = await app.post(`/api/auth/${path}`, input, from);
        if (path === 'sign-in/email') expect(r.headers.getSetCookie().join()).not.toContain('session_token=ey');
        if (path === 'sign-in/email') expect(r.status, `${bad} signed in`).not.toBe(200);
        await harmless(`${path} ${bad}`, r, secrets);
      }
      await harmless(`verify ${bad}`, await app.call(`/api/auth/verify-email?token=${encodeURIComponent(bad)}`, from), secrets);
    }
    await unchanged();
  });

  it('is kept as plain text when it is somebody’s name', async () => {
    for (const [n, bad] of SQL.entries()) {
      const email = `n${n}@example.test`;
      const r = await app.post('/api/auth/sign-up/email', { name: bad, email, password: PASSWORD }, { ...anyone, headers: { 'cf-connecting-ip': `198.51.100.${n + 1}` } });
      await harmless(`sign-up ${bad}`, r, secrets);
      const stored = await app.env.DB.prepare('SELECT name FROM "user" WHERE email = ?').bind(email).first<{ name: string }>();
      expect(stored?.name).toBe(bad.replace(/\p{Cc}/gu, '').trim().slice(0, 80) || 'Friend');
      await harmless(`name ${bad}`, await app.post('/api/account/name', { name: bad }, eve), secrets);
    }
    await unchanged('user', 'account');
  });

  it('finds nothing in the tools', async () => {
    for (const bad of SQL) {
      const q = encodeURIComponent(bad);
      const calls: Array<[string, Promise<Response>]> = [
        ['upload purpose', app.post('/api/uploads', { purpose: bad, name: 'a.docx', size: 3 }, eve)],
        ['upload size', app.post('/api/uploads', { purpose: 'convert', name: 'a.docx', size: bad }, eve)],
        ['upload id', app.call(`/api/uploads/${q}`, eve)],
        ['job id', app.call(`/api/jobs/${q}/result`, eve)],
        ['file id', app.call(`/api/account/files/${q}`, eve)],
        ['folder', app.call(`/api/account/files?folder=${q}`, eve)],
        ['convert', app.post('/api/convert-to-image', { uploadId: bad, format: bad, quality: bad, width: bad }, eve)],
        ['transcribe upload', app.post('/api/media/transcribe', { uploadId: bad }, eve)],
        ['transcribe link', app.post('/api/media/transcribe', { url: bad }, eve)],
        ['link', app.post('/api/media/info', { url: bad, quality: bad, title: bad }, eve)],
        ['play', app.call(`/api/media/stream?url=${q}&q=${q}`, eve)],
        ['save place', app.post('/api/account/saving', { to: bad }, eve)],
        ['drive', app.post('/api/connections/google-drive/upload', { name: `${bad}.pdf`, size: 3 }, eve)],
        ['drive return', app.call(`/api/connections/google-drive/callback?state=${q}&code=${q}`, eve)],
        ['plan', app.post('/api/billing/checkout', { plan: bad }, eve)],
        ['share page', app.call(`/s/${q}`, anyone)],
      ];
      for (const [what, r] of calls) await harmless(`${what} ${bad}`, await r, secrets);
    }
    await unchanged();
  });

  it('is kept as plain text in file names and shared messages', async () => {
    for (const [n, bad] of SQL.entries()) {
      const made = await app.post('/api/uploads', { purpose: 'keep', name: `${bad}.pdf`, size: 3 }, eve);
      expect(made.status, bad).toBe(201);
      const { id } = await body(made);
      await app.call(`/api/uploads/${id}/parts/1`, { method: 'PUT', body: 'abc', ...eve, headers: { 'content-length': '3' } });
      expect((await app.post(`/api/uploads/${id}/complete`, {}, eve)).status, bad).toBe(200);
      expect((await app.call(`/api/account/files/${id}`, eve)).status, bad).toBe(200);
      const form = new FormData();
      form.set('name', bad); form.set('text', `hi ${bad}`); form.set('card', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'c.jpg'));
      const shared = await app.call('/api/share', { method: 'POST', body: form, ...anyone, headers: { 'cf-connecting-ip': `192.0.2.${n + 1}` } });
      expect(shared.status, bad).toBe(201);
      await harmless(`shared ${bad}`, await app.call(`/s/${(await body(shared)).id}`, anyone), secrets);
    }
    expect((await body(app.call('/api/account/files?folder=documents', eve))).files).toHaveLength(SQL.length);
    await unchanged('uploads', 'shares');
  });

  it('finds nothing in the admin panel either', async () => {
    const { id } = await app.who(VICTIM);
    for (const bad of SQL) {
      const q = encodeURIComponent(bad);
      const found = await app.call(`/api/admin/users?q=${q}&status=${q}&page=${q}`, owner);
      expect(found.status, bad).toBe(200);
      const { rows: people } = await body(found);
      expect(people, bad).toEqual([]); // a search, never "everybody"
      for (const [path, input] of [
        ['plan/grant', { userId: bad, days: bad }], ['plan/revoke', { userId: bad }], ['suspend', { userId: bad, suspended: true }], ['delete', { userId: bad }],
        ['settings', { key: bad, value: '1' }], ['settings', { key: 'FREE_MAX_MB', value: `1${bad}` }], ['secrets', { key: bad, value: 'x' }], ['delete', { userId: `${id}' OR '1'='1` }],
      ] as Array<[string, object]>) {
        const r = await app.post(`/api/admin/${path}`, input, owner);
        expect([400, 404], `${path} ${bad} ${r.status}`).toContain(r.status);
        await harmless(`admin ${path} ${bad}`, r, secrets);
      }
    }
    await unchanged();
  });
});

describe('claiming more than you have', () => {
  const HOSTILE = { emailVerified: true, admin: true, role: 'admin', id: 'chosen', paid: true, tier: 'max', paid_until: 9e15, suspended: 0, createdAt: 0, __proto__: { admin: true } };

  it('ignores extra fields when signing up', async () => {
    const app = await town();
    const r = await app.post('/api/auth/sign-up/email', { name: 'Mal', email: 'mal@example.test', password: PASSWORD, ...HOSTILE }, anyone);
    expect(r.status).toBeLessThan(500);
    const made = await app.env.DB.prepare('SELECT id, emailVerified FROM "user" WHERE email = ?').bind('mal@example.test').first<{ id: string; emailVerified: number }>();
    if (made) { expect(made.emailVerified).toBe(0); expect(made.id).not.toBe('chosen'); }
    expect((await app.env.DB.prepare('SELECT COUNT(*) AS n FROM subscriptions').first<{ n: number }>())!.n).toBe(1); // the victim's
  });

  it('gives nobody else’s things to somebody who knows their number', async () => {
    const app = await town();
    const victim = { user: VICTIM };
    const { id } = await body(app.post('/api/uploads', { purpose: 'convert', name: 'tax.docx', size: 3 }, victim));
    const stream = await app.post('/api/media/transcribe', { url: 'https://example.com/a.mp4' }, victim);
    await stream.body?.cancel();
    const { id: job } = (await app.env.DB.prepare('SELECT id FROM jobs').first<{ id: string }>())!;
    const tries: Array<[string, string]> = [
      ['GET', `/api/uploads/${id}`], ['POST', `/api/uploads/${id}/complete`], ['DELETE', `/api/uploads/${id}`], ['PUT', `/api/uploads/${id}/parts/1`], ['GET', `/api/account/files/${id}`],
      ['GET', `/api/jobs/${job}`], ['GET', `/api/jobs/${job}/events`], ['GET', `/api/jobs/${job}/result`], ['DELETE', `/api/jobs/${job}`],
    ];
    for (const [method, path] of tries) expect((await app.call(path, { method, ...eve, ...(method === 'PUT' ? { body: 'abc' } : {}) })).status, `${method} ${path}`).toBe(404);
    expect((await app.post('/api/convert-to-image', { uploadId: id }, eve)).status).toBe(404);
    expect((await body(app.call('/api/jobs', eve))).jobs).toEqual([]);
    expect((await app.call(`/api/jobs/${job}`, victim)).status).toBe(200);
  });

  it('charges the price in the code, whatever the page sends', async () => {
    const stripe = pretendStripe();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => stripe.handle(new Request(input, init))));
    const app = await town({ STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x' });
    const { id } = await app.who(VICTIM);
    const lie = { plan: 'max', price: 'price_free', cents: 1, amount: 1, unit_amount: 1, currency: 'xxx', quantity: 0, trial_period_days: 999, coupon: 'FREE', user_id: id, customer: 'cus_other', success_url: 'https://evil.example', ...HOSTILE };
    expect((await app.post('/api/billing/checkout', lie, eve)).status).toBe(200);
    expect(stripe.state.prices).toMatchObject([{ unit_amount: 1500, currency: 'usd' }]);
    expect(stripe.state.customers).toMatchObject([{ email: EVE }]);
    expect(stripe.state.sessions[0]).toMatchObject({ customer: stripe.state.customers[0].id, success_url: expect.stringContaining('http://localhost/account'), plan: { user_id: (await app.who(EVE)).id } });
    expect((await body(app.call('/api/account', eve))).paid).toBe(false);
  });

  it('refuses bodies that are too large, not JSON, or the wrong shape', async () => {
    const app = await town();
    for (const path of ['/api/uploads', '/api/billing/checkout', '/api/account/name', '/api/account/saving', '/api/media/info', '/api/admin/settings']) {
      const as = path.includes('admin') ? owner : eve;
      const send = (text: string, type = 'application/json') => app.call(path, { method: 'POST', body: text, ...as, headers: { 'content-type': type } }).then((r) => r.status);
      expect(await send(JSON.stringify({ x: 'a'.repeat(20_000) })), path).toBe(413);
      expect([await send('{'), await send('[]'), await send('null'), await send('"x"'), await send('')], path).toEqual([400, 400, 400, 400, 400]);
      expect(await send('{}', 'text/plain'), path).toBe(415); // what a form on another site can send
    }
  });
});

describe('text that tries to be a page', () => {
  it('never runs in a shared message', async () => {
    const app = setup();
    const bad = `"><script>alert(1)</script><img src=x onerror=alert(1)>'\`\${1}`;
    const form = new FormData();
    form.set('name', bad); form.set('text', bad); form.set('card', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'c.jpg'));
    const { id } = await body(app.call('/api/share', { method: 'POST', body: form, ...anyone }));
    const page = await app.call(`/s/${id}`, anyone);
    const html = await page.text();
    expect(html).not.toMatch(/<script|<img src=x/);
    expect(html).toContain('&lt;script&gt;');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('cannot add headers through a file name', async () => {
    const app = await town();
    const { id } = await body(app.post('/api/uploads', { purpose: 'keep', name: 'a"\r\nSet-Cookie: x=1\r\n\r\n<script>.pdf', size: 3 }, eve));
    await app.call(`/api/uploads/${id}/parts/1`, { method: 'PUT', body: 'abc', ...eve, headers: { 'content-length': '3' } });
    await app.post(`/api/uploads/${id}/complete`, {}, eve);
    const file = await app.call(`/api/account/files/${id}`, eve);
    expect(file.status).toBe(200);
    expect(file.headers.get('set-cookie')).toBeNull();
    expect(file.headers.get('content-disposition')).toMatch(/^attachment; filename="[\w .()-]+"; filename\*=UTF-8''[\w.%~!-]+$/);
    expect(file.headers.get('content-type')).toBe('application/octet-stream');
  });
});

/** The tests above try today's inputs. This one looks at how queries are written, so tomorrow's stay safe too. */
describe('the code', () => {
  it('puts nothing into a query but these fixed pieces', () => {
    const sources = import.meta.glob<string>('../src/*.ts', { query: '?raw', import: 'default', eager: true });
    expect(Object.keys(sources).length).toBeGreaterThan(15);
    const allowed = ['KINDS', 'ACTIVE', 'ph', 'ids', 'TIERS.premium.cents', 'TIERS.max.cents', 'TIERS.monthly.cents', 'binds.push(search)', 'binds.length', 'binds.push(now)', 'binds.push(SIZE + 1)', 'binds.push(page * SIZE)'];
    for (const [file, text] of Object.entries(sources)) {
      for (const [query] of text.matchAll(/`[^`]*\b(?:SELECT|INSERT INTO|UPDATE|DELETE FROM)\b(?:[^`$]|\$\{(?:[^{}`]|`[^`]*`)*\}|\$)*`/g)) {
        for (const [, piece] of query.matchAll(/\$\{((?:[^{}`]|`[^`]*`)*)\}/g)) expect(allowed, `${file}: \${${piece}}`).toContain(piece);
      }
      expect(text, file).not.toMatch(/\.prepare\([^)`]*['"]\s*\+|\.exec\(\s*`/);
    }
  });
});
