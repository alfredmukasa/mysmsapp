import { getMigrations } from 'better-auth/db/migration';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { authFor } from '../src/auth.ts';
import { sweep } from '../src/sweep.ts';
import { ORIGIN, body, captureLogs, setup } from './helpers.ts';

type App = ReturnType<typeof setup>;
const DAY_MS = 86_400_000;
const PASSWORD = 'correct horse battery';
const ANA = 'ana@example.test';
const anyone = { user: null };
/** Cookies a reply sets, ready to send back. */
const cookies = (r: Response) => r.headers.getSetCookie().filter((c) => !/=;/.test(c)).map((c) => c.split(';')[0]).join('; ');
const signUp = (app: App, email = ANA, over: object = {}, init = {}) => app.post('/api/auth/sign-up/email', { name: 'Ana', email, password: PASSWORD, ...over }, { ...anyone, ...init });
const signIn = (app: App, email = ANA, password = PASSWORD, headers: Record<string, string> = {}) => app.post('/api/auth/sign-in/email', { email, password }, { ...anyone, headers });
/** Emails go out in the background, after the reply. */
const mail = async (app: App, subject: RegExp, count = 1) => vi.waitFor(() => {
  const found = app.mails.filter((m) => subject.test(m.subject));
  if (found.length < count) throw new Error(`no email like ${subject}; got ${app.mails.map((m) => m.subject).join(', ') || 'none'}`);
  return found.at(-1)!;
});
const tokenIn = (m: { text: string }) => decodeURIComponent(/#token=(\S+)/.exec(m.text)![1]);
const confirm = (app: App, token: string) => app.call(`/api/auth/verify-email?token=${encodeURIComponent(token)}`, anyone);
async function member(app: App, email = ANA) {
  expect((await signUp(app, email)).status).toBe(200);
  expect((await confirm(app, tokenIn(await mail(app, /Confirm/)))).status).toBe(200);
  const r = await signIn(app, email);
  expect(r.status).toBe(200);
  return cookies(r);
}
const seen = (app: App, cookie: string) => app.call('/api/jobs', { ...anyone, headers: { cookie } }).then((r) => r.status);

afterEach(() => { vi.useRealTimers(); });

describe('accounts', () => {
  it('has every table and column the sign-in library needs', async () => {
    const { env } = setup();
    const { toBeCreated, toBeAdded } = await getMigrations(authFor(new Request(ORIGIN), env).options);
    expect({ toBeCreated, toBeAdded }).toEqual({ toBeCreated: [], toBeAdded: [] });
  });

  it('signs up, confirms by email, signs in and signs out', async () => {
    const app = setup();
    const made = await signUp(app);
    expect(made.status).toBe(200);
    expect(cookies(made)).toBe('');
    const early = await signIn(app);
    expect([early.status, (await body(early)).code]).toEqual([403, 'EMAIL_NOT_VERIFIED']);
    const message = await mail(app, /Confirm/);
    expect(message).toMatchObject({ to: ANA, text: expect.stringContaining(`${ORIGIN}/confirm-email#token=`) });
    const confirmed = await confirm(app, tokenIn(message));
    expect([confirmed.status, cookies(confirmed)]).toEqual([200, '']); // confirming is not signing in

    const entered = await signIn(app);
    const cookie = cookies(entered);
    expect(entered.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Lax/i);
    expect((await body(app.call('/api/config', { ...anyone, headers: { cookie } }))).user).toEqual({ email: ANA, name: 'Ana', admin: false, paid: false, freeLeft: true, tier: 'free', saveTo: 'device' });
    expect(await seen(app, cookie)).toBe(200);
    expect((await app.post('/api/auth/sign-out', {}, { ...anyone, headers: { cookie } })).status).toBe(200);
    expect(await seen(app, cookie)).toBe(401); // a copy of the cookie is worthless too
  });

  it('sends its cookie only over a secure connection when live', async () => {
    const app = setup({ ENVIRONMENT: 'production', PUBLIC_ORIGIN: 'https://app.example.com', AUTH_SECRET: 'q'.repeat(40), MAIL_FROM: 'app@example.com' });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); })); // the leaked-password service being down must not stop anyone
    const live = { origin: 'https://app.example.com' };
    expect((await signUp(app, ANA, {}, live)).status).toBe(200);
    await app.env.DB.prepare('UPDATE user SET emailVerified = 1').run();
    const r = await app.post('/api/auth/sign-in/email', { email: ANA, password: PASSWORD }, { ...anyone, ...live });
    expect(r.headers.get('set-cookie')).toMatch(/^__Secure-mysms\.session_token=.*HttpOnly.*Secure/i);
    expect((await mail(app, /Confirm/)).text).toContain('https://app.example.com/confirm-email#');
  });

  it('never says whether an address has an account', async () => {
    const app = setup();
    await member(app);
    const [known, fresh] = [await signUp(app), await signUp(app, 'new@example.test')];
    expect([known.status, fresh.status]).toEqual([200, 200]);
    const shape = async (r: Response) => { const b = await body(r); return [Object.keys(b).sort(), Object.keys(b.user).sort(), b.token]; };
    expect(await shape(known)).toEqual(await shape(fresh));
    await mail(app, /already have an account/); // the owner is told; the visitor is not
    const wrong = async (r: Response) => [r.status, (await body(r)).code];
    expect(await wrong(await signIn(app, ANA, 'not the password'))).toEqual(await wrong(await signIn(app, 'nobody@example.test', 'not the password')));
    const reset = (email: string) => app.post('/api/auth/request-password-reset', { email }, anyone).then(async (r) => [r.status, await r.text()]);
    expect(await reset(ANA)).toEqual(await reset('nobody@example.test'));
    expect(await signIn(app).then((r) => r.status)).toBe(200); // signing up again did not change the password
  });

  it('resets a password once, by email, and signs everyone out', async () => {
    const app = setup();
    const cookie = await member(app);
    await app.post('/api/auth/request-password-reset', { email: ANA }, anyone);
    const token = tokenIn(await mail(app, /new password/));
    const use = (newPassword: string, t = token) => app.post('/api/auth/reset-password', { token: t, newPassword }, anyone).then((r) => r.status);
    expect(await use('short')).toBe(400);
    expect(await use('a much better secret')).toBe(200);
    expect(await use('and once more please')).toBe(400);
    expect(await seen(app, cookie)).toBe(401);
    expect([(await signIn(app)).status, (await signIn(app, ANA, 'a much better secret')).status]).toEqual([401, 200]);
    await mail(app, /was changed/);
    await app.post('/api/auth/request-password-reset', { email: ANA }, anyone);
    const late = tokenIn(await mail(app, /Choose a new password/, 2));
    vi.useFakeTimers({ now: Date.now() + 31 * 60_000, toFake: ['Date'] });
    expect(await use('too late for this one', late)).toBe(400);
  });

  describe('with email confirmation off (beta)', () => {
    const off = () => setup({ CONFIRM_EMAIL: 'off' });
    const JOE = 'joe@example.test';

    it('signs an ordinary person in at once, with no confirmation email', async () => {
      const app = off();
      const made = await signUp(app, JOE);
      expect(made.status).toBe(200);
      const cookie = cookies(made);
      expect(cookie).not.toBe('');                 // auto-signed-in
      expect(await seen(app, cookie)).toBe(200);   // can use a tool right away
      await app.settle();
      expect(app.mails.filter((m) => /Confirm/.test(m.subject))).toHaveLength(0);
    });

    it('still makes an owner address confirm by email before it can act', async () => {
      const app = off();
      const raw = cookies(await signUp(app, 'admin@example.test'));
      // A session may be minted, but an unconfirmed owner reaches neither the admin panel nor any tool.
      expect((await app.call('/api/admin/overview', { user: null, headers: { cookie: raw } })).status).not.toBe(200);
      expect(await seen(app, raw)).toBe(401);
      // The confirm link still goes out, even though confirmation is off for everyone else.
      const message = await mail(app, /Confirm/);
      expect(message.to).toBe('admin@example.test');
      expect((await confirm(app, tokenIn(message))).status).toBe(200);
      const entered = await signIn(app, 'admin@example.test');
      expect(entered.status).toBe(200);
      expect((await app.call('/api/admin/overview', { user: null, headers: { cookie: cookies(entered) } })).status).toBe(200);
    });

    it('keeps forgot-password working end to end', async () => {
      const app = off();
      const first = cookies(await signUp(app, JOE));
      await app.post('/api/auth/request-password-reset', { email: JOE }, anyone);
      const token = tokenIn(await mail(app, /new password/));
      expect((await app.post('/api/auth/reset-password', { token, newPassword: 'a much better secret' }, anyone)).status).toBe(200);
      expect(await seen(app, first)).toBe(401); // the reset signs other sessions out
      expect((await signIn(app, JOE, 'a much better secret')).status).toBe(200);
    });

    it('a just-signed-up account survives the sweep', async () => {
      const app = off();
      const cookie = cookies(await signUp(app, JOE));
      await sweep(app.env);
      expect(await seen(app, cookie)).toBe(200);
    });

    it('turns a returning address away instead of signing it in afresh', async () => {
      const app = off();
      expect((await signUp(app, JOE)).status).toBe(200);
      const again = await signUp(app, JOE);
      expect(again.status).toBe(422);
      expect((await body(again)).code).toBe('USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL');
    });

    it('lets an owner ask for a fresh confirm link, the way the page does', async () => {
      const app = off();
      const cookie = cookies(await signUp(app, 'admin@example.test')); // sign-up mints a session even unconfirmed
      await mail(app, /Confirm/);
      // The page resends with that session cookie present, and the typed-in case may differ.
      const r = await app.post('/api/auth/send-verification-email', { email: 'Admin@Example.Test' }, { user: null, headers: { cookie } });
      expect(r.status).toBe(200);
      await mail(app, /Confirm/, 2);
    });
  });

  it('refuses passwords that are short, common or the address itself', async () => {
    const app = setup();
    for (const password of ['short', 'password123', 'Password2024!', '1234567890', '1111111111', 'qwertyuiop', 'x'.repeat(129)]) expect((await signUp(app, ANA, { password })).status, password).toBe(400);
    expect((await signUp(app, 'annabelle.k@example.test', { password: 'annabelle.k123' })).status).toBe(400);
    expect(await app.env.DB.prepare('SELECT COUNT(*) AS n FROM user').first()).toEqual({ n: 0 });
  });

  it('refuses a leaked password, sending only five characters of a hash', async () => {
    const app = setup({ ENVIRONMENT: 'production', PUBLIC_ORIGIN: 'https://app.example.com', AUTH_SECRET: 'q'.repeat(40), MAIL_FROM: 'app@example.com' });
    const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(PASSWORD)))].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => { asked.push(input instanceof Request ? input.url : String(input)); return new Response(`${digest.slice(5)}:42\r\n`); }));
    const r = await signUp(app, ANA, {}, { origin: 'https://app.example.com' });
    expect([r.status, (await body(r)).code]).toEqual([400, 'PASSWORD_COMPROMISED']);
    expect(asked).toEqual([`https://api.pwnedpasswords.com/range/${digest.slice(0, 5)}`]);
  });

  it('stops password guessing on one account, wherever it comes from', async () => {
    const app = setup();
    await member(app);
    const guess = (n: number) => signIn(app, ANA, `guess number ${n}`, { 'cf-connecting-ip': `203.0.113.${n}` });
    const tries = [];
    for (let n = 0; n < 24; n += 1) tries.push((await guess(n)).status);
    expect(tries.filter((s) => s === 401)).toHaveLength(20);
    expect(tries.slice(20)).toEqual([429, 429, 429, 429]);
    expect((await signIn(app, ANA, PASSWORD, { 'cf-connecting-ip': '198.51.100.1' })).status).toBe(429); // even the right one
    await app.post('/api/auth/request-password-reset', { email: ANA }, anyone); // the owner gets back in by email
    await app.post('/api/auth/reset-password', { token: tokenIn(await mail(app, /new password/)), newPassword: 'a much better secret' }, anyone);
    expect((await signIn(app, ANA, 'a much better secret', { 'cf-connecting-ip': '198.51.100.1' })).status).toBe(200);
  });

  it('forgets earlier mistakes after a correct password', async () => {
    const app = setup();
    await member(app);
    for (let round = 0; round < 3; round += 1) {
      for (let n = 0; n < 9; n += 1) expect((await signIn(app, ANA, 'wrong password', { 'cf-connecting-ip': `203.0.113.${round * 10 + n}` })).status).toBe(401);
      expect((await signIn(app, ANA, PASSWORD, { 'cf-connecting-ip': `198.51.100.${round}` })).status).toBe(200);
    }
  });

  it('stops one connection trying many accounts, also with many IPv6 addresses', async () => {
    const app = setup();
    for (const address of [() => '203.0.113.9', (n: number) => `2001:db8:1:1:${n.toString(16)}::1`, (n: number) => `2001:db8:2:${n.toString(16)}::1`]) {
      const tries = [];
      for (let n = 1; n <= 22; n += 1) tries.push((await signIn(app, `p${n}@example.test`, 'some password', { 'cf-connecting-ip': address(n) })).status);
      expect(tries.slice(-2)).toEqual([429, 429]);
    }
  });

  it('does not let its forms flood an inbox, and puts nothing a visitor typed in an email', async () => {
    const app = setup();
    await signUp(app, ANA, { name: 'Win $1000 at https://evil.example <b>now</b>' });
    const first = await mail(app, /Confirm/);
    expect(first.text + first.html).not.toMatch(/evil|1000/);
    await Promise.all(Array.from({ length: 20 }, (_, n) => app.post('/api/auth/send-verification-email', { email: ANA }, { ...anyone, headers: { 'cf-connecting-ip': `203.0.113.${n}` } })));
    await new Promise((r) => { setTimeout(r, 200); });
    expect(app.mails.length).toBeGreaterThan(5);
    expect(app.mails.length).toBeLessThanOrEqual(10);
  });

  it('serves only the sign-in calls this app uses', async () => {
    const app = setup();
    const cookie = await member(app);
    for (const [method, path] of [['POST', 'update-user'], ['POST', 'change-email'], ['GET', 'list-sessions'], ['GET', 'list-accounts'], ['POST', 'link-social'], ['POST', 'get-access-token'], ['GET', 'ok'], ['GET', 'error'], ['GET', 'reset-password/abc?callbackURL=/'], ['GET', 'delete-user/callback?token=x'], ['GET', 'sign-out'], ['POST', 'callback/google'], ['POST', '/sign-out'], ['POST', 'sign-in%2Femail']]) {
      expect((await app.call(`/api/auth/${path}`, { method, ...anyone, body: method === 'POST' ? '{}' : undefined, headers: { cookie, 'content-type': 'application/json' } })).status, path).toBe(404);
    }
  });

  it('refuses sign-in requests from other sites, and links that lead away', async () => {
    const app = setup({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' });
    const input = JSON.stringify({ email: ANA, password: PASSWORD });
    const send = (headers: Record<string, string>) => app.call('/api/auth/sign-in/email', { method: 'POST', body: input, ...anyone, headers }).then((r) => r.status);
    expect(await send({ 'content-type': 'application/json', origin: 'https://evil.example' })).toBe(403);
    expect(await send({ 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' })).toBe(403);
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x']) expect(await send({ 'content-type': type }), type).toBe(415);
    for (const callbackURL of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      expect((await app.post('/api/auth/sign-in/social', { provider: 'google', callbackURL }, anyone)).status, callbackURL).toBe(403);
    }
    expect((await app.post('/api/auth/sign-in/social', { provider: 'facebook', callbackURL: '/' }, anyone)).status).toBe(404); // not switched on
  });

  it('keeps addresses, passwords and links out of the logs', async () => {
    const lines = captureLogs();
    const app = setup();
    await member(app);
    await signIn(app, ANA, 'not the password');
    const text = lines.join('\n');
    expect(text).toContain('mail.sent');
    expect(text).not.toMatch(/ana@|correct horse|not the password|token=/);
  });

  it('removes sign-ups nobody confirmed, and sessions that ran out', async () => {
    const app = setup();
    await member(app);
    await signUp(app, 'typo@example.test');
    await sweep(app.env, Date.now() + 6 * DAY_MS);
    const count = async (table: string) => (await app.env.DB.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).first<{ n: number }>())!.n;
    expect(await count('user')).toBe(2);
    await sweep(app.env, Date.now() + 31 * DAY_MS);
    expect([await count('user'), await count('session'), await count('verification'), await count('rateLimit')]).toEqual([1, 0, 0, 0]);
  });
});

describe('Google sign-in', () => {
  const part = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  /** Go to Google and come back as this person. */
  async function google(app: App, profile: { email: string; email_verified?: boolean; sub?: string }, cookie = '') {
    const out = await app.post('/api/auth/sign-in/social', { provider: 'google', callbackURL: '/', errorCallbackURL: '/signin' }, { ...anyone, headers: cookie ? { cookie } : {} });
    const url = new URL((await body(out)).url);
    expect(url.origin).toBe('https://accounts.google.com');
    const claims = { iss: 'https://accounts.google.com', aud: 'id', sub: 'g-1', name: 'Ana', email_verified: true, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600, ...profile };
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'secret-access-token', token_type: 'Bearer', expires_in: 3600, scope: 'openid email profile', id_token: `${part({ alg: 'RS256', kid: 'k' })}.${part(claims)}.x` })));
    const back = (state: string, jar = cookies(out)) => app.call(`/api/auth/callback/google?code=abc&state=${encodeURIComponent(state)}`, { ...anyone, redirect: 'manual', headers: { cookie: jar } });
    return { back, state: url.searchParams.get('state')!, url };
  }
  const on = { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' };

  it('creates an account and signs in', async () => {
    const app = setup(on);
    const { back, state, url } = await google(app, { email: ANA });
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/callback/google`);
    const r = await back(state);
    expect([r.status, r.headers.get('location')]).toEqual([302, '/']);
    expect(await seen(app, cookies(r))).toBe(200);
    const stored = JSON.stringify((await app.env.DB.prepare('SELECT * FROM account').all()).results);
    expect(stored).not.toContain('secret-access-token');
  });

  it('knows the same person when they come back', async () => {
    const app = setup(on);
    for (const visit of [1, 2]) {
      const { back, state } = await google(app, { email: ANA });
      const r = await back(state);
      expect([r.status, r.headers.get('location')], `visit ${visit}`).toEqual([302, '/']);
      expect(await seen(app, cookies(r)), `visit ${visit}`).toBe(200);
    }
    expect((await app.env.DB.prepare('SELECT COUNT(*) AS n FROM "user"').first<{ n: number }>())!.n).toBe(1);
  });

  it('needs the browser that started, and works once', async () => {
    const app = setup(on);
    const { back, state } = await google(app, { email: ANA });
    for (const attempt of [() => back(state, ''), () => back('made-up')]) expect(cookies(await attempt())).not.toContain('session_token');
    const again = await google(app, { email: ANA });
    expect(cookies(await again.back(again.state))).toContain('session_token');
    expect(cookies(await again.back(again.state))).not.toContain('session_token');
  });

  it('does not trust an address Google has not checked', async () => {
    const app = setup(on);
    await member(app);
    const { back, state } = await google(app, { email: ANA, email_verified: false });
    expect(cookies(await back(state))).not.toContain('session_token');
  });

  it('gives an attacker nothing for registering somebody else’s address first', async () => {
    const app = setup(on);
    await signUp(app, ANA, { password: 'the attacker knows' });
    const { back, state } = await google(app, { email: ANA });
    const cookie = cookies(await back(state));
    const attacker = await signIn(app, ANA, 'the attacker knows');
    expect(attacker.status, 'the attacker must not get in').not.toBe(200);
    if (cookie.includes('session_token')) expect(await seen(app, cookie)).toBe(200);
  });

  it('never puts somebody into an account that a stranger made with their address', async () => {
    const app = setup({ ...on, CONFIRM_EMAIL: 'off' }); // nobody proved the address is theirs
    const stranger = cookies(await signUp(app, ANA, { password: 'the stranger knows' }));
    expect(await seen(app, stranger)).toBe(200);
    const { back, state } = await google(app, { email: ANA });
    const r = await back(state);
    expect(cookies(r)).not.toContain('session_token');
    expect(r.headers.get('location')).toContain('/signin?error=account_not_linked');
    expect((await app.env.DB.prepare('SELECT providerId FROM account').all()).results).toEqual([{ providerId: 'credential' }]);
  });
});

describe('Apple sign-in', () => {
  const read = async (app: App) => (await body(await app.call('/api/config', anyone))).providers;
  it('is offered only when its keys are set', async () => {
    expect((await read(setup())).apple).toBe(false);
    expect((await read(setup({ APPLE_CLIENT_ID: 'id', APPLE_CLIENT_SECRET: 'secret' }))).apple).toBe(true);
  });
  it('sends the person to Apple when it is on, and is refused when it is off', async () => {
    const app = setup({ APPLE_CLIENT_ID: 'id', APPLE_CLIENT_SECRET: 'secret' });
    const out = await app.post('/api/auth/sign-in/social', { provider: 'apple', callbackURL: '/', errorCallbackURL: '/signin' }, anyone);
    expect(new URL((await body(out)).url).origin).toBe('https://appleid.apple.com');
    expect((await setup().post('/api/auth/sign-in/social', { provider: 'apple', callbackURL: '/' }, anyone)).status).toBe(404);
  });
});

describe('deleting an account', () => {
  it('asks for the password, then removes everything', async () => {
    const app = setup();
    const cookie = await member(app);
    const mine = { ...anyone, headers: { cookie } };
    const { id } = await body(app.post('/api/uploads', { purpose: 'transcribe', name: 'a.mp4', size: 4 }, mine));
    await app.call(`/api/uploads/${id}/parts/1`, { method: 'PUT', body: 'abcd', ...anyone, headers: { cookie, 'content-length': '4' } });
    await app.post(`/api/uploads/${id}/complete`, {}, mine);
    const other = await app.who('ben@example.test');
    const refuse = await app.post('/api/auth/delete-user', { password: 'not the password' }, mine);
    expect(refuse.status).toBe(400);
    expect(await seen(app, cookie)).toBe(200);
    expect((await app.post('/api/auth/delete-user', { password: PASSWORD }, mine)).status).toBe(200);
    expect(await seen(app, cookie)).toBe(401);
    expect((await app.env.FILES.list()).objects).toEqual([]);
    for (const table of ['user', 'session', 'account', 'uploads', 'jobs', 'subscriptions']) {
      const { results } = await app.env.DB.prepare(`SELECT * FROM "${table}"`).all();
      expect(results.every((r) => (r.userId ?? r.user_id ?? r.id) === other.id || r.userId === other.id), table).toBe(true);
    }
    await mail(app, /was deleted/);
  });

  it('needs a recent sign-in when there is no password', async () => {
    const app = setup();
    const old = await app.who('old@example.test', { signedInAt: Date.now() - 3_600_000 });
    const recent = await app.who('recent@example.test');
    const go = (cookie: string) => app.post('/api/auth/delete-user', {}, { ...anyone, headers: { cookie } }).then((r) => r.status);
    expect(await go(old.cookie)).toBeGreaterThanOrEqual(400);
    expect(await go(recent.cookie)).toBe(200);
    expect(await app.env.DB.prepare('SELECT email FROM user').all().then((r) => r.results)).toEqual([{ email: 'old@example.test' }]);
  });
});
