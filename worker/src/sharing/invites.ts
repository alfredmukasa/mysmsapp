/** Tasks that send emails: invitations, codes and notices. Links and codes are made here, just before they are sent, and are stored nowhere. */
import { ApiError, log } from '../http.ts';
import { maintenanceOn, serviceOn } from '../settings.ts';
import { sharingOffered } from '../plan.ts';
import { event, note } from './events.ts';
import { keyed, random, same, secret } from './keys.ts';
import { letters, post, tellStaff } from './letters.ts';
import { adminList, mayStillSend } from './scan.ts';
import { CODE_DIGITS, CODE_MS } from './rules.ts';
import type { Outcome, Task } from './tasks.ts';

/** Switched off or paused, nothing can be sent or opened. Ending, deleting and reporting always work. */
export const sharingNow = (env: Env) => sharingOffered(env) && serviceOn(env, 'SHARING') && !maintenanceOn(env);
/** The condition under which people may be invited to transfer `t`, or open it. ?a is the time. */
export const openTransferIs = (a: number) => `t.state = 'ready' AND t.closed_at = 0 AND t.held_by = '' AND t.expires_at > ?${a}`;
const PAUSED: Outcome = { wait: 'switched_off', ms: 10 * 60_000 };
const fullToday = (e: unknown) => e instanceof ApiError && e.code === 'quota';

/** Whether this address wants nothing from this sender, or from anybody. */
export const refuses = async (env: Env, hash: string, senderId: string) =>
  Boolean(await env.DB.prepare(`SELECT 1 FROM share_refusals WHERE address_hash = ?1 AND sender_id IN ('', ?2)`).bind(hash, senderId).first());

/** Task: one invitation to one person. Sending again makes a new link, and the one from before stops working. */
export async function invite(env: Env, _ctx: ExecutionContext, t: Task): Promise<Outcome> {
  if (!sharingNow(env)) return PAUSED;
  const now = Date.now();
  const r = await env.DB.prepare(
    `SELECT r.email, r.address_hash, r.turn, t.id AS transfer_id, t.user_id, t.files, t.expires_at, (SELECT email FROM "user" WHERE id = t.user_id) AS sender
     FROM share_recipients r JOIN share_transfers t ON t.id = r.transfer_id WHERE r.id = ?1 AND r.state != 'removed' AND ${openTransferIs(2)} AND ${mayStillSend('t.user_id', 2, 3)}`,
  ).bind(t.ref, now, adminList(env)).first<{ email: string; address_hash: string; turn: number; transfer_id: string; user_id: string; files: number; expires_at: number; sender: string }>();
  if (!r) return 'done'; // ended, removed, held, or the sender may no longer share
  const undelivered = (code: string) => env.DB.batch([env.DB.prepare(`UPDATE share_recipients SET state = 'undelivered' WHERE id = ?1 AND state != 'removed'`).bind(t.ref), event(env, 'invite_failed', 'system', r.transfer_id, t.ref, code)]);
  if (await refuses(env, r.address_hash, r.user_id)) { await undelivered('refused'); return 'done'; }
  const token = secret();
  const [made] = await env.DB.batch([
    env.DB.prepare(`UPDATE share_recipients SET token_hash = ?3, turn = turn + 1, state = 'invited', invited_at = ?4 WHERE id = ?1 AND turn = ?2 AND state != 'removed'`).bind(t.ref, r.turn, await keyed(env, 'invitation', token), now),
    env.DB.prepare(`UPDATE share_sessions SET state = 'ended' WHERE recipient_id = ?1 AND state = 'live'`).bind(t.ref),
    env.DB.prepare(`UPDATE share_codes SET state = 'void', mac = '' WHERE subject = ?1 AND state IN ('asked', 'sent')`).bind(t.ref),
  ]);
  if (!made.meta.changes) return 'done';
  try { await post(env, 'invitation', r.email, letters.invitation(r.sender, r.files, r.expires_at, `${env.PUBLIC_ORIGIN || 'http://localhost'}/d#${token}`)); } catch (e) {
    log('share.invite_failed', { code: String((e as { code?: string }).code ?? 'error') });
    if (fullToday(e)) { await undelivered('limit'); return 'done'; }
    return { retry: 'mail' };
  }
  await note(env, 'invited', 'system', r.transfer_id, t.ref);
  return 'done';
}
export async function inviteGaveUp(env: Env, t: Task): Promise<void> {
  await env.DB.prepare(`UPDATE share_recipients SET state = 'undelivered' WHERE id = ?1 AND state != 'removed'`).bind(t.ref).run();
}

/** To open files, to show that a sender's address is theirs, and for decisions of staff that need more than a password. */
export type CodeKind = 'open' | 'sender' | 'staff';
/** What a code is good for is part of what is stored about it, so it works nowhere else. */
export const codeMac = (env: Env, c: { id: string; kind: string; subject: string; session_id: string }, code: string) => keyed(env, 'code', [c.id, c.kind, c.subject, c.session_id, code].join('|'));

/** Task: make a code and send it, only ever to the address that was invited (or to the account's own). */
export async function sendCode(env: Env, _ctx: ExecutionContext, t: Task): Promise<Outcome> {
  const now = Date.now();
  const c = await env.DB.prepare(`SELECT id, kind, subject, session_id, created_at FROM share_codes WHERE id = ?1 AND state IN ('asked', 'sent')`).bind(t.ref).first<{ id: string; kind: CodeKind; subject: string; session_id: string; created_at: number }>();
  if (!c || c.created_at < now - 5 * 60_000) return 'done'; // replaced, or too late to be of use
  let to: string | undefined;
  let until = now + CODE_MS;
  let about = '';
  if (c.kind === 'open') {
    if (!sharingNow(env)) return 'done';
    const r = await env.DB.prepare(
      `SELECT r.email, r.address_hash, t.id AS transfer_id, t.expires_at FROM share_recipients r JOIN share_transfers t ON t.id = r.transfer_id JOIN share_sessions s ON s.id = ?3 AND s.recipient_id = r.id AND s.turn = r.turn AND s.state = 'live'
       WHERE r.id = ?1 AND r.state = 'invited' AND ${openTransferIs(2)} AND COALESCE((SELECT suspended FROM "user" WHERE id = t.user_id), 1) = 0`,
    ).bind(c.subject, now, c.session_id).first<{ email: string; address_hash: string; transfer_id: string; expires_at: number }>();
    if (!r || await env.DB.prepare(`SELECT 1 FROM share_refusals WHERE address_hash = ?1 AND sender_id = ''`).bind(r.address_hash).first()) return 'done';
    to = r.email; until = Math.min(until, r.expires_at); about = r.transfer_id;
  } else to = (await env.DB.prepare('SELECT email FROM "user" WHERE id = ? AND COALESCE(suspended, 0) = 0').bind(c.subject).first<{ email: string }>())?.email;
  if (!to) return 'done';
  const code = random('0123456789', CODE_DIGITS);
  const made = await env.DB.prepare(`UPDATE share_codes SET mac = ?2, state = 'sent', tries = 0, expires_at = ?3 WHERE id = ?1 AND state IN ('asked', 'sent')`).bind(c.id, await codeMac(env, c, code), until).run();
  if (!made.meta.changes) return 'done';
  try { await post(env, 'code', to, c.kind === 'open' ? letters.code(code) : letters[c.kind](code)); } catch (e) { return fullToday(e) ? { dead: 'limit' } : { retry: 'mail' }; }
  await note(env, 'code_sent', 'system', about, c.subject);
  return 'done';
}

/** Task: a short email about something that happened. */
export async function notice(env: Env, _ctx: ExecutionContext, t: Task): Promise<Outcome> {
  const [id, what] = t.ref.split(':');
  if (what === 'case') {
    const c = await env.DB.prepare('SELECT number, severity FROM abuse_cases WHERE id = ? AND settled_at = 0').bind(id).first<{ number: string; severity: number }>();
    if (!c) return 'done';
    const url = `${env.PUBLIC_ORIGIN}/settings/reports`;
    try { await tellStaff(env, c.severity === 1 ? letters.urgent(c.number, url) : letters.report(c.number, url), c.severity === 1); } catch (e) { return fullToday(e) ? { dead: 'limit' } : { retry: 'mail' }; }
    return 'done';
  }
  const sender = await env.DB.prepare('SELECT u.email FROM share_transfers t JOIN "user" u ON u.id = t.user_id WHERE t.id = ? AND COALESCE(u.suspended, 0) = 0').bind(id).first<{ email: string }>();
  const letter = { blocked: letters.blocked, declined: letters.declined, unchecked: letters.unchecked, downloaded: letters.downloaded }[what];
  if (!sender || !letter) return 'done';
  try { await post(env, 'notice', sender.email, letter(`${env.PUBLIC_ORIGIN || 'http://localhost'}/share`)); } catch (e) { return fullToday(e) ? { dead: 'limit' } : { retry: 'mail' }; }
  return 'done';
}

/** Ask for a code. At most one a minute and a few an hour for one person, over all browsers, counted in the same step. */
export async function askCode(env: Env, kind: CodeKind, subject: string, sessionId: string, perHour: number, waitMs: number): Promise<string | null> {
  const id = crypto.randomUUID();
  const now = Date.now();
  const [made] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO share_codes (id, kind, subject, session_id, state, created_at, expires_at) SELECT ?1, ?2, ?3, ?4, 'asked', ?5, ?6
       WHERE (SELECT COUNT(*) FROM share_codes WHERE subject = ?3 AND created_at > ?7) < ?8 AND NOT EXISTS (SELECT 1 FROM share_codes WHERE subject = ?3 AND created_at > ?9)`,
    ).bind(id, kind, subject, sessionId, now, now + CODE_MS, now - 60 * 60_000, perHour, now - waitMs),
    env.DB.prepare(`UPDATE share_codes SET state = 'void', mac = '' WHERE subject = ?1 AND id != ?2 AND state IN ('asked', 'sent') AND EXISTS (SELECT 1 FROM share_codes WHERE id = ?2)`).bind(subject, id),
    env.DB.prepare(`INSERT INTO share_tasks (id, kind, ref, state, run_at, created_at, updated_at) SELECT 'code:' || ?1, 'code', ?1, 'queued', ?2, ?2, ?2 WHERE EXISTS (SELECT 1 FROM share_codes WHERE id = ?1)`).bind(id, now),
  ]);
  return made.meta.changes ? id : null;
}

/** Try a code. The try is counted before it is compared, and a right code is used up by exactly one request. */
export async function tryCode(env: Env, kind: CodeKind, subject: string, sessionId: string, given: string, tries: number): Promise<'right' | 'wrong' | 'none'> {
  const c = await env.DB.prepare(
    `UPDATE share_codes SET tries = tries + 1 WHERE id = (SELECT id FROM share_codes WHERE kind = ?1 AND subject = ?2 AND session_id = ?3 ORDER BY created_at DESC LIMIT 1) AND state = 'sent' AND mac != '' AND expires_at > ?4 AND tries < ?5 RETURNING id, kind, subject, session_id, mac`,
  ).bind(kind, subject, sessionId, Date.now(), tries).first<{ id: string; kind: string; subject: string; session_id: string; mac: string }>();
  if (!c) return 'none';
  if (!same(c.mac, await codeMac(env, c, given))) return 'wrong';
  const used = await env.DB.prepare(`UPDATE share_codes SET state = 'used', mac = '' WHERE id = ?1 AND state = 'sent' RETURNING id`).bind(c.id).first();
  return used ? 'right' : 'none';
}
