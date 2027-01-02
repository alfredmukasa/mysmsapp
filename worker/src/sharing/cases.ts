/**
 * Reports about shared files, and what the people who look after the site do with them. A report never says whether
 * the link it is about exists. Staff see what is known about a transfer, never what is in the files: there is no way
 * to open one from here.
 */
import type { User } from '../auth.ts';
import { requireFresh } from '../auth.ts';
import { ApiError, countUse, json, network, readJson, returnUse, str } from '../http.ts';
import { seal, unseal } from '../saving.ts';
import { event, eventIf, note } from './events.ts';
import { askCode, tryCode } from './invites.ts';
import { SECRET, keyed, random, same } from './keys.ts';
import { closeTransfer } from './remove.ts';
import { CODES_HOURLY, CODE_TRIES, CODE_WAIT_MS, OPEN_MS } from './rules.ts';
import { release } from './scan.ts';
import { kick, task, taskId, tasksFor } from './tasks.ts';

export type Category = 'malware' | 'phishing' | 'privacy' | 'copyright' | 'harassment' | 'child_safety' | 'illegal' | 'other';
const HOUR = 60 * 60_000;
/** How urgent, and within how many hours somebody has to have looked. */
const URGENCY: Record<Category, [number, number]> = { child_safety: [1, 1], malware: [2, 24], phishing: [2, 24], privacy: [2, 24], harassment: [2, 24], illegal: [2, 24], copyright: [3, 72], other: [4, 120] };
const isCategory = (x: string): x is Category => Object.hasOwn(URGENCY, x);
const newNumber = () => `R-${random('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 12).replace(/(.{4})(?=.)/g, '$1-')}`;

type Case = { id: string; number: string; source: string; category: Category; severity: number; state: string; transfer_id: string; sender_id: string; details: string; assigned_to: string; repeats: number; created_at: number; updated_at: number; due_at: number; settled_at: number };
const sealedFor = (id: string) => `case:${id}`;

type New = { source: 'report' | 'scanner'; category: Category; transferId?: string; details?: Record<string, string>; reporter?: string };
/** The statements that open a case, and mail the people responsible. */
export async function opening(env: Env, { source, category, transferId = '', details = {}, reporter = '' }: New, number = newNumber()): Promise<D1PreparedStatement[]> {
  const id = crypto.randomUUID();
  const now = Date.now();
  const [severity, hours] = URGENCY[category];
  return [
    env.DB.prepare(`INSERT INTO abuse_cases (id, number, source, category, severity, state, transfer_id, sender_id, details, reporter, created_at, updated_at, due_at)
      VALUES (?1, ?2, ?3, ?4, ?5, 'new', ?6, COALESCE((SELECT user_id FROM share_transfers WHERE id = ?6), ''), ?7, ?8, ?9, ?9, ?10)`)
      .bind(id, number, source, category, severity, transferId, Object.keys(details).length ? await seal(env, sealedFor(id), JSON.stringify(details)) : '', reporter, now, now + hours * HOUR),
    event(env, 'case_opened', source === 'scanner' ? 'system' : 'visitor', transferId, '', category),
    task(env, 'notice', `${id}:case`),
  ];
}

const tidy = (value: unknown, length: number) => str(value).replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? c : ' ')).trim().slice(0, length);

/** The secret of an invitation, from whatever somebody pasted. Everything else in it is thrown away, and nothing is ever opened. */
function secretIn(reference: string): string {
  const found = /#([\w-]{43})(?![\w-])/.exec(reference)?.[1] ?? reference.trim();
  return SECRET.test(found) ? found : '';
}
const CASE = /\bR-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}\b/;

/** Anybody can report, signed in or not, with a link or without. `known` is the transfer when the page is open on one. */
export async function report(request: Request, env: Env, ctx: ExecutionContext, known = ''): Promise<Response> {
  if (request.headers.get('origin') !== new URL(request.url).origin) throw new ApiError(403, 'This request came from another site.', 'cross_site');
  const input = await readJson(request);
  const category = str(input.category);
  const text = tidy(input.details, 2000);
  const contact = tidy(input.contact, 200);
  const reference = str(input.reference).slice(0, 2000);
  const answer = (number: string) => json({ ok: true, number });
  // A field people do not see. Whoever fills it in gets an answer like everybody else.
  if (str(input.website)) return answer(newNumber());
  const reporter = (await keyed(env, 'reporter', network(request.headers.get('cf-connecting-ip') ?? ''))).slice(0, 32);

  const earlier = CASE.exec(reference.toUpperCase())?.[0];
  if (str(input.category) === 'appeal') {
    if (!text) throw new ApiError(400, 'Say why you think the decision is wrong.', 'empty');
    await countUse(env, `ip:${reporter}`, 'report', 10, 'You have sent many reports today. Try again tomorrow.');
    const about = earlier ? await env.DB.prepare('SELECT id FROM abuse_cases WHERE number = ?').bind(earlier).first<{ id: string }>() : null;
    if (about) await appealed(env, ctx, about.id, 'reporter', `${text}${contact ? `\n${contact}` : ''}`);
    return answer(earlier ?? newNumber());
  }
  if (!isCategory(category)) throw new ApiError(400, 'Choose what is wrong.', 'bad_category');
  const details: Record<string, string> = { ...(text ? { text } : {}), ...(contact ? { contact } : {}) };
  if (category === 'copyright') {
    const rights = { name: tidy(input.name, 200), work: tidy(input.work, 1000), role: tidy(input.role, 200) };
    if (!rights.name || !rights.work || !contact) throw new ApiError(400, 'Give your name, a way to reach you, and the work it is about.', 'rights_details');
    if (input.goodFaith !== true || input.accurate !== true) throw new ApiError(400, 'Confirm both statements first.', 'rights_statements');
    Object.assign(details, rights, { statements: 'good faith; accurate and authorised' });
  } else if (!text && category === 'other') throw new ApiError(400, 'Say what is wrong.', 'empty');
  await countUse(env, `ip:${reporter}`, 'report', 10, 'You have sent many reports today. Try again tomorrow.');
  await countUse(env, 'everyone', 'report', 1000, 'We can’t take reports here right now. Write to us instead; the address is on the About page.');

  const secret = secretIn(reference);
  const transferId = known || (secret ? (await env.DB.prepare('SELECT transfer_id FROM share_recipients WHERE token_hash = ?').bind(await keyed(env, 'invitation', secret)).first<{ transfer_id: string }>())?.transfer_id : '') || '';
  // The same person reporting the same thing again adds to the first report.
  const before = transferId ? await env.DB.prepare('SELECT id, number FROM abuse_cases WHERE transfer_id = ?1 AND reporter = ?2 AND category = ?3 AND settled_at = 0 AND created_at > ?4').bind(transferId, reporter, category, Date.now() - 24 * HOUR).first<{ id: string; number: string }>() : null;
  if (before) {
    await env.DB.prepare('UPDATE abuse_cases SET repeats = repeats + 1, updated_at = ?2 WHERE id = ?1').bind(before.id, Date.now()).run();
    return answer(before.number);
  }
  const number = newNumber();
  const steps = await opening(env, { source: 'report', category, transferId, details, reporter }, number);
  await env.DB.batch(steps);
  const made = await env.DB.prepare('SELECT id FROM abuse_cases WHERE number = ?').bind(number).first<{ id: string }>();
  ctx.waitUntil(kick(env, [taskId('notice', `${made!.id}:case`)]));
  return answer(number);
}

const acted = async (env: Env, caseId: string, actor: string, action: string, reason = '') => {
  const id = crypto.randomUUID();
  return env.DB.prepare('INSERT INTO abuse_actions (id, case_id, actor, action, reason, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(id, caseId, actor, action, reason ? await seal(env, `action:${id}`, reason) : '', Date.now());
};

async function appealed(env: Env, ctx: ExecutionContext, caseId: string, actor: 'sender' | 'reporter', text: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(`UPDATE abuse_cases SET state = 'appealed', settled_at = 0, updated_at = ?2, due_at = ?3 WHERE id = ?1`).bind(caseId, Date.now(), Date.now() + 72 * HOUR),
    await acted(env, caseId, actor, 'appeal', text), task(env, 'notice', `${caseId}:case`),
  ]);
  ctx.waitUntil(kick(env, [taskId('notice', `${caseId}:case`)]));
}
/** The sender disagrees with a file being blocked, held or removed. */
export async function appeal(request: Request, env: Env, ctx: ExecutionContext, user: User, transferId: string): Promise<Response> {
  const text = tidy((await readJson(request)).text, 2000);
  if (!text) throw new ApiError(400, 'Say why you think this is wrong.', 'empty');
  const about = await env.DB.prepare(`SELECT c.id FROM abuse_cases c JOIN share_transfers t ON t.id = c.transfer_id WHERE t.id = ?1 AND t.user_id = ?2 AND (c.id = t.held_by OR (t.closed_why IN ('detected', 'removed') AND (c.source = 'scanner' OR c.state = 'removed'))) ORDER BY c.created_at DESC`).bind(transferId, user.id).first<{ id: string }>();
  if (!about) throw new ApiError(404, 'There is nothing to review here.', 'not_found');
  await countUse(env, user.id, 'appeal', 5, 'You have asked for many reviews today. Try again tomorrow.');
  await appealed(env, ctx, about.id, 'sender', text);
  return json({ ok: true });
}

/* ---- staff ---- */

const COLUMNS = 'c.id, c.number, c.source, c.category, c.severity, c.state, c.transfer_id, c.assigned_to, c.repeats, c.created_at, c.updated_at, c.due_at, c.settled_at';
export async function listCases(env: Env, all: boolean): Promise<Response> {
  const { results } = await env.DB.prepare(`SELECT ${COLUMNS}, (SELECT email FROM "user" WHERE id = c.assigned_to) AS assignee FROM abuse_cases c ${all ? '' : 'WHERE c.settled_at = 0'} ORDER BY (c.settled_at != 0), c.severity, c.due_at LIMIT 200`).all<Case & { assignee: string | null }>();
  return json({ now: Date.now(), cases: results.map((c) => ({ id: c.id, number: c.number, source: c.source, category: c.category, severity: c.severity, state: c.state, matched: Boolean(c.transfer_id), assignee: c.assignee, repeats: c.repeats, created: c.created_at, due: c.due_at, settled: c.settled_at })) });
}

const load = async (env: Env, id: string) => {
  const c = await env.DB.prepare('SELECT * FROM abuse_cases WHERE id = ?').bind(id).first<Case>();
  if (!c) throw new ApiError(404, 'That report is no longer here.', 'not_found');
  return c;
};
export async function showCase(env: Env, id: string): Promise<Response> {
  const c = await load(env, id);
  const details = c.details ? JSON.parse(await unseal(env, sealedFor(c.id), c.details).catch(() => '{"text":"(This can no longer be read.)"}')) as Record<string, string> : {};
  const [transfer, { results: files }, { results: actions }, sender] = await Promise.all([
    env.DB.prepare('SELECT state, files, bytes, created_at, finished_at, expires_at, held_by, closed_at, closed_why, purged_at, (SELECT COUNT(*) FROM share_recipients r WHERE r.transfer_id = t.id AND r.state != \'removed\') AS people, (SELECT COUNT(*) FROM share_downloads d WHERE d.transfer_id = t.id) AS downloads FROM share_transfers t WHERE id = ?').bind(c.transfer_id).first<Record<string, number | string>>(),
    env.DB.prepare('SELECT ext, size, state, reason, engine, signatures, checked_at FROM share_objects WHERE transfer_id = ? ORDER BY position').bind(c.transfer_id).all(),
    env.DB.prepare('SELECT a.id, a.actor, a.action, a.reason, a.at, (SELECT email FROM "user" WHERE id = a.actor) AS who FROM abuse_actions a WHERE a.case_id = ? ORDER BY a.at').bind(id).all<{ id: string; actor: string; action: string; reason: string; at: number; who: string | null }>(),
    env.DB.prepare('SELECT u.email, u.suspended, (SELECT COUNT(*) FROM abuse_cases x WHERE x.sender_id = u.id) AS cases FROM "user" u WHERE u.id = ?').bind(c.sender_id).first<{ email: string; suspended: number; cases: number }>(),
  ]);
  return json({
    id: c.id, number: c.number, source: c.source, category: c.category, severity: c.severity, state: c.state, created: c.created_at, due: c.due_at, settled: c.settled_at, repeats: c.repeats, details,
    transfer: transfer && { state: transfer.state, files, bytes: transfer.bytes, people: transfer.people, downloads: transfer.downloads, created: transfer.created_at, expires: transfer.expires_at, held: Boolean(transfer.held_by), closed: transfer.closed_at, why: transfer.closed_why, purged: transfer.purged_at },
    sender: sender && { email: sender.email, suspended: Boolean(sender.suspended), cases: sender.cases },
    actions: await Promise.all(actions.map(async (a) => ({ who: a.who ?? a.actor, action: a.action, at: a.at, reason: a.reason ? await unseal(env, `action:${a.id}`, a.reason).catch(() => '') : '' }))),
  });
}

/** Files of a held transfer are only given free after a new, clean check; `release` still refuses what has ended meanwhile. */
const ACTIONS = ['assign', 'hold', 'restore', 'remove', 'suspend', 'resolve', 'reopen'] as const;
type Action = typeof ACTIONS[number];
/** These need a recent sign-in and a code from the inbox. Putting something on hold does not, because it may have to be quick. */
const SERIOUS: Action[] = ['restore', 'remove', 'suspend'];
/** A password alone is not enough to decide about other people's files. A code counts for a quarter of an hour, in this sign-in only. */
async function provenStaff(env: Env, ctx: ExecutionContext, staff: User, session: string, given: string): Promise<void> {
  const proven = () => env.DB.prepare(`SELECT 1 FROM share_codes WHERE kind = 'staff' AND subject = ?1 AND session_id = ?2 AND state = 'used' AND created_at > ?3`).bind(staff.id, session, Date.now() - OPEN_MS).first();
  if (await proven()) return;
  if (given) {
    await countUse(env, staff.id, 'share-staff-wrong', 20, 'Too many wrong codes today. Try again tomorrow.');
    if (await tryCode(env, 'staff', staff.id, session, given, CODE_TRIES) === 'right') { await returnUse(env, staff.id, 'share-staff-wrong'); return; }
    await note(env, 'staff_code_wrong', 'staff', '', staff.id);
    throw new ApiError(403, 'That code is not right, or it is no longer valid. Check it, or ask for a new one.', 'bad_code');
  }
  const made = await askCode(env, 'staff', staff.id, session, CODES_HOURLY, CODE_WAIT_MS);
  if (made) ctx.waitUntil(kick(env, [taskId('code', made)]));
  throw new ApiError(401, made ? 'We sent a code to your email. Enter it to go on.' : 'A code was sent a short while ago. Look in your inbox, or wait a minute for a new one.', 'staff_code');
}
export async function actOnCase(request: Request, env: Env, ctx: ExecutionContext, staff: User, id: string, suspend: (userId: string) => Promise<void>): Promise<Response> {
  const input = await readJson(request);
  const action = ACTIONS.find((a) => a === input.action);
  const reason = tidy(input.reason, 500);
  if (!action) throw new ApiError(400, 'Choose what to do.', 'bad_action');
  const session = SERIOUS.includes(action) ? await requireFresh(request, env) : '';
  if (action !== 'assign' && reason.length < 3) throw new ApiError(400, 'Write down why.', 'no_reason');
  const c = await load(env, id);
  if (session) await provenStaff(env, ctx, staff, session, str(input.code).replace(/\D/g, ''));
  const now = Date.now();
  const to = (state: string, settled = 0) => env.DB.prepare('UPDATE abuse_cases SET state = ?2, settled_at = ?3, updated_at = ?4, assigned_to = CASE WHEN assigned_to = \'\' THEN ?5 ELSE assigned_to END WHERE id = ?1').bind(c.id, state, settled, now, staff.id);
  const record = await acted(env, c.id, staff.id, action, reason);
  const logged = event(env, 'case_action', 'staff', c.transfer_id || c.id, staff.id, action);
  const needsTransfer = () => { if (!c.transfer_id) throw new ApiError(409, 'This report does not match a transfer.', 'no_transfer'); };
  const done = () => showCase(env, id);

  if (action === 'assign') { await env.DB.batch([env.DB.prepare(`UPDATE abuse_cases SET assigned_to = ?2, state = CASE WHEN state = 'new' THEN 'open' ELSE state END, updated_at = ?3 WHERE id = ?1`).bind(c.id, staff.id, now), record, logged]); return done(); }
  if (action === 'resolve') { await env.DB.batch([to('resolved', now), record, logged]); return done(); }
  if (action === 'reopen') { await env.DB.batch([to('open'), record, logged]); return done(); }
  if (action === 'suspend') {
    if (!c.sender_id) throw new ApiError(409, 'This report does not match an account.', 'no_sender');
    await suspend(c.sender_id); // refuses administrators and the person doing it
    await env.DB.batch([to('open'), record, logged]);
    return done();
  }
  needsTransfer();
  if (action === 'hold') {
    const [held] = await env.DB.batch([
      env.DB.prepare(`UPDATE share_transfers SET held_by = ?2, touched_at = ?3 WHERE id = ?1 AND closed_at = 0 AND held_by = ''`).bind(c.transfer_id, c.id, now),
      env.DB.prepare(`UPDATE share_sessions SET state = 'ended' WHERE transfer_id = ? AND state = 'live'`).bind(c.transfer_id),
      to('held'), record, logged, event(env, 'held', 'staff', c.transfer_id, staff.id),
    ]);
    if (!held.meta.changes) { const t = await env.DB.prepare('SELECT closed_at FROM share_transfers WHERE id = ?').bind(c.transfer_id).first<{ closed_at: number }>(); if (!t || t.closed_at) throw new ApiError(409, 'This transfer has already ended.', 'ended'); }
    return done();
  }
  if (action === 'remove') {
    await closeTransfer(env, c.transfer_id, 'removed', 'staff', { actor: staff.id, also: [to('removed', now), record, logged] });
    return done();
  }
  // restore: only what is still open, and only by way of a new check of every file.
  const t = await env.DB.prepare('SELECT state, closed_at, expires_at, held_by FROM share_transfers WHERE id = ?').bind(c.transfer_id).first<{ state: string; closed_at: number; expires_at: number; held_by: string }>();
  if (!t || t.closed_at || t.expires_at <= now) throw new ApiError(409, 'This transfer has ended, so it cannot be restored.', 'ended');
  if (!same(t.held_by, c.id)) throw new ApiError(409, t.held_by ? 'Another report holds this transfer.' : 'This transfer is not on hold.', 'not_held');
  if (t.state === 'uploading') { await env.DB.batch([env.DB.prepare(`UPDATE share_transfers SET held_by = '' WHERE id = ?1 AND held_by = ?2 AND closed_at = 0`).bind(c.transfer_id, c.id), to('open'), record, logged]); return done(); }
  await env.DB.batch([
    env.DB.prepare(`UPDATE share_transfers SET held_by = '', state = 'checking', touched_at = ?3 WHERE id = ?1 AND held_by = ?2 AND closed_at = 0 AND expires_at > ?3`).bind(c.transfer_id, c.id, now),
    env.DB.prepare(`UPDATE share_objects SET state = 'pending', scan_id = '' WHERE transfer_id = ?1 AND state IN ('clean', 'pending', 'failed', 'timeout') AND EXISTS (SELECT 1 FROM share_transfers WHERE id = ?1 AND state = 'checking' AND held_by = '' AND closed_at = 0)`).bind(c.transfer_id),
    tasksFor(env, 'scan', `SELECT o.id AS ref FROM share_objects o JOIN share_transfers t ON t.id = o.transfer_id WHERE t.id = ?4 AND t.state = 'checking' AND t.closed_at = 0 AND o.state = 'pending'`, c.transfer_id),
    to('open'), record, logged, eventIf(env, 'EXISTS (SELECT 1 FROM share_transfers WHERE id = ?8 AND held_by = \'\')', [c.transfer_id], 'hold_ended', 'staff', c.transfer_id, staff.id),
  ]);
  const { results } = await env.DB.prepare(`SELECT id FROM share_objects WHERE transfer_id = ? AND state = 'pending'`).bind(c.transfer_id).all<{ id: string }>();
  ctx.waitUntil(kick(env, results.map((o) => taskId('scan', o.id))));
  if (!results.length) await release(env, c.transfer_id);
  return done();
}
