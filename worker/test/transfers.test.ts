import { afterEach, describe, expect, it, vi } from 'vitest';
import { sweep } from '../src/sweep.ts';
import { rangeOf } from '../src/transfers.ts';
import { ORIGIN, body, captureLogs, setup } from './helpers.ts';

type App = ReturnType<typeof setup>;
const MB = 1024 * 1024;
const GB = 1024 * MB;
const DAY_MS = 86_400_000;
const FREE = 'free@example.test';
const free = { user: FREE };
const ben = { user: 'ben@example.test' };
const admin = { user: 'admin@example.test' };
const nobody = { user: null };
const mark = (n: number) => String(n).padStart(32, '0');

async function freeApp(overrides = {}) { const app = setup(overrides); await app.who(FREE, { plan: false }); return app; }
const begin = (app: App, size: number, init: object = free, more = {}) => app.post('/api/transfers', { name: 'Holiday photos.zip', size, packed: true, ...more }, init);
const put = (app: App, id: string, n: number, bytes: BodyInit & { length?: number; byteLength?: number }, init: object = free, digest = mark(n)) =>
  app.call(`/api/transfers/${id}/parts/${n}`, { method: 'PUT', body: bytes, ...init, headers: { 'content-length': String(bytes.byteLength ?? bytes.length), 'x-part-digest': digest } });
/** A small file, sent completely. */
async function send(app: App, text = 'hello zip', init: object = free, more = {}) {
  const r = await begin(app, text.length, init, more);
  expect(r.status).toBe(201);
  const { id } = await body(r);
  expect((await put(app, id, 1, text, init)).status).toBe(200);
  const done = await app.post(`/api/transfers/${id}/complete`, { parts: 1, size: text.length }, init);
  expect(done.status).toBe(200);
  expect(await body(done)).toMatchObject({ id, status: 'ready', size: text.length });
  return id as string;
}
const link = (app: App, id: string, input: object = { days: 7 }, init: object = free) => body(app.post(`/api/transfers/${id}/link`, input, init));
const open = (app: App, id: string, code = '') => app.post(`/api/open/${id}`, { code }, nobody);

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('sending a file', () => {
  it('goes from the sender to somebody without an account, unchanged', async () => {
    const app = await freeApp();
    const id = await send(app, 'the whole file');
    expect((await open(app, id)).status).toBe(410); // no link was made yet
    const made = await link(app, id);
    expect(made.link).toBe(`${ORIGIN}/d/${id}`);
    expect(made.code).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    expect(made.expires).toBeGreaterThan(Date.now() + 6.9 * DAY_MS);

    expect(await body(app.call(`/api/open/${id}`, nobody))).toEqual({ needsCode: true, expires: made.expires });
    const got = await body(open(app, id, ` ${made.code.slice(0, 4).toLowerCase()}-${made.code.slice(4)} `)); // as people type it
    expect(got).toMatchObject({ name: 'Holiday photos.zip', size: 14 });
    const file = await app.call(got.url, nobody);
    expect(file.headers.get('content-type')).toBe('application/octet-stream');
    expect(file.headers.get('content-disposition')).toMatch(/^attachment; /);
    expect(await file.text()).toBe('the whole file');
    const rest = await app.call(got.url, { ...nobody, headers: { range: 'bytes=4-' } });
    expect([rest.status, rest.headers.get('content-range'), await rest.text()]).toEqual([206, 'bytes 4-13/14', 'whole file']);
    expect((await app.call(got.url, { ...nobody, headers: { range: 'bytes=99-' } })).status).toBe(416);
    const head = await app.call(got.url, { ...nobody, method: 'HEAD' });
    expect([head.status, head.headers.get('content-length')]).toEqual([200, '14']);
  });

  it('takes a file of several parts, and lets an upload be taken up again', async () => {
    const app = await freeApp();
    const size = 8 * MB + 5;
    const { id, partSize } = await body(begin(app, size));
    expect(partSize).toBe(8 * MB);
    expect((await put(app, id, 1, new Uint8Array(8 * MB).fill(7))).status).toBe(200);
    expect(await body(app.call(`/api/transfers/${id}`, free))).toMatchObject({ status: 'open', partSize: 8 * MB, parts: [[1, mark(1)]] });
    expect((await body(app.post(`/api/transfers/${id}/complete`, { parts: 2, size }, free))).code).toBe('incomplete');
    expect((await put(app, id, 2, 'tail!')).status).toBe(200);
    const done = await app.post(`/api/transfers/${id}/complete`, { parts: 2, size }, free);
    expect(await body(done)).toMatchObject({ status: 'ready', size });
    // The answer got lost and the browser asks again.
    expect((await app.post(`/api/transfers/${id}/complete`, { parts: 2, size }, free)).status).toBe(200);
    const stored = await app.env.FILES.head(`sent/${id}`);
    expect(stored?.size).toBe(size);
  });

  it('counts what was stored, not what was announced, and refuses parts of a wrong size', async () => {
    const app = await freeApp();
    const { id } = await body(begin(app, 20 * MB));
    expect((await put(app, id, 1, 'x', free, 'nonsense')).status).toBe(400);
    for (const n of [0, 5, 9999]) expect((await put(app, id, n, 'x')).status, String(n)).toBe(400); // 3 parts, and one more at most
    await put(app, id, 1, 'short');
    await put(app, id, 2, 'tail');
    expect((await body(app.post(`/api/transfers/${id}/complete`, { parts: 2, size: 9 }, free))).code).toBe('incomplete'); // only the last may be short
    expect((await body(app.post(`/api/transfers/${id}/complete`, { parts: 1, size: 4 }, free))).code).toBe('incomplete'); // not the size that arrived
    expect((await app.post(`/api/transfers/${id}/complete`, { parts: 1, size: 5 }, free)).status).toBe(200);
    expect(await body(app.call('/api/transfers', free))).toMatchObject({ used: 5, limit: 50 * MB, files: [{ id, size: 5, was: 20 * MB }] });
    // A ready-made file is exactly as large as announced.
    const exact = await body(begin(app, 10, free, { packed: false }));
    expect((await put(app, exact.id, 1, 'nine byte')).status).toBe(400);
    expect((await put(app, exact.id, 2, 'x')).status).toBe(400);
    expect((await put(app, exact.id, 1, 'ten bytes!')).status).toBe(200);
  });

  it('has the limit of each plan, also when many start at once', async () => {
    const app = await freeApp();
    await app.who('max@example.test'); await app.who('premium@example.test');
    for (const tier of ['max', 'premium']) await app.env.DB.prepare('UPDATE subscriptions SET tier = ?1 WHERE user_id = (SELECT id FROM user WHERE email = ?2)').bind(tier, `${tier}@example.test`).run();
    for (const [email, limit] of [[FREE, 50 * MB], [ben.user, 10 * GB], ['max@example.test', 50 * GB], ['premium@example.test', 100 * GB]] as const) {
      const over = await begin(app, limit + 1, { user: email });
      expect([over.status, (await body(over)).code], email).toEqual(email.startsWith('premium') ? [413, 'too_large'] : [402, 'plan_size']);
      expect((await begin(app, limit, { user: email })).status, email).toBe(201);
      expect((await body(begin(app, MB, { user: email }))).code, email).toBe('share_full');
    }
    const cara = { user: 'cara@example.test' };
    const all = await Promise.all(Array.from({ length: 6 }, () => begin(app, 4 * GB, cara)));
    expect(all.filter((r) => r.status === 201)).toHaveLength(2);
    for (const size of [0, -1, 1.5, 'x', null, 1e300]) expect((await begin(app, size as number)).status, String(size)).toBeGreaterThanOrEqual(400);
  });

  it('gives the room of an upload that was left behind to a new one', async () => {
    const app = await freeApp();
    const { id } = await body(begin(app, 50 * MB));
    expect((await body(begin(app, MB))).code).toBe('share_full');
    await app.env.DB.prepare('UPDATE transfers SET touched_at = ?').bind(Date.now() - 2 * 60 * 60_000).run();
    expect((await begin(app, 50 * MB)).status).toBe(201);
    expect((await app.call(`/api/transfers/${id}`, free)).status).toBe(404);
  });

  it('is private to its owner', async () => {
    const app = await freeApp();
    const id = await send(app);
    for (const init of [ben, nobody]) {
      const no = init.user ? 404 : 401;
      expect((await app.call(`/api/transfers/${id}`, init)).status).toBe(no);
      expect((await app.call(`/api/transfers/${id}/file`, init)).status).toBe(no);
      expect((await app.post(`/api/transfers/${id}/link`, { days: 7 }, init)).status).toBe(no);
      await app.call(`/api/transfers/${id}`, { method: 'DELETE', ...init });
    }
    expect(await (await app.call(`/api/transfers/${id}/file`, free)).text()).toBe('hello zip');
    expect((await app.post(`/api/transfers/${id}/link`, { days: 7 }, { ...free, headers: { origin: 'https://evil.example' } })).status).toBe(403);
  });
});

describe('the link', () => {
  it('ends when it should, and the file goes with it', async () => {
    const app = await freeApp();
    const id = await send(app);
    for (const days of [0, 2, 31, 365, 'x']) expect((await app.post(`/api/transfers/${id}/link`, { days }, free)).status, String(days)).toBe(400);
    const { expires } = await link(app, id, { days: 1, code: false });
    const { url } = await body(open(app, id));
    vi.useFakeTimers({ toFake: ['Date'], now: expires + 1000 });
    expect((await open(app, id)).status).toBe(410);
    expect((await app.call(url, nobody)).status).toBe(410);
    expect((await app.call(`/d/${id}`, nobody)).status).toBe(410);
    await sweep(app.env);
    expect(await app.env.FILES.head(`sent/${id}`)).toBeNull();
    expect((await app.env.DB.prepare('SELECT COUNT(*) AS n FROM transfers').first<{ n: number }>())!.n).toBe(0);
  });

  it('cannot be renewed past what storage keeps', async () => {
    const app = await freeApp();
    const id = await send(app);
    const start = Date.now();
    vi.useFakeTimers({ toFake: ['Date'], now: start });
    await link(app, id, { days: 30 });
    vi.setSystemTime(start + 29 * DAY_MS);
    await app.env.DB.prepare('UPDATE session SET expiresAt = ?').bind(new Date(start + 90 * DAY_MS).toISOString()).run();
    await app.env.DB.prepare('UPDATE session SET updatedAt = ?').bind(new Date(start + 29 * DAY_MS).toISOString()).run();
    const again = await link(app, id, { days: 30 });
    expect(again.expires).toBeLessThanOrEqual(start + 40 * DAY_MS + 60_000);
    expect(again.expires).toBeGreaterThan(start + 39 * DAY_MS);
  });

  it('with a new code, closes the door the old code opened', async () => {
    const app = await freeApp();
    const id = await send(app);
    const first = await link(app, id);
    const { url } = await body(open(app, id, first.code));
    const second = await link(app, id);
    expect(second.code).not.toBe(first.code);
    expect((await open(app, id, first.code)).status).toBe(403);
    expect((await app.call(url, nobody)).status).toBe(403);
    expect((await open(app, id, second.code)).status).toBe(200);
  });

  it('allows ten tries at the code, however fast they come', async () => {
    const app = await freeApp();
    const id = await send(app);
    const { code } = await link(app, id);
    const tries = await Promise.all(Array.from({ length: 40 }, (_, n) => open(app, id, `WRNG${String(n).padStart(4, '2')}`)));
    expect(tries.filter((r) => r.status === 403)).toHaveLength(10);
    expect(tries.filter((r) => r.status === 429)).toHaveLength(30);
    expect((await open(app, id, code)).status).toBe(429); // also the right one, for a while
    await app.env.DB.prepare('UPDATE transfers SET locked_at = ?').bind(Date.now() - 16 * 60_000).run();
    expect((await open(app, id, code)).status).toBe(200);
  });

  it('needs its own signed address to download', async () => {
    const app = await freeApp();
    const [a, b] = [await send(app, 'file a'), await send(app, 'file b')];
    await link(app, a, { days: 1, code: false }); await link(app, b, { days: 1 });
    const { url } = await body(open(app, a));
    for (const bad of [url.replace(a, b), url.replace(/until=\d+/, 'until=9999999999999'), url.replace(/key=.*/, 'key='), url.replace(/key=.*/, `key=${'0'.repeat(64)}`), `/api/open/${a}/file`]) {
      expect((await app.call(bad, nobody)).status, bad.replace(a, 'A').replace(b, 'B')).toBe(403);
    }
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + DAY_MS - 60_000 });
    expect((await app.call(url, nobody)).status).toBe(200);
  });

  it('stops while its owner is suspended, and goes with the account', async () => {
    const app = await freeApp();
    const id = await send(app);
    await link(app, id, { days: 7, code: false });
    await app.env.DB.prepare('UPDATE user SET suspended = 1 WHERE email = ?').bind(FREE).run();
    expect((await open(app, id)).status).toBe(410);
    await app.env.DB.prepare('UPDATE user SET suspended = 0 WHERE email = ?').bind(FREE).run();
    expect((await open(app, id)).status).toBe(200);
    expect((await app.call(`/api/transfers/${id}`, { method: 'DELETE', ...free })).status).toBe(200);
    expect((await open(app, id)).status).toBe(410);
    expect(await app.env.FILES.head(`sent/${id}`)).toBeNull();
  });

  it('shows a preview without giving away the name when there is a code', async () => {
    const app = await freeApp();
    const id = await send(app, 'x', free, { name: '<b>"Secret"</b> plan.zip' });
    await link(app, id);
    const hidden = await app.call(`/d/${id}`, nobody);
    const text = await hidden.text();
    expect(hidden.status).toBe(200);
    expect(text).toContain('<meta property="og:title" content="A file for you">');
    expect(text).toContain(`${ORIGIN}/share-preview.png`);
    expect(text).not.toContain('Secret');
    expect(hidden.headers.get('referrer-policy')).toBe('no-referrer');
    expect(hidden.headers.get('cache-control')).toContain('no-store');
    await link(app, id, { days: 7, code: false });
    const shown = await (await app.call(`/d/${id}`, nobody)).text();
    expect(shown).toContain('Secret');
    expect(shown).not.toContain('<b>"Secret"');
    for (const gone of ['/d/', '/d/abc', `/d/${'A'.repeat(22)}`, `/d/${id}x`]) expect((await app.call(gone, nobody)).status, gone).toBe(410);
  });
});

describe('reports', () => {
  it('reach the owner of the site, who can stop the link', async () => {
    const app = await freeApp();
    const id = await send(app);
    await link(app, id, { days: 7, code: false });
    expect((await app.post(`/api/open/${id}/report`, { reason: ' ' }, nobody)).status).toBe(400);
    for (const reason of ['This is my photo', 'Spam']) expect((await app.post(`/api/open/${id}/report`, { reason }, nobody)).status).toBe(200);
    await app.settle();
    expect(app.mails.filter((m) => m.subject === 'A shared file was reported')).toHaveLength(1); // not one for every report
    expect(app.mails[0].to).toBe('admin@example.test');
    expect(JSON.stringify(app.mails)).not.toContain(id);

    expect((await app.call('/api/admin/reports', free)).status).not.toBe(200);
    const { rows } = await body(app.call('/api/admin/reports', admin));
    expect(rows).toMatchObject([{ id, email: FREE, reports: 2, stopped: false }]);
    expect(rows[0].reasons.sort()).toEqual(['Spam', 'This is my photo']);
    expect((await app.post('/api/admin/reports', { id, action: 'stop' }, free)).status).not.toBe(200);
    expect((await app.post('/api/admin/reports', { id, action: 'stop' }, admin)).status).toBe(200);
    expect((await open(app, id)).status).toBe(410);
    expect((await body(app.post(`/api/transfers/${id}/link`, { days: 7 }, free))).code).toBe('stopped'); // its sender cannot start it again
    expect((await app.call(`/api/transfers/${id}/file`, free)).status).toBe(409);
  });
});

describe('the room for shared files on the account page', () => {
  it('is that of the plan, holds what is shared now, and is apart from other files', async () => {
    const app = await freeApp();
    const room = async (init: object = free) => body(app.call('/api/account', init));
    expect((await room()).shared).toEqual({ used: 0, files: 0, limit: 50 * MB });
    expect((await room(ben)).shared.limit).toBe(10 * GB);
    const { id } = await body(begin(app, 3 * MB));
    const now = await room();
    expect(now.shared).toEqual({ used: 3 * MB, files: 0, limit: 50 * MB }); // still on its way, but the room is taken
    expect(now.storage.used).toBe(0);
    await app.call(`/api/transfers/${id}`, { method: 'DELETE', ...free });
    expect((await room()).shared.used).toBe(0);
  });

  it('is not mentioned where sharing is switched off', async () => {
    const app = await freeApp({ FILE_SHARING: '' });
    expect((await body(app.call('/api/account', free))).shared).toBeUndefined();
  });
});

describe('the switch', () => {
  it('is off unless it is exactly "on", and Premium with it', async () => {
    for (const value of ['', 'off', 'true', 'ON ']) {
      const app = await freeApp({ FILE_SHARING: value, PAYMENTS: 'on', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', APP_PAYMENTS: 'ios,android' });
      for (const path of ['checkout', 'app', 'upgrade']) expect((await body(app.post(`/api/billing/${path}`, { plan: 'premium' }, free))).message, path).toBe('That plan is not on sale yet.');
      const config = await body(app.call('/api/config', free));
      expect(config.sharing, value).toBeUndefined();
      expect(Object.keys(config.plan.tiers), value).toEqual(['free', 'monthly', 'max']);
      expect((await begin(app, 10)).status, value).toBe(503);
      expect((await app.call(`/api/open/${'A'.repeat(22)}`, nobody)).status, value).toBe(503);
      expect((await app.call(`/d/${'A'.repeat(22)}`, nobody)).status, value).toBe(410);
      expect((await body(app.post('/api/billing/checkout', { plan: 'premium' }, free))).code, value).toBe('payments_unavailable');
    }
    const on = await freeApp();
    const config = await body(on.call('/api/config', free));
    expect(config.sharing).toBe(true);
    expect(config.plan.tiers.premium).toMatchObject({ cents: 2500, shareBytes: 100 * GB });
  });
});

describe('what stays private', () => {
  it('never writes a link, a name or a code to the log', async () => {
    const lines = captureLogs();
    const app = await freeApp();
    const id = await send(app, 'x', free, { name: 'Divorce papers.zip' });
    const { code } = await link(app, id);
    await open(app, id, 'WRONG'); await open(app, id, code);
    await app.post(`/api/open/${id}/report`, { reason: 'It is mine' }, nobody);
    const broken = { ...app.env, DB: { prepare: () => { throw new Error('down'); } } } as unknown as Env;
    Object.assign(app.env, broken);
    await app.call(`/api/open/${id}`, nobody); await app.call(`/d/${id}`, nobody);
    const all = lines.join('\n');
    expect(all).toContain('/api/open/…');
    for (const secret of [id, code, 'Divorce', 'It is mine']) expect(all).not.toContain(secret);
  });

  it('keeps the code unreadable in the database', async () => {
    const app = await freeApp();
    const id = await send(app);
    const { code } = await link(app, id);
    const row = await app.env.DB.prepare('SELECT code FROM transfers WHERE id = ?').bind(id).first<{ code: string }>();
    expect(row!.code).not.toBe('');
    expect(row!.code).not.toContain(code);
  });
});

it('understands the ranges browsers ask for', () => {
  expect(rangeOf(null, 10)).toBe('whole');
  expect(rangeOf('bytes=0-', 10)).toEqual({ offset: 0, length: 10 });
  expect(rangeOf('bytes=2-4', 10)).toEqual({ offset: 2, length: 3 });
  expect(rangeOf('bytes=2-400', 10)).toEqual({ offset: 2, length: 8 });
  expect(rangeOf('bytes=-3', 10)).toEqual({ offset: 7, length: 3 });
  expect(rangeOf('bytes=10-', 10)).toBe('none');
  expect(rangeOf('bytes=0-1,4-5', 10)).toBe('whole');
});
