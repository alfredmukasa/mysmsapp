import { afterEach, describe, expect, it, vi } from 'vitest';
import { sweep } from '../src/sweep.ts';
import { ORIGIN, body, captureLogs } from './helpers.ts';
import { DAY, Guest, codeIn, invitation, keys, nobody, premium, row, sam, share, sharing, show, upload, type App } from './sharing.ts';

const HOUR = 3_600_000;
const admin = { user: 'admin@example.test' };
const later = (ms: number) => vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + ms });
const from = (ip: string) => ({ ...nobody, headers: { 'cf-connecting-ip': ip } });
const report = (app: App, data: object, ip = '203.0.113.5') => app.post('/api/reports', data, from(ip));
const queue = async (app: App, all = '') => (await body(app.call(`/api/admin/cases${all}`, admin))).cases as Array<Record<string, string | number | boolean>>;
const decide = (app: App, id: string, action: string, code = '', reason = 'looked at it') => app.post(`/api/admin/cases/${id}`, { action, reason, code }, admin);
/** The same with the code from the inbox, when one is asked for. */
async function act(app: App, id: string, action: string, reason = 'looked at it', who: object = admin): Promise<Response> {
  const r = await app.post(`/api/admin/cases/${id}`, { action, reason }, who);
  if (r.status !== 401 || (await r.clone().json() as { code: string }).code !== 'staff_code') return r;
  await app.drain();
  return app.post(`/api/admin/cases/${id}`, { action, reason, code: codeIn(app, admin.user) }, who);
}
/** A transfer with a report about it, and the report's id. */
async function reported(app: App, category = 'malware') {
  const t = await share(app);
  const rita = await new Guest(app).enter();
  expect((await rita.post('/report', { category, details: 'Something is wrong' })).status).toBe(200);
  await app.drain();
  const { id } = (await row<{ id: string }>(app, `SELECT id FROM abuse_cases WHERE transfer_id = ? ORDER BY created_at DESC`, t.id))!;
  return { t, rita, id };
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('reporting', () => {
  it('works for anybody, with no account, and never says whether the link was real', async () => {
    const app = await sharing();
    const t = await share(app);
    const real = await report(app, { category: 'phishing', details: 'It asks for my password', reference: `Look: ${ORIGIN}/d#${invitation(app)} please` });
    const made = await report(app, { category: 'phishing', details: 'It asks for my password', reference: `${ORIGIN}/d#${'x'.repeat(43)}` }, '203.0.114.9');
    for (const r of [real, made]) expect(r.status).toBe(200);
    const [a, b] = [await body(real), await body(made)];
    expect(Object.keys(a)).toEqual(Object.keys(b));
    for (const x of [a, b]) expect(x.number).toMatch(/^R-[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    const cases = (await app.env.DB.prepare('SELECT number, transfer_id, details FROM abuse_cases WHERE number IN (?1, ?2)').bind(a.number, b.number).all<Record<string, string>>()).results;
    expect(cases.find((c) => c.number === a.number)!.transfer_id).toBe(t.id);
    expect(cases.find((c) => c.number === b.number)!.transfer_id).toBe('');
    for (const c of cases) expect(c.details).not.toContain('password'); // encrypted
    expect(JSON.stringify(cases)).not.toContain(invitation(app));
  });

  it('works before the code, after it, and when the files are gone meanwhile', async () => {
    const app = await sharing();
    const t = await share(app);
    const rita = new Guest(app);
    await rita.open();
    const before = await body(rita.post('/report', { category: 'harassment', details: 'x' }));
    await app.post(`/api/transfers/${t.id}/stop`, {}, sam);
    const after = await body(rita.post('/report', { category: 'privacy', details: 'x' }));
    for (const { number } of [before, after]) expect((await row(app, 'SELECT transfer_id AS t FROM abuse_cases WHERE number = ?', number))!.t).toBe(t.id);
    // Somebody without that browser's cookie can still report, but it is tied to nothing.
    const other = new Guest(app); other.id = rita.id; other.cookie = 'mysms.share=no';
    const { number } = await body(other.post('/report', { category: 'privacy', details: 'y' }));
    expect((await row(app, 'SELECT transfer_id AS t FROM abuse_cases WHERE number = ?', number))!.t).toBe('');
  });

  it('asks rights holders for what such a claim needs', async () => {
    const app = await sharing();
    const claim = { category: 'copyright', contact: 'law@example.test', name: 'Ana Rights', work: 'My film', role: 'Owner', goodFaith: true, accurate: true };
    for (const missing of ['contact', 'name', 'work', 'goodFaith', 'accurate']) expect([missing, (await report(app, { ...claim, [missing]: undefined })).status]).toEqual([missing, 400]);
    const { number } = await body(report(app, claim));
    const c = (await queue(app)).find((x) => x.number === number)!;
    expect(c).toMatchObject({ category: 'copyright', severity: 3, matched: false });
    expect((await body(app.call(`/api/admin/cases/${c.id}`, admin))).details).toMatchObject({ name: 'Ana Rights', work: 'My film', contact: 'law@example.test' });
  });

  it('puts the most serious first, tells two people about it at once, and says nothing of it in the email', async () => {
    const app = await sharing({ SHARE_BACKUP_CONTACT: 'second@example.test' });
    await report(app, { category: 'other', details: 'private words' });
    await report(app, { category: 'child_safety', details: 'private words' });
    await app.drain();
    const list = await queue(app);
    expect(list[0]).toMatchObject({ category: 'child_safety', severity: 1, state: 'new' });
    expect(Number(list[0].due) - Number(list[0].created)).toBe(HOUR);
    const to = app.mails.filter((m) => m.subject.startsWith('Urgent')).map((m) => m.to);
    expect(to.sort()).toEqual(['admin@example.test', 'second@example.test']);
    expect(JSON.stringify(app.mails)).not.toContain('private words');
  });

  it('joins repeats, keeps to a limit for each connection, and ignores robots', async () => {
    const app = await sharing();
    const t = await share(app);
    const same = { category: 'malware', details: 'x', reference: invitation(app) };
    const [a, b] = [await body(report(app, same, '198.51.100.1')), await body(report(app, same, '198.51.100.1'))];
    expect(b.number).toBe(a.number);
    expect(await row(app, 'SELECT COUNT(*) AS n, MAX(repeats) AS r FROM abuse_cases WHERE transfer_id = ?', t.id)).toEqual({ n: 1, r: 1 });
    const before = (await row<{ n: number }>(app, 'SELECT COUNT(*) AS n FROM abuse_cases'))!.n;
    expect((await report(app, { category: 'other', details: 'Buy now', website: 'https://spam.test' }, '198.51.100.2')).status).toBe(200);
    expect((await row<{ n: number }>(app, 'SELECT COUNT(*) AS n FROM abuse_cases'))!.n).toBe(before);
    const many = [];
    for (let i = 0; i < 11; i += 1) many.push((await report(app, { category: 'other', details: `n ${i}` }, '198.51.100.3')).status);
    expect(many.slice(-1)).toEqual([429]);
    expect((await app.post('/api/reports', { category: 'other', details: 'x' }, { ...nobody, headers: { origin: 'https://evil.test' } })).status).toBe(403);
    expect((await report(app, { category: 'nonsense', details: 'x' }, '198.51.100.4')).status).toBe(400);
  });

  it('never opens an address somebody reports', async () => {
    const app = await sharing();
    const fetched = vi.spyOn(globalThis, 'fetch');
    await report(app, { category: 'phishing', details: 'http://169.254.169.254/latest', reference: 'http://127.0.0.1:8080/admin' });
    await app.drain();
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe('looking at reports', () => {
  it('is for administrators, who see what is known about the files but cannot open them', async () => {
    const app = await sharing();
    const { t, id } = await reported(app);
    for (const user of ['sam@example.test', 'eve@example.test']) {
      expect((await app.call('/api/admin/cases', { user })).status).toBe(403);
      expect((await app.call(`/api/admin/cases/${id}`, { user })).status).toBe(403);
      expect((await act(app, id, 'hold', 'why', { user })).status).toBe(403);
    }
    const c = await body(app.call(`/api/admin/cases/${id}`, admin));
    expect(c).toMatchObject({ category: 'malware', details: { text: 'Something is wrong' }, transfer: { people: 1, held: false, files: [{ ext: 'pdf', state: 'clean' }] }, sender: { email: 'sam@example.test' } });
    const text = JSON.stringify(c);
    for (const word of ['report.pdf', 'rita@', t.id, t.files[0].id]) expect(text).not.toContain(word);
  });

  it('holds files at once, and gives them back only after a new check', async () => {
    const app = await sharing();
    const { t, rita, id } = await reported(app);
    expect((await act(app, id, 'hold', '')).status).toBe(400); // a reason is needed
    expect((await act(app, id, 'hold')).status).toBe(200);
    expect((await rita.get(t.files[0].id)).status).toBe(410);
    expect((await show(app, t.id)).status).toBe('review');
    const before = app.scanner.scan.mock.calls.length;
    expect((await act(app, id, 'restore')).status).toBe(200);
    expect((await new Guest(app).open()).status).toBe(410); // not yet
    await app.drain();
    expect(app.scanner.scan.mock.calls.length).toBe(before + 1);
    expect(app.scanner.scan.mock.calls.at(-1)![0].bucket).toBe('APPROVED');
    expect((await show(app, t.id)).status).toBe('ready');
    later(2 * 60_000);
    expect(await (await new Guest(app).enter()).take(t.files[0].id)).toBe('the whole file');
    const { expires, finished } = await show(app, t.id);
    expect(expires - finished).toBe(7 * DAY); // a hold does not make it longer
    expect((await body(app.call(`/api/admin/cases/${id}`, admin))).actions.map((a: { action: string }) => a.action)).toEqual(['hold', 'restore']);
  });

  it('does not give back files that are found bad in the new check, or whose time is up', async () => {
    const app = await sharing();
    const first = await reported(app);
    await act(app, first.id, 'hold');
    app.scanner.report = { verdict: 'detected', reason: 'found' };
    await act(app, first.id, 'restore');
    await app.drain();
    expect((await show(app, first.t.id)).status).toBe('blocked');
    expect(await keys(app.env.APPROVED, first.t.id)).toEqual([]);
    app.scanner.report = {};
    const second = await reported(app);
    await act(app, second.id, 'hold');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 7 * DAY + 1000 });
    await app.env.DB.prepare(`UPDATE session SET createdAt = ?1`).bind(new Date().toISOString()).run();
    expect((await act(app, second.id, 'restore')).status).toBe(409);
    await sweep(app.env, Date.now()); await app.drain();
    expect(await keys(app.env.APPROVED, second.t.id)).toEqual([]); // held files are deleted on time too
  });

  it('removes files for good, with a recent sign-in, and writes down who did it', async () => {
    const app = await sharing();
    const { t, rita, id } = await reported(app);
    await app.who(admin.user);
    await app.env.DB.prepare(`UPDATE session SET createdAt = ? WHERE userId = (SELECT id FROM "user" WHERE email = 'admin@example.test')`).bind(new Date(Date.now() - DAY).toISOString()).run();
    expect((await act(app, id, 'remove')).status).toBe(401);
    expect((await act(app, id, 'hold')).status).toBe(200); // stopping it must not wait
    await app.env.DB.prepare(`UPDATE session SET createdAt = ?`).bind(new Date().toISOString()).run();
    expect((await act(app, id, 'remove', 'It is malware')).status).toBe(200);
    expect((await rita.get(t.files[0].id)).status).toBe(410);
    await app.drain();
    expect(await keys(app.env.APPROVED, t.id)).toEqual([]);
    expect(await show(app, t.id)).toMatchObject({ status: 'blocked', why: 'removed' });
    const actions = (await body(app.call(`/api/admin/cases/${id}`, admin))).actions;
    expect(actions.at(-1)).toMatchObject({ who: 'admin@example.test', action: 'remove', reason: 'It is malware' });
    expect(JSON.stringify((await app.env.DB.prepare('SELECT * FROM abuse_actions').all()).results)).not.toContain('It is malware');
    expect((await act(app, id, 'restore')).status).toBe(409);
  });

  it('asks staff for a code from their inbox before a serious decision, and never before a hold', async () => {
    const app = await sharing();
    const { t, rita, id } = await reported(app);
    const codes = () => app.mails.filter((m) => m.subject === 'Confirm a decision').length;
    const said = async (r: Response) => [r.status, (await body(r)).code];
    expect(await said(await decide(app, id, 'remove', '', ''))).toEqual([400, 'no_reason']); // nothing is sent for this
    await app.drain(); expect(codes()).toBe(0);
    for (const action of ['remove', 'suspend', 'restore']) expect(await said(await decide(app, id, action))).toEqual([401, 'staff_code']);
    await app.drain(); expect(codes()).toBe(1); // one a minute, however often it is asked
    expect((await rita.get(t.files[0].id)).status).toBe(200); // and nothing has happened
    const code = codeIn(app, admin.user);
    const wrong = code.startsWith('0000') ? '1111 1111' : '0000 0000';
    expect(await said(await decide(app, id, 'remove', wrong))).toEqual([403, 'bad_code']);
    // Asked for in one sign-in, it is worth nothing in another.
    await app.env.DB.prepare(`UPDATE share_codes SET session_id = 'another' WHERE kind = 'staff'`).run();
    expect(await said(await decide(app, id, 'remove', code))).toEqual([403, 'bad_code']);
    await app.env.DB.prepare(`UPDATE share_codes SET session_id = (SELECT s.id FROM session s JOIN "user" u ON u.id = s.userId WHERE u.email = 'admin@example.test') WHERE kind = 'staff'`).run();
    expect((await decide(app, id, 'hold')).status).toBe(200);
    expect((await decide(app, id, 'restore', code)).status).toBe(200);
    expect((await decide(app, id, 'hold')).status).toBe(200);
    expect((await decide(app, id, 'restore')).status).toBe(200); // the same quarter of an hour
    await app.env.DB.prepare(`UPDATE share_codes SET created_at = created_at - 16 * 60000 WHERE kind = 'staff'`).run();
    expect(await said(await decide(app, id, 'remove'))).toEqual([401, 'staff_code']);
    expect(await said(await decide(app, id, 'remove', code))).toEqual([403, 'bad_code']); // used up
    expect(JSON.stringify((await app.env.DB.prepare('SELECT * FROM share_codes').all()).results)).not.toContain(code.replace(' ', ''));
  });

  it('suspends the sender, but never an administrator', async () => {
    const app = await sharing();
    const { t, rita, id } = await reported(app);
    expect((await act(app, id, 'suspend')).status).toBe(200);
    expect((await rita.get(t.files[0].id)).status).toBe(410);
    expect((await app.call('/api/transfers', sam)).status).toBe(401);
    await app.env.DB.prepare('UPDATE "user" SET suspended = 0').run();
    await premium(app, 'admin@example.test');
    const own = await share(app, undefined, {}, admin);
    await app.env.DB.prepare(`UPDATE abuse_cases SET sender_id = (SELECT user_id FROM share_transfers WHERE id = ?1) WHERE id = ?2`).bind(own.id, id).run();
    expect((await act(app, id, 'suspend')).status).toBe(400);
  });

  it('lets a sender ask for a review, which opens the report again', async () => {
    const app = await sharing();
    app.scanner.report = { verdict: 'detected', reason: 'found' };
    const t = await share(app);
    const seen = await show(app, t.id);
    expect(seen).toMatchObject({ status: 'blocked', appealed: false });
    expect(seen.case).toMatch(/^R-/);
    const { id } = (await row<{ id: string }>(app, 'SELECT id FROM abuse_cases WHERE transfer_id = ?', t.id))!;
    await act(app, id, 'resolve');
    expect((await app.post(`/api/transfers/${t.id}/appeal`, { text: 'It is my own program' }, sam)).status).toBe(200);
    expect((await show(app, t.id)).appealed).toBe(true);
    const c = await body(app.call(`/api/admin/cases/${id}`, admin));
    expect(c).toMatchObject({ state: 'appealed', settled: 0 });
    expect(c.actions.at(-1)).toMatchObject({ who: 'sender', action: 'appeal', reason: 'It is my own program' });
    // What was deleted for malware cannot be given back: it has to be sent, and checked, again.
    expect((await act(app, id, 'restore')).status).toBe(409);
    const good = await sharing();
    const ready = await share(good);
    expect((await good.post(`/api/transfers/${ready.id}/appeal`, { text: 'x' }, sam)).status).toBe(404);
  });

  it('outlives the files, without what was in them', async () => {
    const app = await sharing();
    const { t, id } = await reported(app);
    await app.call(`/api/transfers/${t.id}`, { method: 'DELETE', ...sam });
    await app.drain();
    later(40 * DAY);
    await sweep(app.env, Date.now());
    expect(await row(app, 'SELECT id FROM share_transfers WHERE id = ?', t.id)).toBeNull();
    expect(await row(app, 'SELECT why FROM share_deletions WHERE transfer_id = ?', t.id)).toEqual({ why: 'deleted' });
    expect((await row(app, 'SELECT id FROM abuse_cases WHERE id = ?', id))!.id).toBe(id);
  });
});

describe('noticing that something is wrong', () => {
  const alerts = (app: App) => app.mails.filter((m) => m.subject === 'File sharing needs attention').map((m) => m.text).join('\n');

  it('mails once about a report nobody looked at, also to the second person', async () => {
    const app = await sharing({ SHARE_BACKUP_CONTACT: 'second@example.test' });
    await report(app, { category: 'malware', details: 'x' });
    await app.drain();
    later(25 * HOUR);
    for (let i = 0; i < 3; i += 1) await sweep(app.env, Date.now());
    const waiting = app.mails.filter((m) => m.subject === 'Reports are waiting too long');
    expect(waiting.map((m) => m.to).sort()).toEqual(['admin@example.test', 'second@example.test']);
    later(13 * HOUR);
    await sweep(app.env, Date.now());
    expect(app.mails.filter((m) => m.subject === 'Reports are waiting too long')).toHaveLength(4);
  });

  it('notices old signatures, a scanner that is down and files that wait', async () => {
    const app = await sharing();
    const { rememberScanner } = await import('../src/sharing/health.ts');
    app.scanner.answer = { down: 'old_signatures' };
    await rememberScanner(app.env, { ok: true, code: '', engine: 'ClamAV 1.5', signatures: Date.now() - 80 * HOUR });
    await rememberScanner(app.env, { ok: false, code: 'old_signatures' });
    await share(app);
    await sweep(app.env, Date.now());
    expect(alerts(app)).toMatch(/signatures are too old/);
    expect(await body(app.call('/api/sharing', sam))).toMatchObject({ check: { status: 'down' } });
    later(35 * 60_000);
    await sweep(app.env, Date.now());
    expect(alerts(app)).toMatch(/waiting more than half an hour/);
    const view = await body(app.call('/api/admin/sharing', admin));
    expect(view).toMatchObject({ on: true, scanner: { ok: false, code: 'old_signatures', engine: 'ClamAV 1.5' } });
    expect((await app.call('/api/admin/sharing', sam)).status).toBe(403);
  });
});

describe('preferences and older links', () => {
  it('stores what somebody prefers, and uses it for the next transfer', async () => {
    const app = await sharing();
    expect((await body(app.call('/api/sharing', sam))).prefs).toEqual({ days: 7, notify: false, early: false });
    expect((await app.post('/api/sharing', { days: 30 }, sam)).status).toBe(400);
    expect((await body(app.post('/api/sharing', { days: 3, notify: true, scan: false, verify: false }, sam))).prefs).toEqual({ days: 3, notify: true, early: false });
    const t = await share(app);
    const view = await show(app, t.id);
    expect(view).toMatchObject({ days: 3, notify: true, early: false });
    expect(view.expires - view.finished).toBe(3 * DAY);
    const rita = await new Guest(app).enter();
    await rita.take(t.files[0].id);
    later(3 * 60_000);
    await sweep(app.env, Date.now()); await app.drain();
    expect(app.mails.filter((m) => m.to === 'sam@example.test' && m.subject === 'Your files were downloaded')).toHaveLength(1);
  });

  it('shows links of the first version only to delete them, and deletes them at their own end', async () => {
    const app = await sharing();
    const { id: user } = await app.who('sam@example.test');
    const old = (id: string, until: number) => app.env.DB.prepare(`INSERT INTO transfers (id, user_id, name, size, was, part_size, packed, status, created_at, touched_at, expires_at) VALUES (?1, ?2, 'old.zip', 3, 3, 8, 0, 'shared', 1, 1, ?3)`).bind(id, user, until).run();
    const [a, b] = ['A'.repeat(22), 'B'.repeat(22)];
    await old(a, Date.now() + DAY); await old(b, Date.now() + DAY);
    for (const id of [a, b]) await app.env.FILES.put(`sent/${id}`, 'old');
    expect((await body(app.call('/api/transfers', sam))).old).toHaveLength(2);
    expect((await app.call(`/d/${a}`, nobody)).status).toBe(410);
    expect((await app.call(`/api/transfers/${a}`, { method: 'DELETE', user: 'eve@example.test' })).status).toBe(404);
    expect((await app.call(`/api/transfers/${a}`, { method: 'DELETE', ...sam })).status).toBe(200);
    expect(await app.env.FILES.head(`sent/${a}`)).toBeNull();
    later(DAY + 1000);
    await sweep(app.env, Date.now());
    expect(await app.env.FILES.head(`sent/${b}`)).toBeNull();
  });

  it('shows the sender what happened, without what is not for them', async () => {
    captureLogs();
    const app = await sharing();
    const { t } = await reported(app);
    const { rows } = await body(app.call(`/api/transfers/${t.id}/activity`, sam));
    const kinds = rows.map((r: { kind: string }) => r.kind);
    for (const k of ['uploaded', 'released', 'invited', 'verified']) expect(kinds).toContain(k);
    for (const k of ['case_opened', 'code_wrong']) expect(kinds).not.toContain(k);
    expect(rows.find((r: { kind: string }) => r.kind === 'invited').who).toBe('rita@example.test');
    const waiting = await upload(app);
    expect((await show(app, waiting.id)).status).toBe('queued');
  });
});
