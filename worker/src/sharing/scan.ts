/**
 * From "every file arrived" to "people may be invited". A file is released only when the scanner read exactly the
 * bytes that are stored, to the end, and found nothing; everything else keeps it closed. There is no way to mark a
 * file as clean by hand.
 *
 *   pending ──▶ scanning ──▶ clean ─────────────▶ (all clean) transfer is ready, invitations go out
 *      ▲            │  ├───▶ detected ──────────▶ transfer is closed, its files are deleted, a case is opened
 *      └─ again ◀───┤  ├───▶ unsupported, skipped ▶ transfer is closed, its files are deleted
 *                   └──┴───▶ failed, timeout ───▶ unchecked: the sender may try again for a day
 */
import { int, log } from '../http.ts';
import { isAdmin } from '../auth.ts';
import { opening } from './cases.ts';
import { event, eventIf, note } from './events.ts';
import { approvedKey, closeTransfer, waitingKey } from './remove.ts';
import { limitsOf } from './rules.ts';
import { extend, kick, settle as settleTask, task, taskId, tasksFor, type Outcome, type Task } from './tasks.ts';

export type Verdict = 'clean' | 'detected' | 'unsupported' | 'skipped' | 'failed' | 'timeout';
/** One check of one stored object. `etag` and `version` say which bytes. */
export type Work = { scan: string; object: string; transfer: string; bucket: 'QUARANTINE' | 'APPROVED'; key: string; etag: string; version: string; size: number; ext: string; task: string; attempt: number };
export type Report = { scan: string; object: string; bytes: number; sha256: string; verdict: Verdict; reason: string; engine: string; signatures: number; ms: number };
export type Started = 'started' | 'busy' | 'gone' | { down: string };

type Row = { id: string; transfer_id: string; size: number; ext: string; state: string; etag: string; version: string; scan_id: string; sha256: string; approved_key: string; approved_etag: string; closed_at: number; expires_at: number };
const rowOf = (env: Env, id: string) => env.DB.prepare('SELECT o.*, t.closed_at, t.expires_at FROM share_objects o JOIN share_transfers t ON t.id = o.transfer_id WHERE o.id = ?').bind(id).first<Row>();
const OPEN = 'EXISTS (SELECT 1 FROM share_transfers t WHERE t.id = share_objects.transfer_id AND t.closed_at = 0 AND t.expires_at > ?2)';

/** Whether somebody may send files right now, as a condition on `who`, a column with the id of an account. ?a is the time, ?b the administrators. */
export const mayStillSend = (who: string, a: number, b: number) =>
  `EXISTS (SELECT 1 FROM "user" u LEFT JOIN subscriptions s ON s.user_id = u.id WHERE u.id = ${who} AND COALESCE(u.suspended, 0) = 0 AND u.emailVerified = 1
     AND ((s.tier = 'premium' AND s.paid_until > ?${a}) OR INSTR(?${b}, ',' || LOWER(u.email) || ',') > 0))`;
export const adminList = (env: Env) => `,${env.ADMIN_EMAILS.toLowerCase().split(',').map((x) => x.trim()).filter((x) => x && isAdmin(env, x)).join(',')},`;

const scanners = (env: Env) => Math.max(1, int(env.SCANNER_SLOTS, 1));
type Scanner = { scan: (work: Work) => Promise<Started> };

/** Task: give one file to a scanner. The scanner's keeper (scanner.ts) reports back through `settleScan`. */
export async function startScan(env: Env, ctx: ExecutionContext, t: Task): Promise<Outcome> {
  const o = await rowOf(env, t.ref);
  if (!o || o.closed_at || o.expires_at <= Date.now() || !['pending', 'scanning'].includes(o.state)) return 'done';
  const scan = crypto.randomUUID();
  // From here on only this check may write a result. One that is still running for an earlier try is ignored.
  const mine = await env.DB.prepare(`UPDATE share_objects SET state = 'scanning', scan_id = ?3, scans = scans + 1 WHERE id = ?1 AND state IN ('pending', 'scanning') AND ${OPEN}`).bind(o.id, Date.now(), scan).run();
  if (!mine.meta.changes) return 'done';
  const again = Boolean(o.approved_key); // a file that was approved before, checked anew after a review
  const work: Work = { scan, object: o.id, transfer: o.transfer_id, bucket: again ? 'APPROVED' : 'QUARANTINE', key: again ? o.approved_key : waitingKey(o.transfer_id, o.id), etag: again ? o.approved_etag : o.etag, version: again ? '' : o.version, size: o.size, ext: o.ext, task: t.id, attempt: t.attempts };
  const back = () => env.DB.prepare(`UPDATE share_objects SET state = 'pending' WHERE id = ?1 AND scan_id = ?2 AND state = 'scanning'`).bind(o.id, scan).run();
  let down = '';
  for (let i = 0; i < scanners(env); i += 1) {
    let answer: Started;
    try { answer = await (ctx.exports.Scanner.getByName(`scan-${i}`) as unknown as Scanner).scan(work); } catch { answer = { down: 'no_answer' }; }
    if (answer === 'started') { await note(env, 'scan_started', 'system', o.transfer_id, o.id); return 'handed-over'; }
    if (answer === 'gone') { await back(); return { dead: 'object_changed' }; }
    if (answer !== 'busy') down = answer.down;
  }
  await back();
  return down ? { retry: down } : { wait: 'busy', ms: 20_000 };
}

/** What the scanner says is only used when it is complete, and about the check that is running now. */
export function readReport(value: unknown): Report | null {
  const r = value as Report;
  const whole = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  if (!r || typeof r !== 'object' || typeof r.scan !== 'string' || typeof r.object !== 'string' || !['clean', 'detected', 'unsupported', 'skipped', 'failed', 'timeout'].includes(r.verdict)) return null;
  if (!whole(r.bytes) || !whole(r.signatures) || !whole(r.ms) || typeof r.sha256 !== 'string' || typeof r.reason !== 'string' || typeof r.engine !== 'string') return null;
  return { scan: r.scan, object: r.object, bytes: r.bytes, sha256: r.sha256, verdict: r.verdict, reason: r.reason.replace(/[^\w.:-]/g, '_').slice(0, 60), engine: r.engine.replace(/[^\w./ -]/g, '').slice(0, 40), signatures: r.signatures, ms: r.ms };
}

/** A check has ended, one way or another. */
export async function settleScan(env: Env, work: Work, answer: unknown): Promise<void> {
  const t = { id: work.task, kind: 'scan' as const, ref: work.object, attempts: work.attempt };
  const done = (outcome: Exclude<Outcome, 'handed-over'>) => settleTask(env, t, outcome);
  const ignore = async (code: string) => { log('scan.ignored', { code }); await note(env, 'scan_ignored', 'system', work.transfer, work.object, code); await done('done'); };
  const o = await rowOf(env, work.object);
  if (!o || o.scan_id !== work.scan || o.state !== 'scanning') return ignore('late');
  // Deleted, revoked or ended while it was being checked: the result changes nothing.
  if (o.closed_at || o.expires_at <= Date.now()) return ignore('closed');

  const r = readReport(answer);
  let verdict: Verdict = r?.verdict ?? 'failed';
  let reason = r ? r.reason : 'bad_report';
  if (r && (r.scan !== work.scan || r.object !== work.object)) { verdict = 'failed'; reason = 'wrong_object'; }
  else if (r?.verdict === 'clean') {
    // "Clean" has to be earned: every byte was read, and the signatures were recent.
    if (r.bytes !== o.size || !/^[0-9a-f]{64}$/.test(r.sha256)) { verdict = 'failed'; reason = 'not_whole'; }
    else if (o.sha256 && o.approved_key && o.sha256 !== r.sha256) { verdict = 'failed'; reason = 'hash_changed'; }
    else if (!(Date.now() - r.signatures < limitsOf(env).staleMs)) { verdict = 'failed'; reason = 'old_signatures'; }
  }

  if (verdict === 'clean') {
    await extend(env, t.id, t.attempts, 15 * 60_000); // copying a large file takes a while
    const problem = await approve(env, o, work, r!);
    if (problem === 'closed') return ignore('closed');
    if (problem) { verdict = 'failed'; reason = problem; } else { await done('done'); await release(env, o.transfer_id); return undefined; }
  }

  if (verdict === 'detected') {
    await done('done');
    const mine = 'EXISTS (SELECT 1 FROM share_objects WHERE id = ?8 AND scan_id = ?9 AND state = \'detected\')';
    await closeTransfer(env, o.transfer_id, 'detected', 'system', { also: [
      env.DB.prepare(`UPDATE share_objects SET state = 'detected', reason = ?3, engine = ?4, signatures = ?5, scan_ms = ?6, checked_at = ?7 WHERE id = ?1 AND scan_id = ?2 AND state = 'scanning'`).bind(o.id, work.scan, reason || 'found', r!.engine, r!.signatures, r!.ms, Date.now()),
      eventIf(env, mine, [o.id, work.scan], 'scan_detected', 'system', o.transfer_id, o.id),
      ...await opening(env, { source: 'scanner', category: 'malware', transferId: o.transfer_id }),
      task(env, 'notice', `${o.transfer_id}:blocked`),
    ] });
    await kick(env, [taskId('notice', `${o.transfer_id}:blocked`)]);
    return undefined;
  }
  if (verdict === 'unsupported' || verdict === 'skipped') {
    await done('done');
    await closeTransfer(env, o.transfer_id, 'unsupported', 'system', { also: [
      env.DB.prepare(`UPDATE share_objects SET state = ?3, reason = ?4, engine = ?5, signatures = ?6, checked_at = ?7 WHERE id = ?1 AND scan_id = ?2 AND state = 'scanning'`).bind(o.id, work.scan, verdict, reason || 'unsupported', r!.engine, r!.signatures, Date.now()),
      event(env, 'scan_declined', 'system', o.transfer_id, o.id, reason),
      task(env, 'notice', `${o.transfer_id}:declined`),
    ] });
    await kick(env, [taskId('notice', `${o.transfer_id}:declined`)]);
    return undefined;
  }
  // Something went wrong with the check itself. It is tried again a few times, and nothing opens meanwhile.
  await env.DB.prepare(`UPDATE share_objects SET state = 'pending', reason = ?3 WHERE id = ?1 AND scan_id = ?2 AND state = 'scanning'`).bind(o.id, work.scan, `${verdict}:${reason}`.slice(0, 60)).run();
  if ((await done(reason === 'object_changed' ? { dead: reason } : { retry: `${verdict}:${reason}` })) === 'dead') await scanGaveUp(env, t, `${verdict}:${reason}`);
  return undefined;
}

/** The last try failed. The files stay closed, and the sender hears about it. */
export async function scanGaveUp(env: Env, t: { ref: string }, code: string): Promise<void> {
  const state = code.startsWith('timeout') ? 'timeout' : 'failed';
  const o = await rowOf(env, t.ref);
  if (!o || o.closed_at) return;
  await env.DB.batch([
    env.DB.prepare(`UPDATE share_objects SET state = ?2, reason = ?3, scan_id = '' WHERE id = ?1 AND state IN ('pending', 'scanning')`).bind(o.id, state, code.slice(0, 60)),
    env.DB.prepare(`UPDATE share_transfers SET state = 'unchecked', touched_at = ?2 WHERE id = ?1 AND state = 'checking' AND closed_at = 0`).bind(o.transfer_id, Date.now()),
    event(env, 'scan_failed', 'system', o.transfer_id, o.id, code),
    task(env, 'notice', `${o.transfer_id}:unchecked`),
  ]);
  await kick(env, [taskId('notice', `${o.transfer_id}:unchecked`)]);
}

/** Copy exactly the bytes that were checked to where downloads come from. Storage itself compares the hash while it writes. */
async function approve(env: Env, o: Row, work: Work, r: Report): Promise<string> {
  const now = () => Date.now();
  const clean = (key: string, etag: string) => env.DB.prepare(
    `UPDATE share_objects SET state = 'clean', reason = '', sha256 = ?4, engine = ?5, signatures = ?6, scan_ms = ?7, checked_at = ?2, approved_key = ?8, approved_etag = ?9 WHERE id = ?1 AND scan_id = ?3 AND state = 'scanning' AND ${OPEN}`,
  ).bind(o.id, now(), work.scan, r.sha256, r.engine, r.signatures, r.ms, key, etag);
  const log2 = (code = '') => event(env, 'scan_clean', 'system', o.transfer_id, o.id, code);
  if (o.approved_key) { // checked anew where it already is
    const [done] = await env.DB.batch([clean(o.approved_key, o.approved_etag), log2('again')]);
    return done.meta.changes ? '' : 'closed';
  }
  const source = await env.QUARANTINE.get(work.key, { onlyIf: { etagMatches: work.etag } });
  if (!source || !('body' in source) || source.version !== work.version || source.size !== o.size) return 'object_changed';
  const key = approvedKey(o.transfer_id, o.id, work.scan);
  let stored: R2Object | null;
  try {
    stored = await env.APPROVED.put(key, source.body, { sha256: r.sha256, onlyIf: new Headers({ 'if-none-match': '*' }), httpMetadata: { contentType: 'application/octet-stream' } });
  } catch { return 'copy_failed'; }
  stored ??= await env.APPROVED.head(key); // written by an earlier try of this same step
  if (!stored || stored.size !== o.size || !stored.checksums.sha256) return 'copy_failed';
  const [done] = await env.DB.batch([clean(key, stored.etag), log2()]);
  if (!done.meta.changes) { await env.APPROVED.delete(key); return 'closed'; }
  await env.QUARANTINE.delete(work.key);
  return '';
}

/** When every file is clean, and the sender may still send, the transfer is ready and everybody is invited. One step. */
export async function release(env: Env, transferId: string): Promise<boolean> {
  const now = Date.now();
  const [ready] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE share_transfers SET state = 'ready', touched_at = ?2 WHERE id = ?1 AND state IN ('checking', 'unchecked') AND closed_at = 0 AND held_by = '' AND expires_at > ?2
         AND files = (SELECT COUNT(*) FROM share_objects o WHERE o.transfer_id = share_transfers.id AND o.state = 'clean' AND o.approved_key != '')
         AND files = (SELECT COUNT(*) FROM share_objects o WHERE o.transfer_id = share_transfers.id)
         AND ${mayStillSend('share_transfers.user_id', 2, 3)}`,
    ).bind(transferId, now, adminList(env)),
    eventIf(env, `EXISTS (SELECT 1 FROM share_transfers WHERE id = ?8 AND state = 'ready' AND touched_at = ?9 AND closed_at = 0)`, [transferId, now], 'released', 'system', transferId),
    tasksFor(env, 'invite', `SELECT r.id AS ref FROM share_recipients r JOIN share_transfers t ON t.id = r.transfer_id WHERE t.id = ?4 AND t.state = 'ready' AND t.closed_at = 0 AND r.state = 'waiting'`, transferId),
  ]);
  if (ready.meta.changes) {
    const { results } = await env.DB.prepare(`SELECT id FROM share_recipients WHERE transfer_id = ? AND state = 'waiting'`).bind(transferId).all<{ id: string }>();
    await kick(env, results.map((x) => taskId('invite', x.id)));
    return true;
  }
  // Everything is clean but the plan ended meanwhile: what was not released yet stops here.
  const stuck = await env.DB.prepare(
    `SELECT 1 FROM share_transfers t WHERE id = ?1 AND state IN ('checking', 'unchecked') AND closed_at = 0 AND held_by = '' AND NOT EXISTS (SELECT 1 FROM share_objects o WHERE o.transfer_id = t.id AND o.state != 'clean') AND NOT ${mayStillSend('t.user_id', 2, 3)}`,
  ).bind(transferId, now, adminList(env)).first();
  if (stuck) await closeTransfer(env, transferId, 'plan', 'system');
  return false;
}
