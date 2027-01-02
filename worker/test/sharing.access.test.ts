import { afterEach, describe, expect, it, vi } from 'vitest';
import { openAddresses } from '../../scripts/private-buckets.mjs';
import { rangeOf } from '../src/sharing/access.ts';
import { sweep } from '../src/sweep.ts';
import { body } from './helpers.ts';
import { DAY, Guest, codeIn, cookieOf, invitation, keys, nobody, premium, row, sam, share, sharing, show, type App } from './sharing.ts';

const MIN = 60_000;
const later = (ms: number) => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms });
const wrong = (code: string) => code.replace(/\d/g, (d) => String((Number(d) + 1) % 10));
const two = { people: ['rita@example.test', 'tom@example.test'] };
const n = async (app: App, sql: string, ...v: unknown[]) => (await row<{ n: number }>(app, sql, ...v))!.n;

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('storage', () => {
  it('may not be published with any address of its own, or when Cloudflare does not say', () => {
    const closed = (args: string[]) => (args[3] === 'managed' ? { enabled: false, domain: 'pub-1.r2.dev' } : { domains: [] });
    const answer = (managed: unknown, custom: unknown) => openAddresses(['one'], (args) => (args[3] === 'managed' ? managed : custom));
    expect(openAddresses(['one', 'two'], closed)).toEqual([]);
    expect(answer({ enabled: true }, { domains: [] })).toEqual(['one: its r2.dev address is on']);
    expect(answer({ enabled: false }, { domains: [{ domain: 'files.example.test', enabled: false }] })).toEqual(['one: it has a domain of its own']);
    for (const odd of [null, {}, { enabled: 'false' }, 'no']) expect(answer(odd, { domains: [] })).toHaveLength(1);
    for (const odd of [null, {}, { domains: 'none' }]) expect(answer({ enabled: false }, odd)).toHaveLength(1);
    expect(openAddresses(['one'], () => { throw new Error('no access'); })).toHaveLength(2);
  });
});

describe('the invitation', () => {
  it('has a link of its own for each person, with nothing in it that says what it is about', async () => {
    const app = await sharing();
    const t = await share(app, { 'Payslip March.pdf': 'x' }, two);
    const [a, b] = [invitation(app), invitation(app, 'tom@example.test')];
    expect(a).toMatch(/^[\w-]{43}$/);
    expect(a).not.toBe(b);
    for (const mail of app.mails) {
      const all = `${mail.subject} ${mail.text} ${mail.html}`;
      for (const word of ['Payslip', t.id, t.files[0].id]) expect(all).not.toContain(word);
      expect(all).not.toContain(mail.to === 'rita@example.test' ? 'tom@' : 'rita@');
    }
    const stored = JSON.stringify([(await app.env.DB.prepare('SELECT * FROM share_recipients').all()).results, (await app.env.DB.prepare('SELECT * FROM share_tasks').all()).results, (await app.env.DB.prepare('SELECT * FROM security_events').all()).results]);
    expect(stored).not.toContain(a);
    expect(app.tasks.join()).not.toContain(a);
  });

  it('shows robots and previews the same page for everybody, sends no code and counts nothing', async () => {
    const app = await sharing();
    await share(app);
    const before = app.mails.length;
    for (const path of ['/d', '/d/']) {
      const page = await app.call(path, { ...nobody, headers: { 'user-agent': 'WhatsApp/2' } });
      expect(page.status).toBe(200);
      const html = await page.text();
      expect(html).toContain('Files for you');
      expect(html).toContain('noindex');
      expect(html).not.toMatch(/report\.pdf|sam@|rita@/);
      expect(page.headers.get('referrer-policy')).toBe('no-referrer');
      expect(page.headers.get('cache-control')).toContain('no-store');
      expect(page.headers.get('x-robots-tag')).toContain('noindex');
    }
    const guest = new Guest(app);
    expect((await guest.open()).status).toBe(201);
    expect(await body(guest.call())).toEqual({ state: 'code' }); // no name, no sender, no file before the code
    await app.drain();
    expect(app.mails.length).toBe(before);
    expect(await n(app, 'SELECT COUNT(*) AS n FROM share_downloads')).toBe(0);
  });

  it('answers every link that does not work with the same words', async () => {
    const app = await sharing();
    const t = await share(app);
    const token = invitation(app);
    const answers = [await app.post('/api/open', { token: 'x'.repeat(43) }, nobody), await app.post('/api/open', { token: 'short' }, nobody), await app.post('/api/open', {}, nobody)];
    await app.post(`/api/transfers/${t.id}/stop`, {}, sam);
    answers.push(await app.post('/api/open', { token }, nobody));
    const texts = await Promise.all(answers.map(async (r) => `${r.status} ${await r.text()}`));
    expect(new Set(texts).size).toBe(1);
    expect(texts[0]).toMatch(/^410 /);
    expect((await app.call('/d/AAAAAAAAAAAAAAAAAAAAAA', nobody)).status).toBe(410); // a link of the first version
    expect((await app.call('/api/open/AAAAAAAAAAAAAAAAAAAAAA', nobody)).status).toBe(404);
  });

  it('can be sent again, which ends the link from before and everybody who had it open', async () => {
    const app = await sharing();
    const t = await share(app);
    const old = invitation(app);
    const rita = await new Guest(app).enter();
    const person = (await show(app, t.id)).people[0].id;
    expect((await app.post(`/api/transfers/${t.id}/people/${person}/again`, {}, sam)).status).toBe(429);
    later(2 * MIN);
    expect((await app.post(`/api/transfers/${t.id}/people/${person}/again`, {}, sam)).status).toBe(200);
    await app.drain();
    expect(invitation(app)).not.toBe(old);
    expect((await new Guest(app).open(old)).status).toBe(410);
    expect((await rita.get(t.files[0].id)).status).toBe(410);
    expect(await (await new Guest(app).enter()).take(t.files[0].id)).toBe('the whole file');
  });

  it('is not sent to somebody who said no to this sender, or to everybody', async () => {
    const app = await sharing();
    await share(app);
    const rita = new Guest(app);
    await rita.open();
    expect((await rita.post('/refuse', { who: 'sender' })).status).toBe(200);
    const t = await share(app);
    const sent = () => app.mails.filter((m) => m.to === 'rita@example.test').length;
    expect(sent()).toBe(1);
    expect((await show(app, t.id)).people[0].state).toBe('undelivered');
    await premium(app, 'ben@example.test');
    await share(app, undefined, {}, { user: 'ben@example.test' });
    expect(sent()).toBe(2); // another sender still may
    await rita.post('/refuse', { who: 'everybody' });
    await share(app, undefined, {}, { user: 'ben@example.test' });
    expect(sent()).toBe(2);
    await rita.post('/refuse', { who: 'nobody' });
    await share(app);
    expect(sent()).toBe(3);
  });

  it('stops at ten a day for one address', async () => {
    const app = await sharing();
    const made = []; for (let i = 0; i < 11; i += 1) made.push(await share(app, { 'a.txt': String(i) }));
    const states = await Promise.all(made.map(async (t) => (await show(app, t.id)).people[0].state as string));
    expect(states).toEqual([...Array<string>(10).fill('invited'), 'undelivered']);
    expect(app.mails.filter((m) => m.to === 'rita@example.test')).toHaveLength(10);
  });

  it('stops at the limit of the whole site, which is counted apart from the emails people sign in with', async () => {
    const small = await sharing({ SHARE_MAIL_DAILY: '1' });
    const t = await share(small, { 'a.txt': 'x' }, two);
    expect((await show(small, t.id)).people.map((p: { state: string }) => p.state).sort()).toEqual(['invited', 'undelivered']);
    expect(small.mails.filter((m) => /shared with you/.test(m.subject))).toHaveLength(1);
    const kinds = (await small.env.DB.prepare(`SELECT kind FROM usage_daily WHERE user_id = 'everyone'`).all<{ kind: string }>()).results.map((x) => x.kind);
    expect(kinds).toEqual(['share-mail']);
  });
  it('is tried again when the mail cannot be sent, with another link, and says so in the end', async () => {
    const app = await sharing();
    const send = app.env.EMAIL!.send;
    let broken = true;
    (app.env.EMAIL as unknown as { send: unknown }).send = async (m: never) => { if (broken) throw new Error('down'); return send.call(app.env.EMAIL, m); };
    const t = await share(app);
    expect((await show(app, t.id)).status).toBe('ready');
    broken = false;
    later(MIN); await sweep(app.env, Date.now()); await app.drain();
    expect((await new Guest(app).open()).status).toBe(201);
    broken = true;
    const second = await share(app);
    for (let i = 0; i < 7; i += 1) { later(61 * MIN); await sweep(app.env, Date.now()); await app.drain(); }
    expect((await show(app, second.id)).people[0].state).toBe('undelivered');
  });
});

describe('the code', () => {
  it('only goes to the address that was invited, never in the subject, and is stored nowhere', async () => {
    const app = await sharing();
    await share(app);
    const rita = new Guest(app);
    await rita.open();
    expect((await rita.post('/code', { email: 'eve@example.test', to: 'eve@example.test' })).status).toBe(200);
    await app.drain();
    const mail = app.mails.at(-1)!;
    expect(mail.to).toBe('rita@example.test');
    expect(mail.subject).not.toMatch(/\d/);
    expect(mail.text).not.toContain('/d#');
    const code = codeIn(app);
    const stored = JSON.stringify((await app.env.DB.prepare('SELECT * FROM share_codes').all()).results) + JSON.stringify((await app.env.DB.prepare('SELECT * FROM security_events').all()).results);
    expect(stored).not.toContain(code.replace(' ', ''));
    expect(stored).not.toContain(code);
  });

  it('works once, for ten minutes, and only in the browser that asked', async () => {
    const app = await sharing();
    const t = await share(app);
    const [rita, other] = [new Guest(app), new Guest(app)];
    await rita.open(); await other.open();
    await rita.ask();
    const code = codeIn(app);
    expect((await other.verify(code)).status).toBe(403); // the link alone, or the code alone, is not enough
    const all = await Promise.all([rita.post('/verify', { code }), rita.post('/verify', { code }), rita.post('/verify', { code })]);
    expect(all.filter((r) => r.ok)).toHaveLength(1);
    rita.cookie = cookieOf(all.find((r) => r.ok)!);
    expect((await rita.verify(code)).status).toBe(403);
    expect(await rita.take(t.files[0].id)).toBe('the whole file');
    later(2 * MIN);
    await rita.ask();
    later(10 * MIN + 1000);
    expect((await rita.verify()).status).toBe(403);
  });

  it('is void after five wrong tries, also when they come at once, and a new code does not reset the day', async () => {
    const app = await sharing();
    await share(app);
    const rita = new Guest(app);
    await rita.open(); await rita.ask();
    const code = codeIn(app);
    await Promise.all(Array.from({ length: 12 }, () => rita.post('/verify', { code: wrong(code) })));
    expect(await n(app, 'SELECT tries AS n FROM share_codes ORDER BY created_at DESC')).toBe(5);
    expect((await rita.verify(code)).status).toBe(403); // right, but too late
    let last = 0;
    for (let i = 0; i < 20 && last !== 429; i += 1) last = (await rita.post('/verify', { code: wrong(code) })).status;
    expect(last).toBe(429);
    later(2 * MIN);
    const second = new Guest(app);
    await second.open(); // another browser is the same person
    expect((await body(second.post('/code'))).code).toBe('locked');
  });

  it('can be asked for once a minute and five times an hour, over all browsers', async () => {
    const app = await sharing();
    await share(app);
    const [a, b] = [new Guest(app), new Guest(app)];
    await a.open(); await b.open();
    const both = await Promise.all([a.post('/code'), b.post('/code'), a.post('/code')]);
    expect(both.filter((r) => r.ok)).toHaveLength(1);
    await app.drain();
    for (let i = 0; i < 4; i += 1) { later(61_000); expect((await b.ask()).status).toBe(200); }
    later(61_000);
    expect((await a.ask()).status).toBe(429);
    expect(app.mails.filter((m) => m.subject === 'Your code to open the files')).toHaveLength(5);
  });

  it('replaces the one from before', async () => {
    const app = await sharing();
    await share(app);
    const rita = new Guest(app);
    await rita.open(); await rita.ask();
    const first = codeIn(app);
    later(61_000);
    await rita.ask();
    expect((await rita.verify(first)).status).toBe(403);
    expect((await rita.verify()).status).toBe(200);
  });

  it('gives way to a new cookie, and the one from before the code is worth nothing', async () => {
    const app = await sharing();
    const t = await share(app);
    const rita = new Guest(app);
    const first = await rita.open();
    expect(first.headers.getSetCookie()[0]).toMatch(new RegExp(`Path=/api/open/${rita.id}; HttpOnly; SameSite=Strict`));
    const old = rita.cookie;
    await rita.ask(); await rita.verify();
    expect(rita.cookie).not.toBe(old);
    rita.cookie = old;
    expect((await rita.get(t.files[0].id)).status).toBe(410);
  });

  it('marks the cookie for secure connections only, away from this machine', async () => {
    const app = await sharing();
    await share(app);
    const live = { ...app.env, ENVIRONMENT: 'production', AUTH_SECRET: '' } as Env;
    expect(live.ENVIRONMENT).toBe('production');
    const { openInvitation } = await import('../src/sharing/access.ts');
    const { keyed } = await import('../src/sharing/keys.ts');
    live.AUTH_SECRET = 'a secret for this test only, long enough';
    const token = 'b'.repeat(43);
    await app.env.DB.prepare('UPDATE share_recipients SET token_hash = ?1').bind(await keyed(live, 'invitation', token)).run();
    const r = await openInvitation(new Request('https://app.example.test/api/open', { method: 'POST', body: JSON.stringify({ token }), headers: { 'content-type': 'application/json', origin: 'https://app.example.test' } }), live);
    expect(r.headers.getSetCookie()[0]).toMatch(/^__Secure-mysms\.share=.*; Secure$/);
  });
});

describe('a download', () => {
  it('needs the code again after a quarter of an hour, but carries on with what was started', async () => {
    const app = await sharing();
    const t = await share(app, { 'a.pdf': '0123456789', 'b.pdf': 'second' });
    const rita = await new Guest(app).enter();
    expect(await rita.take(t.files[0].id, 'bytes=0-4')).toBe('01234');
    later(16 * MIN);
    expect((await body(rita.get(t.files[1].id))).code).toBe('code_needed');
    expect(await body(rita.call())).toEqual({ state: 'code' });
    expect(await rita.take(t.files[0].id, 'bytes=5-9')).toBe('56789');
    expect((await show(app, t.id)).people[0]).toMatchObject({ started: 1, done: 1 });
    await rita.ask(); await rita.verify();
    expect(await rita.take(t.files[1].id)).toBe('second');
  });

  it('counts each download once, whatever number of pieces, and keeps to the limit when many start at once', async () => {
    const app = await sharing();
    const t = await share(app, { 'a.pdf': '0123456789' }, { limit: 3 });
    const [rita, again] = [await new Guest(app).enter(), new Guest(app)];
    const pieces = await Promise.all(['bytes=0-2', 'bytes=3-5', 'bytes=6-9'].map((range) => rita.take(t.files[0].id, range)));
    expect(pieces.join('')).toBe('0123456789');
    expect(await n(app, 'SELECT COUNT(*) AS n FROM share_downloads')).toBe(1);
    for (let i = 0; i < 2; i += 1) expect(await rita.take(t.files[0].id)).toBe('0123456789');
    const more = await Promise.all(Array.from({ length: 6 }, () => rita.get(t.files[0].id)));
    expect(more.map((r) => r.status)).toEqual(Array(6).fill(403));
    later(2 * MIN);
    await again.open(); await again.ask(); await again.verify(); // another browser does not start from zero
    expect((await again.get(t.files[0].id)).status).toBe(403);
    expect((await body(again.call())).files[0].left).toBe(0);
  });

  it('cannot be read for ever by asking for pieces again and again', async () => {
    const app = await sharing();
    const t = await share(app, { 'a.pdf': '0123456789' }, { limit: 1 });
    const rita = await new Guest(app).enter();
    const all = [];
    for (let i = 0; i < 6; i += 1) { const r = await rita.get(t.files[0].id, 'bytes=0-8'); all.push(r.status); await r.arrayBuffer(); await app.settle(); }
    expect(all).toEqual([206, 206, 206, 403, 403, 403]);
  });

  it('is not complete when it broke off, and is once the rest was fetched', async () => {
    const app = await sharing();
    const t = await share(app, { 'a.mp4': 'x'.repeat(3_000_000) });
    const rita = await new Guest(app).enter();
    const r = await rita.get(t.files[0].id);
    const reader = r.body!.getReader();
    let got = (await reader.read()).value!.byteLength;
    await reader.cancel();
    await app.settle();
    expect((await show(app, t.id)).people[0]).toMatchObject({ started: 1, done: 0 });
    got = Math.min(got, 1000);
    expect((await rita.take(t.files[0].id, `bytes=${got}-`)).length).toBe(3_000_000 - got);
    expect((await show(app, t.id)).people[0]).toMatchObject({ started: 1, done: 1 });
  });

  it('comes as a file to save, never as a page, and is kept by no cache', async () => {
    const app = await sharing();
    const t = await share(app);
    const rita = await new Guest(app).enter();
    for (const method of ['HEAD', 'GET']) {
      const r = await rita.call(`/files/${t.files[0].id}`, { method });
      expect(r.status).toBe(200);
      expect(r.headers.get('content-disposition')).toMatch(/^attachment/);
      expect(r.headers.get('content-type')).toBe('application/octet-stream');
      expect(r.headers.get('cache-control')).toContain('no-store');
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(r.headers.get('content-security-policy')).toContain('sandbox');
      expect(r.headers.get('location')).toBeNull();
      await r.arrayBuffer();
    }
    expect(await n(app, 'SELECT COUNT(*) AS n FROM share_downloads')).toBe(1); // looking first is not a download
    await app.settle();
  });

  it('reads ranges the way browsers ask for them', () => {
    expect(rangeOf('bytes=0-3', 10)).toEqual({ offset: 0, length: 4 });
    expect(rangeOf('bytes=4-', 10)).toEqual({ offset: 4, length: 6 });
    expect(rangeOf('bytes=-3', 10)).toEqual({ offset: 7, length: 3 });
    expect(rangeOf('bytes=5-99', 10)).toEqual({ offset: 5, length: 5 });
    expect(rangeOf('bytes=10-', 10)).toBe('none');
    for (const odd of [null, '', 'bytes=-', 'bytes=0-1,3-4', 'items=0-1']) expect(rangeOf(odd, 10)).toBe('whole');
  });
});

describe('nobody else gets in', () => {
  it('keeps people, transfers and files apart', async () => {
    const app = await sharing();
    const a = await share(app, { 'a.pdf': 'for both' }, two);
    const b = await share(app, { 'b.pdf': 'for tom' }, { people: ['tom@example.test'] });
    const rita = await new Guest(app).enter();
    expect((await rita.get(b.files[0].id)).status).toBe(410); // another transfer's file
    const tom = new Guest(app, 'tom@example.test');
    await tom.open(invitation(app, 'tom@example.test'));
    tom.cookie = rita.cookie;
    expect((await tom.get(b.files[0].id)).status).toBe(410); // somebody else's cookie
    const seen = JSON.stringify(await body(rita.call()));
    expect(seen).not.toContain('tom@');
    expect(seen).not.toContain(b.id);
    // Signed in is not invited, and the administrator is nobody special here either.
    for (const user of ['eve@example.test', 'admin@example.test']) {
      expect((await app.call(`/api/transfers/${a.id}`, { user })).status).toBe(404);
      expect((await app.call(`/api/open/${rita.id}/files/${a.files[0].id}`, { user })).status).toBe(410);
      for (const [path, method] of [['', 'DELETE'], ['/stop', 'POST'], ['/check', 'POST'], ['/complete', 'POST'], ['/people', 'POST'], ['/activity', 'GET'], ['/appeal', 'POST']]) {
        const r = method === 'POST' ? await app.post(`/api/transfers/${a.id}${path}`, { email: 'eve@example.test', text: 'x' }, { user }) : await app.call(`/api/transfers/${a.id}${path}`, { method, user });
        expect([path, r.status]).toEqual([path, 404]);
      }
    }
    expect((await app.call(`/api/transfers/${a.id}`, nobody)).status).toBe(401);
  });

  it('refuses requests from other sites', async () => {
    const app = await sharing();
    const t = await share(app);
    const rita = await new Guest(app).enter();
    for (const headers of [{ origin: 'https://evil.test' }, { 'sec-fetch-site': 'cross-site' }] as Array<Record<string, string>>) {
      expect((await rita.call('/code', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', ...headers } })).status).toBe(403);
      expect((await app.call('/api/open', { ...nobody, method: 'POST', body: JSON.stringify({ token: invitation(app) }), headers: { 'content-type': 'application/json', ...headers } })).status).toBe(403);
    }
    expect((await rita.call(`/files/${t.files[0].id}`, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
  });

  it('cannot be opened under any address of storage, or while the files are on hold', async () => {
    const app = await sharing();
    const t = await share(app);
    const rita = await new Guest(app).enter();
    const [key] = await keys(app.env.APPROVED, t.id);
    for (const path of [`/${key}`, `/api/files/${key}`, `/api/open/${rita.id}/files/${encodeURIComponent(key)}`, `/api/account/files/${t.files[0].id}`, `/api/uploads/${t.files[0].id}`]) expect((await app.call(path, { user: 'eve@example.test' })).status).toBe(404);
    await app.env.DB.prepare(`UPDATE share_transfers SET held_by = 'x' WHERE id = ?`).bind(t.id).run();
    expect((await rita.get(t.files[0].id)).status).toBe(410);
    expect((await new Guest(app).open()).status).toBe(410);
  });
});

describe('ending it', () => {
  it('removes one person at once, and leaves the others alone', async () => {
    const app = await sharing();
    const t = await share(app, undefined, two);
    const [rita, tom] = [await new Guest(app).enter(), await new Guest(app, 'tom@example.test').enter()];
    const person = (await show(app, t.id)).people.find((p: { email: string }) => p.email.startsWith('rita')).id;
    expect((await app.call(`/api/transfers/${t.id}/people/${person}`, { method: 'DELETE', ...sam })).status).toBe(200);
    expect((await rita.get(t.files[0].id)).status).toBe(410);
    expect((await new Guest(app).open()).status).toBe(410);
    expect(await tom.take(t.files[0].id)).toBe('the whole file');
    // Invited once more: a new link, and the old one stays dead.
    const old = invitation(app);
    expect((await app.post(`/api/transfers/${t.id}/people`, { email: 'rita@example.test' }, sam)).status).toBe(200);
    await app.drain();
    expect((await new Guest(app).open(old)).status).toBe(410);
    expect(await (await new Guest(app).enter()).take(t.files[0].id)).toBe('the whole file');
  });

  it('stops a download that is running soon after access ends', async () => {
    const app = await sharing();
    const t = await share(app, { 'a.mp4': 'x'.repeat(6_000_000) });
    const rita = await new Guest(app).enter();
    const r = await rita.get(t.files[0].id);
    const reader = r.body!.getReader();
    await reader.read();
    await app.post(`/api/transfers/${t.id}/stop`, {}, sam);
    later(11_000);
    await expect((async () => { for (;;) if ((await reader.read()).done) return 'all'; })()).rejects.toThrow();
    await app.settle();
    expect(await n(app, 'SELECT COUNT(*) AS n FROM share_downloads WHERE done_at != 0')).toBe(0);
  });

  it('opens nothing after the deadline, also when no clean-up ever runs', async () => {
    const app = await sharing();
    const t = await share(app, undefined, { days: 1 });
    const { expires, finished } = await show(app, t.id);
    expect(expires - finished).toBe(DAY);
    const rita = new Guest(app);
    await rita.open();
    vi.useFakeTimers({ toFake: ['Date'], now: expires - 30_000 });
    await rita.ask(); await rita.verify();
    expect(await rita.take(t.files[0].id)).toBe('the whole file');
    vi.setSystemTime(expires);
    for (const r of [await rita.get(t.files[0].id), await rita.call(), await rita.post('/code'), await new Guest(app).open()]) expect(r.status).toBe(410);
    expect((await show(app, t.id)).status).toBe('expired');
  });

  it('counts seven days from when the last file arrived, at most', async () => {
    const app = await sharing();
    const t = await share(app);
    const { expires, finished } = await show(app, t.id);
    expect(expires - finished).toBe(168 * 60 * MIN);
  });

  it('deletes now: access ends first, storage is empty after, and what is left has no names', async () => {
    const app = await sharing();
    const t = await share(app, { 'Secret.pdf': 'x' });
    const rita = await new Guest(app).enter();
    const gone = await app.call(`/api/transfers/${t.id}`, { method: 'DELETE', ...sam });
    expect(await body(gone)).toMatchObject({ status: 'deleted', removal: { state: 'pending' } });
    expect((await rita.get(t.files[0].id)).status).toBe(410);
    await app.drain();
    expect(await body(app.call(`/api/transfers/${t.id}`, sam))).toMatchObject({ removal: { state: 'done' } });
    expect(await keys(app.env.APPROVED, t.id)).toEqual([]);
    expect(await row(app, 'SELECT why, objects FROM share_deletions WHERE transfer_id = ?', t.id)).toEqual({ why: 'deleted', objects: 1 });
    const left = JSON.stringify([(await app.env.DB.prepare('SELECT * FROM share_objects WHERE transfer_id = ?').bind(t.id).all()).results, (await app.env.DB.prepare('SELECT * FROM share_recipients WHERE transfer_id = ?').bind(t.id).all()).results]);
    expect(left).not.toMatch(/Secret|rita@/);
  });

  it('asks for a recent sign-in before it deletes, but not before it stops sharing', async () => {
    const app = await sharing();
    await app.who('old@example.test', { tier: 'premium', signedInAt: Date.now() - DAY });
    const old = { user: 'old@example.test' };
    await premium(app, old.user);
    const t = await share(app, undefined, {}, old);
    expect((await app.call(`/api/transfers/${t.id}`, { method: 'DELETE', ...old })).status).toBe(401);
    expect((await app.post(`/api/transfers/${t.id}/stop`, {}, old)).status).toBe(200);
    expect(await show(app, t.id, old)).toMatchObject({ status: 'revoked', removal: { state: 'pending' } });
    expect(await keys(app.env.APPROVED, t.id)).toHaveLength(1);
    later(DAY + MIN);
    await sweep(app.env, Date.now()); await app.drain();
    expect(await keys(app.env.APPROVED, t.id)).toEqual([]);
  });

  it('goes on deleting until it worked, and never says "deleted" before', async () => {
    const app = await sharing();
    const t = await share(app);
    const real = app.env.APPROVED;
    let broken = true;
    (app.env as { APPROVED: unknown }).APPROVED = new Proxy(real, { get: (b, k) => (k === 'delete' && broken ? async () => { throw new Error('down'); } : typeof b[k as keyof R2Bucket] === 'function' ? (b[k as keyof R2Bucket] as (...a: unknown[]) => unknown).bind(b) : b[k as keyof R2Bucket]) });
    await app.call(`/api/transfers/${t.id}`, { method: 'DELETE', ...sam });
    for (let i = 0; i < 8; i += 1) { await app.drain(); later(61 * MIN); await sweep(app.env, Date.now()); }
    expect((await show(app, t.id)).removal.state).toBe('pending');
    expect(app.mails.some((m) => m.to === 'admin@example.test' && /should have been deleted/.test(m.text))).toBe(true);
    broken = false;
    for (let i = 0; i < 2; i += 1) { later(61 * MIN); await sweep(app.env, Date.now()); await app.drain(); }
    expect((await show(app, t.id)).removal.state).toBe('done');
  });

  it('finds files that nobody knows about', async () => {
    const app = await sharing();
    const t = await share(app);
    await app.env.APPROVED.put('11111111-1111-4111-8111-111111111111/a/b', 'left over');
    await app.env.QUARANTINE.put('11111111-1111-4111-8111-111111111111/a', 'left over');
    await sweep(app.env, Date.now());
    expect(await keys(app.env.APPROVED, '1111')).toEqual([]);
    expect(await keys(app.env.QUARANTINE, '1111')).toEqual([]);
    expect(await keys(app.env.APPROVED, t.id)).toHaveLength(1);
  });

  it('stays closed when the database is put back to an earlier moment', async () => {
    const app = await sharing();
    const t = await share(app, undefined, two);
    const copy = async () => (await app.env.DB.prepare('SELECT * FROM share_transfers WHERE id = ?').bind(t.id).all()).results[0];
    const before = await copy();
    const rita = new Guest(app);
    await rita.open(); await rita.ask();
    await app.post(`/api/transfers/${t.id}/stop`, {}, sam);
    // What a restore does: the rows say again that everything is open.
    await app.env.DB.exec('DROP TRIGGER share_transfers_closed');
    await app.env.DB.prepare('UPDATE share_transfers SET closed_at = ?2, closed_why = ?3, purge_at = 0 WHERE id = ?1').bind(t.id, before.closed_at, before.closed_why).run();
    await app.env.DB.prepare(`UPDATE share_sessions SET state = 'live'`).run();
    await app.env.DB.prepare(`UPDATE share_codes SET state = 'asked'`).run();
    await app.deliver({ task: 'none' });
    expect((await rita.post('/code')).status).toBe(410);
    expect((await show(app, t.id)).status).toBe('revoked');
  });

  it('deletes early only when that was chosen and everybody received every byte', async () => {
    const app = await sharing();
    const t = await share(app, { 'a.pdf': '0123456789', 'b.pdf': 'two' }, { ...two, early: true, notify: true });
    const [rita, tom] = [await new Guest(app).enter(), await new Guest(app, 'tom@example.test').enter()];
    for (const who of [rita, tom]) { await who.take(t.files[0].id); await who.take(t.files[1].id, 'bytes=0-1'); }
    expect((await show(app, t.id)).status).toBe('ready');
    await rita.take(t.files[1].id, 'bytes=2-2');
    expect((await show(app, t.id)).status).toBe('ready');
    await tom.take(t.files[1].id, 'bytes=2-2');
    await app.drain();
    expect(await show(app, t.id)).toMatchObject({ status: 'deleted', why: 'received', removal: { state: 'done' } });
    const usual = await share(app, { 'a.pdf': 'x' });
    await (await new Guest(app).enter()).take(usual.files[0].id);
    expect((await show(app, usual.id)).status).toBe('ready');
  });

  it('ends with the account, and with a suspension at once', async () => {
    const app = await sharing();
    const t = await share(app);
    const rita = await new Guest(app).enter();
    const { id } = await app.who('sam@example.test');
    expect((await app.post('/api/admin/suspend', { userId: id, suspended: true }, { user: 'admin@example.test' })).status).toBe(200);
    expect((await rita.get(t.files[0].id)).status).toBe(410);
    expect((await new Guest(app).open()).status).toBe(410);
    expect((await app.post('/api/admin/delete', { userId: id }, { user: 'admin@example.test' })).status).toBe(200);
    await app.drain();
    expect(await keys(app.env.APPROVED, t.id)).toEqual([]);
    expect(await n(app, 'SELECT COUNT(*) AS n FROM share_senders WHERE user_id = ?', id)).toBe(0);
  });

  it('can be stopped, deleted and reported while sharing is switched off or the site is paused', async () => {
    const app = await sharing();
    const t = await share(app);
    const rita = await new Guest(app).enter();
    for (const off of [{ SERVICE_SHARING: 'off' }, { MAINTENANCE: 'on' }, { SECURE_SHARING: 'off' }]) {
      Object.assign(app.env, { SERVICE_SHARING: '', MAINTENANCE: '', SECURE_SHARING: 'on', ...off });
      const { bustSettings } = await import('../src/settings.ts'); bustSettings();
      expect((await rita.get(t.files[0].id)).status).toBe(503);
      expect((await new Guest(app).open()).status).toBe(503);
      expect((await app.post('/api/transfers', { files: [{ name: 'a.pdf', size: 1 }], people: ['x@example.test'], agree: true }, sam)).status).toBe(503);
      expect((await app.call('/api/transfers', sam)).status).toBe(200);
      expect((await rita.post('/report', { category: 'other', details: 'Look at this' })).status).toBe(200);
    }
    expect((await app.post(`/api/transfers/${t.id}/stop`, {}, sam)).status).toBe(200);
    expect((await app.call(`/api/transfers/${t.id}`, { method: 'DELETE', ...sam })).status).toBe(200);
    await app.drain();
    expect(await keys(app.env.APPROVED, t.id)).toEqual([]);
  });
});
