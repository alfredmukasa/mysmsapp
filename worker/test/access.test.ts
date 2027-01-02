import { describe, expect, it } from 'vitest';
import { allowedDestination } from '../src/egress.ts';
import { body, person, setup, signCookieValue } from './helpers.ts';

const PROTECTED: Array<[string, string]> = [
  ['POST', '/api/uploads'], ['GET', '/api/jobs'],
  ['POST', '/api/media/info'], ['GET', '/api/media/stream?url=https://example.com/a.mp4'], ['POST', '/api/media/download'],
  ['POST', '/api/media/transcribe'], ['GET', '/api/account'], ['GET', '/api/account/devices'], ['POST', '/api/account/devices/sign-out'], ['POST', '/api/billing/checkout'], ['POST', '/api/billing/portal'], ['POST', '/api/billing/refresh'],
  ['GET', '/api/convert/capabilities'], ['POST', '/api/convert-to-image'], ['GET', '/api/health/container'],
  ['GET', '/api/admin/overview'], ['GET', '/api/admin/users'], ['GET', '/api/admin/usage'], ['GET', '/api/admin/payments'],
  ['GET', '/api/admin/services'], ['GET', '/api/admin/secrets'], ['GET', '/api/admin/settings'], ['GET', '/api/admin/logs'],
  ['GET', '/api/transfers'], ['POST', '/api/transfers'], ['GET', '/api/sharing'], ['POST', '/api/sharing'], ['POST', '/api/sharing/address'], ['POST', '/api/sharing/address/confirm'],
  ...(['stop', 'check', 'complete', 'appeal', 'people', 'people/00000000-0000-4000-8000-000000000000/again'].map((x) => ['POST', `/api/transfers/00000000-0000-4000-8000-000000000000/${x}`] as [string, string])),
  ['GET', '/api/transfers/00000000-0000-4000-8000-000000000000'], ['DELETE', '/api/transfers/00000000-0000-4000-8000-000000000000'], ['GET', '/api/transfers/00000000-0000-4000-8000-000000000000/activity'], ['DELETE', '/api/transfers/00000000-0000-4000-8000-000000000000/people/00000000-0000-4000-8000-000000000000'], ['PUT', '/api/transfers/00000000-0000-4000-8000-000000000000/files/00000000-0000-4000-8000-000000000000/parts/1'], ['DELETE', '/api/transfers/AAAAAAAAAAAAAAAAAAAAAA'],
  ['GET', '/api/admin/cases'], ['GET', '/api/admin/cases/00000000-0000-4000-8000-000000000000'], ['POST', '/api/admin/cases/00000000-0000-4000-8000-000000000000'], ['GET', '/api/admin/sharing'],
  ['POST', '/api/admin/settings'], ['POST', '/api/admin/secrets'], ['POST', '/api/admin/plan/grant'], ['POST', '/api/admin/plan/revoke'], ['POST', '/api/admin/suspend'], ['POST', '/api/admin/delete'],
];

describe('routing', () => {
  it('answers unknown API routes with JSON 404, wrong methods with 405', async () => {
    const { call, runner } = setup();
    for (const path of ['/api/nope', '/api/', '/api/internal/jobs/x', '/api/media/other', '/api/uploads/not-an-id']) {
      const r = await call(path);
      expect(r.status, path).toBe(404);
      expect(r.headers.get('content-type')).toContain('application/json');
    }
    const wrong = await call('/api/convert-to-image');
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get('allow')).toBe('POST');
    expect(runner.fetch).not.toHaveBeenCalled();
  });

  it('never caches private responses', async () => {
    const { call } = setup();
    for (const path of ['/api/config', '/api/jobs', '/api/convert/capabilities']) expect((await call(path)).headers.get('cache-control')).toContain('no-store');
  });
});

describe('identity', () => {
  it('refuses anonymous callers on every protected route', async () => {
    const { call, runner } = setup();
    for (const [method, path] of PROTECTED) expect((await call(path, { method, user: null })).status, path).toBe(401);
    expect(runner.fetch).not.toHaveBeenCalled();
  });

  it('refuses other addresses, forged cookies and forged headers', async () => {
    const { call, env } = setup();
    // Accounts only exist on the one address they were set up for.
    expect((await call('/api/jobs', { origin: 'https://mysmsapp-other.example.workers.dev' })).status).toBe(503);
    const live = setup({ ENVIRONMENT: 'production', PUBLIC_ORIGIN: 'https://app.example.com', AUTH_SECRET: 'q'.repeat(40), MAIL_FROM: 'app@example.com' });
    const { id } = await person(live.env, 'victim@example.test');
    const token = (await env.DB.prepare('SELECT token FROM session WHERE userId = ?').bind(id).first<{ token: string }>())!.token;
    const forged = [
      'mysms_local_user=admin%40example.test', `__Secure-mysms.session_token=${token}`, `__Secure-mysms.session_token=${token}.${btoa('x'.repeat(32))}`,
      `__Secure-mysms.session_token=${await signCookieValue(token, 'only-for-this-machine-never-deployed-0123456789')}`, // the key in this public repository
      `__Secure-mysms.session_token=${await signCookieValue(crypto.randomUUID(), 'q'.repeat(40))}`,
    ];
    for (const cookie of forged) expect((await live.call('/api/jobs', { origin: 'https://app.example.com', user: null, headers: { cookie } })).status, cookie).toBe(401);
    for (const [name, value] of [['authorization', `Bearer ${token}`], ['cf-access-jwt-assertion', 'a.b.c'], ['x-user-id', id]]) expect((await live.call('/api/jobs', { origin: 'https://app.example.com', user: null, headers: { [name]: value } })).status, name).toBe(401);
    // The same check lets the real cookie in, so the refusals above mean something.
    const cookie = `__Secure-mysms.session_token=${await signCookieValue(token, 'q'.repeat(40))}`;
    expect((await live.call('/api/jobs', { origin: 'https://app.example.com', user: null, headers: { cookie } })).status).toBe(200);
  });

  it('stays closed until accounts are fully set up', async () => {
    const complete = { ENVIRONMENT: 'production', PUBLIC_ORIGIN: 'https://app.example.com', AUTH_SECRET: 'q'.repeat(40), MAIL_FROM: 'app@example.com' };
    for (const missing of [{ AUTH_SECRET: '' }, { AUTH_SECRET: 'short' }, { MAIL_FROM: '' }, { PUBLIC_ORIGIN: '' }, { PUBLIC_ORIGIN: 'http://app.example.com' }]) {
      const { call } = setup({ ...complete, ...missing });
      for (const [method, path] of PROTECTED) expect((await call(path, { method, origin: 'https://app.example.com' })).status, path).toBe(503);
      expect(await body(call('/api/config', { origin: 'https://app.example.com' }))).toMatchObject({ signIn: false, user: null });
      expect((await call('/api/auth/sign-in/email', { method: 'POST', origin: 'https://app.example.com', user: null })).status).toBe(503);
    }
  });

  it('does not count somebody whose email address is not confirmed', async () => {
    const { call, who } = setup();
    await who('new@example.test', { confirmed: false });
    expect((await call('/api/jobs', { user: 'new@example.test' })).status).toBe(401);
    await who('admin@example.test', { confirmed: false });
    expect((await call('/api/health/container', { user: 'admin@example.test' })).status).toBe(401);
  });

  it('refuses requests sent by other sites', async () => {
    const { post, call } = setup();
    expect((await post('/api/uploads', {}, { headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect((await post('/api/uploads', {}, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect((await call('/api/media/stream?url=https://example.com/a.mp4', { headers: { 'sec-fetch-site': 'same-site' } })).status).toBe(403);
  });
});

describe('container proxy', () => {
  it('passes the request on without cookies or identity, and streams the reply back', async () => {
    const { call, post, runner } = setup();
    runner.fetch.mockResolvedValueOnce(new Response('bytes', { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-4/10', 'accept-ranges': 'bytes', 'set-cookie': 'x=1', 'x-powered-by': 'x' } }));
    const r = await call('/api/media/stream?url=https%3A%2F%2Fexample.com%2Fa.mp4&q=best&extra=1', { headers: { range: 'bytes=0-4', authorization: 'Bearer x' } });
    expect(r.status).toBe(206);
    expect(await r.text()).toBe('bytes');
    expect(r.headers.get('content-range')).toBe('bytes 0-4/10');
    expect(r.headers.get('set-cookie')).toBeNull();
    const sent = runner.fetch.mock.calls[0][0] as Request;
    expect(sent.headers.get('range')).toBe('bytes=0-4');
    for (const h of ['cookie', 'authorization', 'x-internal-token']) expect(sent.headers.get(h)).toBeNull();
    expect(sent.url).toBe('http://container/api/media/stream?url=https%3A%2F%2Fexample.com%2Fa.mp4&q=best');
    runner.fetch.mockResolvedValueOnce(Response.json({ message: 'Private video.' }, { status: 400 }));
    const failed = await post('/api/media/info', { url: 'https://example.com/a.mp4' });
    expect([failed.status, await failed.json()]).toEqual([400, { message: 'Private video.' }]);
  });

  it('asks again after a dropped connection, but only for reads', async () => {
    const { call, post, runner } = setup();
    runner.fetch.mockRejectedValueOnce(new Error('Network connection lost.'));
    expect((await call('/api/media/stream?url=https%3A%2F%2Fexample.com%2Fa.mp4')).status).toBe(200);
    expect(runner.fetch).toHaveBeenCalledTimes(2);
    runner.fetch.mockRejectedValueOnce(new Error('Network connection lost.'));
    const r = await post('/api/media/info', { url: 'https://example.com/a.mp4' });
    expect([r.status, (await body(r)).code]).toEqual([502, 'interrupted']);
    expect(runner.fetch).toHaveBeenCalledTimes(3);
  });

  it('refuses private and internal links before a container is involved', async () => {
    const { post, call, runner } = setup();
    for (const url of ['http://localhost/a', 'http://127.0.0.1/', 'http://169.254.169.254/latest', 'http://10.1.2.3/', 'http://[::1]/', 'http://0x7f000001/', 'http://2130706433/', 'http://db.internal/', 'file:///etc/passwd', 'ftp://example.com/a', 'https://user:pw@example.com/', 'https://example.com:8443/', 'nonsense']) {
      expect((await post('/api/media/info', { url })).status, url).toBe(400);
      expect((await post('/api/media/transcribe', { url })).status, url).toBe(400);
      expect((await call(`/api/media/stream?url=${encodeURIComponent(url)}`)).status, url).toBe(400);
    }
    expect(runner.fetch).not.toHaveBeenCalled();
    expect(allowedDestination(new URL('https://video.example.com/watch?v=1'))).toBe(true);
    expect(allowedDestination(new URL('http://192.0.2.10/'))).toBe(false);
  });

  it('limits how often one person can use costly tools', async () => {
    const { post, runner } = setup({ MEDIA_USER_DAILY: '2' });
    const go = (user?: string) => post('/api/media/info', { url: 'https://example.com/a.mp4' }, { user });
    expect((await Promise.all([go(), go(), go(), go()])).map((r) => r.status).sort()).toEqual([200, 200, 429, 429]);
    expect(runner.fetch).toHaveBeenCalledTimes(2);
    expect((await go('ben@example.test')).status).toBe(200);
  });

  it('does not use up a turn when the container is busy', async () => {
    const { post, runner } = setup({ MEDIA_USER_DAILY: '1' });
    const go = async () => (await post('/api/media/info', { url: 'https://example.com/a.mp4' })).status;
    for (let n = 0; n < 3; n += 1) { runner.fetch.mockResolvedValueOnce(Response.json({ message: 'busy' }, { status: 503, headers: { 'Retry-After': '15' } })); expect(await go()).toBe(503); }
    expect([await go(), await go()]).toEqual([200, 429]);
  });

  it('keeps container diagnostics for administrators', async () => {
    const { call } = setup();
    expect((await call('/api/health/container')).status).toBe(403);
    expect((await call('/api/health/container', { user: 'admin@example.test' })).status).toBe(200);
  });
});
