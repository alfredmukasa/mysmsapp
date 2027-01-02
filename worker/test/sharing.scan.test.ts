import { afterEach, describe, expect, it, vi } from 'vitest';
import { settleScan } from '../src/sharing/scan.ts';
import { wakeLongest } from '../src/sharing/tasks.ts';
import { sweep } from '../src/sweep.ts';
import { body, captureLogs } from './helpers.ts';
import { DAY, Guest, begin, complete, keys, nobody, premium, put, row, sam, share, sharing, show, upload, type App } from './sharing.ts';

const MB = 1024 ** 2;
const GB = 1024 * MB;
const invited = (app: App) => app.mails.filter((m) => m.to === 'rita@example.test');
const clean = (app: App, id: string) => row<{ n: number }>(app, `SELECT COUNT(*) AS n FROM share_objects WHERE transfer_id = ? AND state = 'clean'`, id);
/** Nothing of a transfer may be open, whatever went wrong. */
async function closedFor(app: App, id: string) {
  expect(invited(app)).toEqual([]);
  expect(await keys(app.env.APPROVED, id)).toEqual([]);
  expect((await row(app, `SELECT COUNT(*) AS n FROM share_recipients WHERE transfer_id = ? AND token_hash IS NOT NULL`, id))!.n).toBe(0);
  expect((await show(app, id)).status).not.toBe('ready');
}
const later = (ms: number) => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms });
/** Let the pauses between tries pass. */
async function wait(app: App, ms: number) { later(ms); await sweep(app.env, Date.now()); await app.drain(); }

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('who may send', () => {
  it('needs Premium: no other plan is enough, and nothing is stored for them', async () => {
    const app = await sharing();
    for (const [email, options] of [['free@example.test', { plan: false }], ['month@example.test', { tier: 'monthly' }], ['max@example.test', { tier: 'max' }]] as const) {
      await app.who(email, options);
      const r = await begin(app, [{ name: 'a.pdf', size: 5 }], {}, { user: email });
      expect(r.status).toBe(402);
      expect((await body(r)).code).toBe('premium_needed');
      expect(await body(app.call('/api/sharing', { user: email }))).toMatchObject({ premium: false });
    }
    expect((await begin(app, [{ name: 'a.pdf', size: 5 }], {}, nobody)).status).toBe(401);
    expect((await row(app, `SELECT COUNT(*) AS n FROM share_transfers t JOIN "user" u ON u.id = t.user_id WHERE u.email IN ('free@example.test', 'month@example.test', 'max@example.test')`))!.n).toBe(0);
  });

  it('asks a sender to show that the mailbox is theirs, with a code', async () => {
    const app = await sharing();
    const ben = { user: 'ben@example.test' };
    await app.who(ben.user, { tier: 'premium' });
    expect((await body(begin(app, [{ name: 'a.pdf', size: 5 }], {}, ben))).code).toBe('confirm_address');
    expect((await app.post('/api/sharing/address', {}, ben)).status).toBe(200);
    await app.drain();
    const mail = app.mails.at(-1)!;
    expect(mail.to).toBe(ben.user);
    expect(mail.subject).not.toMatch(/\d/);
    const code = /(\d{4} \d{4})/.exec(mail.text)![1];
    expect((await app.post('/api/sharing/address/confirm', { code: '0000 0000' === code ? '1111 1111' : '0000 0000' }, ben)).status).toBe(403);
    expect((await app.post('/api/sharing/address/confirm', { code }, sam)).status).toBe(403); // somebody else's code
    expect((await app.post('/api/sharing/address/confirm', { code }, ben)).status).toBe(200);
    expect((await begin(app, [{ name: 'a.pdf', size: 5 }], {}, ben)).status).toBe(201);
    // A new address has to be shown again.
    await app.env.DB.prepare(`UPDATE "user" SET email = 'new@example.test' WHERE email = ?`).bind(ben.user).run();
    expect((await row(app, `SELECT email FROM share_senders WHERE email = 'ben@example.test'`))).toBeTruthy();
    expect((await body(begin(app, [{ name: 'a.pdf', size: 5 }], {}, ben))).code).toBe('confirm_address');
  });

  it('looks at the plan again for every part, at the end, and before anybody is invited', async () => {
    const app = await sharing();
    const plan = (tier: string, until: number) => app.env.DB.prepare(`UPDATE subscriptions SET tier = ?1, paid_until = ?2 WHERE user_id = (SELECT id FROM "user" WHERE email = 'sam@example.test')`).bind(tier, until).run();
    const t = await body(begin(app, [{ name: 'a.pdf', size: 5 }]));
    await plan('premium', Date.now() - 1);
    expect((await put(app, t.id, t.files[0].id, 1, 'hello')).status).toBe(402);
    await plan('premium', Date.now() + DAY);
    expect((await put(app, t.id, t.files[0].id, 1, 'hello')).status).toBe(200);
    await plan('max', Date.now() + DAY);
    expect((await complete(app, t.id)).status).toBe(402);
    await plan('premium', Date.now() + DAY);
    expect((await complete(app, t.id)).status).toBe(200);
    await plan('premium', Date.now() - 1); // ends while the file is being checked
    await app.drain();
    expect(await show(app, t.id)).toMatchObject({ status: 'ended', why: 'plan' });
    await closedFor(app, t.id);
  });

  it('lets what is shared already run out when the plan ends, and keeps it manageable', async () => {
    const app = await sharing();
    const t = await share(app);
    await app.env.DB.prepare(`UPDATE subscriptions SET paid_until = 1 WHERE user_id = (SELECT id FROM "user" WHERE email = 'sam@example.test')`).run();
    const rita = await new Guest(app).enter();
    expect(await rita.take(t.files[0].id)).toBe('the whole file');
    expect((await app.post(`/api/transfers/${t.id}/people`, { email: 'new@example.test' }, sam)).status).toBe(402);
    expect((await app.post(`/api/transfers/${t.id}/stop`, {}, sam)).status).toBe(200);
    expect((await rita.get(t.files[0].id)).status).toBe(410);
  });
});

describe('what may be sent', () => {
  it('refuses programs, scripts, web pages, macros, double endings and files over the limit before anything is stored', async () => {
    const app = await sharing();
    for (const name of ['setup.exe', 'run.sh', 'page.html', 'logo.svg', 'book.xlsm', 'letter.docm', 'photo.jpg.exe', 'archive.rar', 'noending', 'disk.iso', 'app.apk', 'a.js', 'a.pdf.lnk']) {
      const r = await begin(app, [{ name, size: 5 }]);
      expect([name, r.status]).toEqual([name, 415]);
    }
    const limit = 1900 * MB;
    expect((await begin(app, [{ name: 'a.mp4', size: limit + 1 }])).status).toBe(413);
    expect((await begin(app, [{ name: 'a.mp4', size: limit }])).status).toBe(201);
    expect((await begin(app, [{ name: 'a.mp4', size: 0 }])).status).toBe(400);
    expect((await begin(app, [{ name: 'a.mp4', size: 1.5 }])).status).toBe(400);
    expect((await begin(app, Array.from({ length: 21 }, (_, i) => ({ name: `${i}.pdf`, size: 5 })))).status).toBe(400);
    expect((await begin(app, Array.from({ length: 12 }, (_, i) => ({ name: `${i}.mp4`, size: limit })))).status).toBe(413);
  });

  it('cannot be set to check more than the scanner can, whatever the settings say', async () => {
    const app = await sharing({ SHARE_MAX_FILE_MB: '100000' });
    expect((await begin(app, [{ name: 'a.mp4', size: 1950 * MB + 1 }])).status).toBe(413);
  });

  it('takes only people with a real address, a lifetime of up to 7 days and the promise about rights', async () => {
    const app = await sharing();
    const file = [{ name: 'a.pdf', size: 5 }];
    for (const more of [{ people: [] }, { people: ['not an address'] }, { people: ['a@b'] }, { people: ['a@b.test\nbcc: x@y.test'] }, { people: Array.from({ length: 11 }, (_, i) => `p${i}@example.test`) }, { agree: false }, { agree: 'yes' }, { days: 8 }, { days: 30 }, { days: 0 }, { limit: 1000 }, { limit: 0 }])
      expect([JSON.stringify(more), (await begin(app, file, more)).status]).toEqual([JSON.stringify(more), 400]);
    // Fields that are not there change nothing.
    const made = await begin(app, file, { days: 7, public: true, skipScan: true, verify: false, state: 'ready', expires_at: Date.now() + 90 * DAY });
    expect(made.status).toBe(201);
    expect(await row(app, 'SELECT state FROM share_transfers WHERE id = ?', (await body(made)).id)).toEqual({ state: 'uploading' });
  });

  it('keeps to the room, the month and the day, also when many start at once', async () => {
    const app = await sharing({ SHARE_MONTH_GB: '2' });
    const all = await Promise.all(Array.from({ length: 8 }, () => begin(app, [{ name: 'a.mp4', size: GB }])));
    expect(all.filter((r) => r.status === 201)).toHaveLength(2);
    expect((await body(begin(app, [{ name: 'a.mp4', size: GB }]))).code).toBe('month_full');
    // One that is given up before it was sent gives its share back.
    const first = (await body(all.find((r) => r.status === 201)!)).id;
    expect((await app.call(`/api/transfers/${first}`, { method: 'DELETE', ...sam })).status).toBe(200);
    expect((await begin(app, [{ name: 'a.mp4', size: GB }])).status).toBe(201);
    const site = await sharing({ SHARE_SITE_DAY_GB: '0' });
    expect((await body(begin(site, [{ name: 'a.mp4', size: GB }]))).code).toMatch(/site_full|upload_quota/);
  });

  it('takes an upload up again, replaces a part that was sent twice, and never finishes half a file', async () => {
    const app = await sharing();
    const size = 8 * MB + 3;
    const t = await body(begin(app, [{ name: 'a.mp4', size }]));
    const [f] = t.files;
    expect((await put(app, t.id, f.id, 2, 'end')).status).toBe(200);
    expect((await complete(app, t.id)).status).toBe(409);
    expect((await put(app, t.id, f.id, 1, 'too short')).status).toBe(400);
    expect((await show(app, t.id)).uploads).toEqual([{ id: f.id, partSize: 8 * MB, parts: [[2, '2'.padStart(32, '0')]] }]);
    for (let i = 0; i < 2; i += 1) expect((await put(app, t.id, f.id, 1, new Uint8Array(8 * MB).fill(7))).status).toBe(200);
    expect((await put(app, t.id, f.id, 1, new Uint8Array(8 * MB), { user: 'eve@example.test' })).status).toBe(404);
    expect((await complete(app, t.id)).status).toBe(200);
    expect((await complete(app, t.id)).status).toBe(200); // the first answer was lost
    expect((await put(app, t.id, f.id, 2, 'new')).status).toBe(409); // what was sent cannot be changed any more
    await app.drain();
    expect((await show(app, t.id)).status).toBe('ready');
    expect((await row(app, `SELECT COUNT(*) AS n FROM security_events WHERE subject = ? AND kind = 'uploaded'`, t.id))!.n).toBe(1);
  });
});

describe('the malware check', () => {
  it.each(['detected', 'unsupported', 'skipped'] as const)('ends the whole transfer when one file is %s, and deletes every file of it', async (verdict) => {
    const app = await sharing();
    const t = await upload(app, { 'good.pdf': 'good', 'bad.pdf': 'bad' });
    await app.drain({ scan: false });
    for (const work of app.scans.splice(0)) {
      const r = await app.scanner.look(work);
      await settleScan(app.env, work, work.object === t.files[1].id ? { ...r, verdict, reason: 'why' } : r);
    }
    expect(await show(app, t.id)).toMatchObject({ status: 'blocked', why: verdict === 'detected' ? 'detected' : 'unsupported' });
    await app.drain();
    await closedFor(app, t.id);
    expect(await keys(app.env.QUARANTINE, t.id)).toEqual([]);
    const cases = await row(app, `SELECT COUNT(*) AS n FROM abuse_cases WHERE transfer_id = ? AND source = 'scanner'`, t.id);
    expect(cases!.n).toBe(verdict === 'detected' ? 1 : 0);
    expect(app.mails.find((m) => m.to === 'sam@example.test')?.subject).toBe('A file was not shared');
    expect(JSON.stringify(app.mails)).not.toContain('bad.pdf');
  });

  it.each(['failed', 'timeout'] as const)('tries again a few times after %s, and then says it could not finish', async (verdict) => {
    const app = await sharing();
    app.scanner.report = { verdict, reason: 'broke' };
    const t = await share(app);
    await closedFor(app, t.id);
    for (let i = 0; i < 6; i += 1) await wait(app, 30 * 60_000);
    expect(app.scanner.scan).toHaveBeenCalledTimes(4);
    expect(await show(app, t.id)).toMatchObject({ status: 'unavailable', canRetry: true });
    await closedFor(app, t.id);
    expect(app.mails.find((m) => m.to === 'sam@example.test')?.text).toContain('We couldn’t finish checking your files. They have not been shared.');
    // Trying again checks them again. It never lets them through without a check.
    app.scanner.report = {};
    expect((await app.post(`/api/transfers/${t.id}/check`, {}, sam)).status).toBe(200);
    expect((await show(app, t.id)).status).toBe('queued');
    await app.drain();
    expect((await show(app, t.id)).status).toBe('ready');
  });

  it('waits while the scanner is down or busy, without counting that as a try when it is busy', async () => {
    const app = await sharing();
    app.scanner.answer = 'busy';
    const t = await share(app);
    for (let i = 0; i < 8; i += 1) await wait(app, 60_000);
    expect((await row(app, 'SELECT state, attempts FROM share_tasks WHERE ref = ?', t.files[0].id))).toEqual({ state: 'queued', attempts: 0 });
    app.scanner.answer = { down: 'old_signatures' };
    for (let i = 0; i < 6; i += 1) await wait(app, 30 * 60_000);
    expect((await show(app, t.id)).status).toBe('unavailable');
    await closedFor(app, t.id);
  });

  it('takes the file that waited the longest as soon as the scanner is free', async () => {
    const app = await sharing();
    app.scanner.answer = 'busy';
    const first = await share(app);
    later(2000);
    const second = await share(app);
    app.scanner.answer = null;
    await wakeLongest(app.env, 'scan', 'busy');
    await app.drain();
    expect([(await show(app, first.id)).status, (await show(app, second.id)).status]).toEqual(['ready', 'queued']);
    await wakeLongest(app.env, 'scan', 'busy');
    await app.drain();
    expect((await show(app, second.id)).status).toBe('ready');
    await wakeLongest(app.env, 'scan', 'busy'); // nobody is waiting: nothing happens
  });

  it.each([
    ['no report at all', null], ['a report without a verdict', { verdict: undefined }], ['an unknown verdict', { verdict: 'fine' }],
    ['fewer bytes than were stored', { bytes: 3 }], ['no hash', { sha256: '' }], ['another hash than what is stored', { sha256: 'a'.repeat(64) }],
    ['another file', { object: 'other' }], ['another check', { scan: 'other' }], ['signatures from long ago', { signatures: Date.now() - 30 * DAY }], ['no date of the signatures', { signatures: 0 }], ['bytes as text', { bytes: '14' }],
  ])('does not take "clean" from a report with %s', async (_what, change) => {
    const app = await sharing();
    const t = await upload(app);
    await app.drain({ scan: false });
    const [work] = app.scans.splice(0);
    await settleScan(app.env, work, change === null ? null : { ...await app.scanner.look(work), ...change });
    await app.settle();
    expect((await clean(app, t.id))!.n).toBe(0);
    await closedFor(app, t.id);
  });

  it('ignores a result that comes late: for an older check, after deletion, or after the end', async () => {
    const app = await sharing();
    const t = await upload(app);
    await app.drain({ scan: false });
    const [old] = app.scans.splice(0);
    await app.env.DB.prepare(`UPDATE share_tasks SET lease_until = 1 WHERE ref = ?`).bind(t.files[0].id).run(); // its keeper vanished
    await app.deliver({ task: `scan:${t.files[0].id}` });
    const [fresh] = app.scans.splice(0);
    expect(fresh.scan).not.toBe(old.scan);
    await settleScan(app.env, old, await app.scanner.look(old));
    expect((await clean(app, t.id))!.n).toBe(0);
    const good = await app.scanner.look(fresh);
    await app.post(`/api/transfers/${t.id}/stop`, {}, sam);
    await settleScan(app.env, fresh, good);
    await app.drain();
    expect((await show(app, t.id)).status).toBe('revoked');
    await closedFor(app, t.id);
  });

  it('does not bring a transfer back that ended while the checked copy was being written', async () => {
    const app = await sharing();
    const t = await upload(app);
    await app.drain({ scan: false });
    const [work] = app.scans.splice(0);
    const good = await app.scanner.look(work);
    const bucket = app.env.APPROVED;
    const slow = { ...app.env, APPROVED: new Proxy(bucket, { get: (b, k) => (k === 'put' ? async (key: string, ...rest: [never, never]) => { const r = await b.put(key, ...rest); if (!key.startsWith('closed/')) await app.post(`/api/transfers/${t.id}/stop`, {}, sam); return r; } : typeof b[k as keyof R2Bucket] === 'function' ? (b[k as keyof R2Bucket] as (...a: unknown[]) => unknown).bind(b) : b[k as keyof R2Bucket]) }) } as Env;
    await settleScan(slow, work, good);
    await app.settle();
    await closedFor(app, t.id);
    expect((await show(app, t.id)).status).toBe('revoked');
  });

  it('does not release bytes that were changed after they were checked', async () => {
    const app = await sharing();
    const t = await upload(app);
    await app.drain({ scan: false });
    const [work] = app.scans.splice(0);
    const good = await app.scanner.look(work);
    await app.env.QUARANTINE.put(work.key, 'other bytes!!!'); // as long as the first
    await settleScan(app.env, work, good);
    await app.settle();
    expect((await clean(app, t.id))!.n).toBe(0);
    await closedFor(app, t.id);
  });

  it('writes no result without a hash, and no later deadline, even when asked directly', async () => {
    const app = await sharing();
    const t = await share(app);
    await expect(app.env.DB.prepare(`UPDATE share_transfers SET expires_at = expires_at + 1 WHERE id = ?`).bind(t.id).run()).rejects.toThrow(/deadline/);
    await expect(app.env.DB.prepare(`UPDATE share_objects SET sha256 = '' WHERE id = ?`).bind(t.files[0].id).run()).rejects.toThrow(/CHECK/);
    await app.post(`/api/transfers/${t.id}/stop`, {}, sam);
    await expect(app.env.DB.prepare(`UPDATE share_transfers SET closed_at = 0 WHERE id = ?`).bind(t.id).run()).rejects.toThrow(/stays closed/);
  });

  it('runs a repeated message once', async () => {
    const app = await sharing();
    const t = await upload(app);
    app.tasks.push(...app.tasks, ...app.tasks);
    await app.drain();
    expect(app.scanner.scan).toHaveBeenCalledTimes(1);
    expect(invited(app)).toHaveLength(1);
    await app.deliver({ task: `scan:${t.files[0].id}` });
    await app.deliver({ task: 'scan:unknown' });
    expect(app.scanner.scan).toHaveBeenCalledTimes(1);
  });

  it('finds work whose message was lost', async () => {
    const app = await sharing();
    const t = await upload(app);
    app.tasks.length = 0;
    await sweep(app.env, Date.now());
    await app.drain();
    expect((await show(app, t.id)).status).toBe('ready');
  });
});

it('says nothing about names, addresses, links or codes in the log', async () => {
  const lines = captureLogs();
  const app = await sharing();
  const t = await share(app, { 'Secret plans.pdf': 'x' });
  await premium(app);
  const rita = await new Guest(app).enter();
  await rita.take(t.files[0].id);
  const log = lines.join('\n');
  for (const word of ['Secret plans', 'rita@', 'sam@', t.id, t.files[0].id, rita.id, rita.cookie]) expect(log).not.toContain(word);
  const events = JSON.stringify((await app.env.DB.prepare('SELECT * FROM security_events').all()).results);
  for (const word of ['Secret plans', 'rita@', 'sam@']) expect(events).not.toContain(word);
});
