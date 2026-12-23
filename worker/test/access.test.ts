import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { describe, expect, it } from 'vitest';
import { verifyAccessToken } from '../src/auth.ts';
import { allowedDestination } from '../src/egress.ts';
import { body, setup } from './helpers.ts';

const PROTECTED: Array<[string, string]> = [
  ['POST', '/api/uploads'], ['GET', '/api/jobs'],
  ['POST', '/api/media/info'], ['GET', '/api/media/stream?url=https://example.com/a.mp4'], ['POST', '/api/media/download'],
  ['POST', '/api/media/transcribe'], ['GET', '/api/convert/capabilities'], ['POST', '/api/convert-to-image'], ['GET', '/api/health/container'],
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

  it('refuses other hostnames, forged cookies and forged headers', async () => {
    const { call } = setup();
    // The local cookie means nothing away from localhost.
    const other = { origin: 'https://mysmsapp-other.example.workers.dev' };
    expect((await call('/api/jobs', other)).status).toBe(503);
    const configured = setup({ ENVIRONMENT: 'staging', ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com', ACCESS_AUD: 'aud' });
    for (const origin of ['http://localhost', 'https://app.example.com']) {
      expect((await configured.call('/api/jobs', { origin })).status).toBe(401);
      expect((await configured.call('/api/jobs', { origin, headers: { 'cf-access-jwt-assertion': 'a.b.c', 'cf-access-authenticated-user-email': 'admin@example.test' } })).status).toBe(401);
    }
  });

  it('stays closed when Access is not configured', async () => {
    const { call } = setup({ ENVIRONMENT: 'production' });
    for (const [method, path] of PROTECTED) expect((await call(path, { method, origin: 'https://app.example.com' })).status, path).toBe(503);
    const config = await body(call('/api/config', { origin: 'https://app.example.com' }));
    expect(config).toMatchObject({ signIn: false, user: null });
  });

  it('refuses requests sent by other sites', async () => {
    const { post, call } = setup();
    expect((await post('/api/uploads', {}, { headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect((await post('/api/uploads', {}, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect((await call('/api/media/stream?url=https://example.com/a.mp4', { headers: { 'sec-fetch-site': 'same-site' } })).status).toBe(403);
  });

  it('accepts only correctly signed Access tokens for this application', async () => {
    const { env } = setup({ ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com', ACCESS_AUD: 'aud' });
    const good = await generateKeyPair('RS256');
    const bad = await generateKeyPair('RS256');
    const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(good.publicKey)), kid: 'k', alg: 'RS256' }] });
    const token = (o: { key?: CryptoKey; aud?: string; iss?: string; exp?: string; sub?: string; email?: string } = {}) => {
      const t = new SignJWT({ email: o.email ?? 'admin@example.test' }).setProtectedHeader({ alg: 'RS256', kid: 'k' }).setIssuer(o.iss ?? 'https://team.cloudflareaccess.com').setAudience(o.aud ?? 'aud').setIssuedAt().setExpirationTime(o.exp ?? '5m');
      if (o.sub !== '') t.setSubject(o.sub ?? 'user-1');
      return t.sign(o.key ?? good.privateKey);
    };
    expect(await verifyAccessToken(await token(), env, keys)).toEqual({ id: 'user-1', email: 'admin@example.test', admin: true });
    expect(await verifyAccessToken(await token({ email: 'ana@example.test' }), env, keys)).toMatchObject({ admin: false });
    for (const o of [{ key: bad.privateKey }, { aud: 'other' }, { iss: 'https://evil.cloudflareaccess.com' }, { exp: '-1m' }, { sub: '' }, { email: '' }]) expect(await verifyAccessToken(await token(o), env, keys)).toBeNull();
  });

  it('only redirects back to pages on this site after sign-in', async () => {
    const { call } = setup();
    const to = async (value: string) => (await call(`/api/auth/login?return=${encodeURIComponent(value)}`, { user: null, redirect: 'manual' })).headers.get('location');
    expect(await to('/video-downloader')).toBe('/video-downloader');
    for (const value of ['//evil.example', 'https://evil.example', '/\\evil.example', '/api/auth/logout', 'javascript:alert(1)']) expect(await to(value)).toBe('/');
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
