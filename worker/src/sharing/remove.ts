/**
 * The end of a transfer. Closing it is one database step, after which nothing opens any more, whether or not the
 * files are gone yet. Deleting them is a task that is repeated until storage was found empty.
 */
import { log } from '../http.ts';
import { event, eventIf, note, type Role } from './events.ts';
import { CASES_MS, CHECK_MS, EVENTS_MS, REASON_MS, SHOWN_MS } from './rules.ts';
import { kick, task, taskId, tasksFor, type Outcome, type Task } from './tasks.ts';

export type Why = 'expired' | 'revoked' | 'deleted' | 'detected' | 'unsupported' | 'unchecked' | 'unfinished' | 'received' | 'plan' | 'removed' | 'account';
const BLOCKED: Why[] = ['detected', 'unsupported', 'removed'];

/** Files wait in one bucket until they are checked; only checked copies are in the other. */
export const waitingKey = (transferId: string, objectId: string) => `${transferId}/${objectId}`;
export const approvedKey = (transferId: string, objectId: string, scanId: string) => `${transferId}/${objectId}/${scanId}`;
/**
 * A note in storage that a transfer, or one person's access, is over. If the database is ever put back to an earlier
 * moment, it would say again that they are open; this note still says they are not. See access.ts.
 */
export const closedNote = (transferId: string, recipientId = '') => `closed/${transferId}${recipientId ? `/${recipientId}` : ''}`;
export async function writeNote(env: Env, transferId: string, recipientId = ''): Promise<void> {
  try { await env.APPROVED.put(closedNote(transferId, recipientId), ''); } catch { log('share.note_failed'); }
}

/** The statements that close a transfer, to go into one step with what caused it. Nothing happens to one that is closed already. */
export function closing(env: Env, id: string, why: Why, role: Role, { actor = '', purgeAt = Date.now() } = {}): D1PreparedStatement[] {
  const now = Date.now();
  const mine = 'EXISTS (SELECT 1 FROM share_transfers WHERE id = ?8 AND closed_at = 0)';
  return [
    eventIf(env, mine, [id], 'closed', role, id, actor, why),
    // An upload that never finished gives back what was set aside for it.
    env.DB.prepare(`UPDATE share_usage SET bytes = MAX(0, bytes - (SELECT bytes FROM share_transfers WHERE id = ?1))
      WHERE (who, period) IN (SELECT t.user_id, strftime('%Y-%m', t.created_at / 1000, 'unixepoch') FROM share_transfers t WHERE t.id = ?1 AND t.closed_at = 0 AND t.state = 'uploading'
        UNION SELECT 'everyone', strftime('%Y-%m-%d', t.created_at / 1000, 'unixepoch') FROM share_transfers t WHERE t.id = ?1 AND t.closed_at = 0 AND t.state = 'uploading')`).bind(id),
    env.DB.prepare(`UPDATE share_transfers SET closed_at = ?2, closed_why = ?3, purge_at = ?4, touched_at = ?2${BLOCKED.includes(why) ? `, state = 'blocked'` : ''} WHERE id = ?1 AND closed_at = 0`).bind(id, now, why, purgeAt),
    env.DB.prepare(`UPDATE share_sessions SET state = 'ended' WHERE transfer_id = ?1 AND state = 'live' AND EXISTS (SELECT 1 FROM share_transfers WHERE id = ?1 AND closed_at != 0)`).bind(id),
    env.DB.prepare(`UPDATE share_codes SET state = 'void', mac = '' WHERE state IN ('asked', 'sent') AND subject IN (SELECT r.id FROM share_recipients r JOIN share_transfers t ON t.id = r.transfer_id WHERE t.id = ?1 AND t.closed_at != 0)`).bind(id),
    task(env, 'purge', id, purgeAt),
  ];
}

/** Close it and start deleting. True when this call is the one that closed it. */
export async function closeTransfer(env: Env, id: string, why: Why, role: Role, options: { actor?: string; purgeAt?: number; also?: D1PreparedStatement[] } = {}): Promise<boolean> {
  const { also = [], ...rest } = options;
  const steps = closing(env, id, why, role, rest);
  const results = await env.DB.batch([...steps, ...also]);
  await writeNote(env, id);
  if ((rest.purgeAt ?? 0) <= Date.now()) await kick(env, [taskId('purge', id)]);
  const closed = results[2].meta.changes > 0;
  if (closed) log('share.closed', { why });
  return closed;
}

/** Every key that belongs to a transfer. */
async function keysOf(bucket: R2Bucket, transferId: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page: R2Objects = await bucket.list({ prefix: `${transferId}/`, cursor });
    keys.push(...page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys;
}

/** Task: delete every copy of every file of a closed transfer, look that nothing is left, and write that down. */
export async function purge(env: Env, _ctx: ExecutionContext, t: Task): Promise<Outcome> {
  const row = await env.DB.prepare('SELECT closed_at, closed_why, purge_at, purged_at FROM share_transfers WHERE id = ?').bind(t.ref).first<{ closed_at: number; closed_why: string; purge_at: number; purged_at: number }>();
  if (!row || row.purged_at) return 'done';
  // Files are only ever deleted after access ended, and never before the time that was set.
  if (!row.closed_at) return 'done';
  if (row.purge_at > Date.now()) return { wait: 'early', ms: row.purge_at - Date.now() };
  await writeNote(env, t.ref);
  const { results: open } = await env.DB.prepare(`SELECT id, upload_id FROM share_objects WHERE transfer_id = ? AND state = 'uploading' AND upload_id != ''`).bind(t.ref).all<{ id: string; upload_id: string }>();
  for (const o of open) { try { await env.QUARANTINE.resumeMultipartUpload(waitingKey(t.ref, o.id), o.upload_id).abort(); } catch { /* finished or aborted before */ } }
  let removed = 0;
  for (const bucket of [env.QUARANTINE, env.APPROVED]) {
    const keys = await keysOf(bucket, t.ref);
    for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
    removed += keys.length;
    if ((await bucket.list({ prefix: `${t.ref}/`, limit: 1 })).objects.length) return { retry: 'not_empty' };
  }
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO share_deletions (transfer_id, why, closed_at, due_at, deleted_at, objects, attempts) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT (transfer_id) DO UPDATE SET deleted_at = ?5, objects = objects + ?6, attempts = ?7`).bind(t.ref, row.closed_why, row.closed_at, row.purge_at, now, removed, t.attempts),
    env.DB.prepare('UPDATE share_transfers SET purged_at = ?2 WHERE id = ?1 AND purged_at = 0').bind(t.ref, now),
    // What the list still shows needs no names and no addresses. A link that was reported later can still be matched.
    env.DB.prepare(`UPDATE share_objects SET state = CASE WHEN state IN ('detected', 'unsupported', 'skipped') THEN state ELSE 'gone' END, name = CASE WHEN state IN ('detected', 'unsupported', 'skipped') THEN name ELSE '' END, approved_key = '', approved_etag = '', etag = '', version = '', upload_id = '', sha256 = '' WHERE transfer_id = ?`).bind(t.ref),
    env.DB.prepare(`UPDATE share_recipients SET email = '' WHERE transfer_id = ?`).bind(t.ref),
    env.DB.prepare('DELETE FROM share_parts WHERE object_id IN (SELECT id FROM share_objects WHERE transfer_id = ?)').bind(t.ref),
    env.DB.prepare('DELETE FROM share_codes WHERE subject IN (SELECT id FROM share_recipients WHERE transfer_id = ?)').bind(t.ref),
    env.DB.prepare('DELETE FROM share_sessions WHERE transfer_id = ?').bind(t.ref),
    event(env, 'purged', 'system', t.ref, '', String(removed)),
  ]);
  log('share.purged', { objects: removed, late: Math.max(0, Math.round((now - row.purge_at) / 1000)) });
  return 'done';
}

/** Files nobody knows about: left by a crash, or by a database that was put back to an earlier moment. */
async function strays(env: Env, name: 'QUARANTINE' | 'APPROVED'): Promise<void> {
  const key = `strays:${name}`;
  const at = (await env.DB.prepare('SELECT value FROM share_state WHERE key = ?').bind(key).first<{ value: string }>())?.value;
  const page = await env[name].list({ limit: 500, ...(at ? { cursor: at } : {}) }).catch(() => env[name].list({ limit: 500 })); // a cursor can be too old
  const byTransfer = new Map<string, string[]>();
  for (const o of page.objects) { const [id] = o.key.split('/'); if (id !== 'closed') byTransfer.set(id, [...(byTransfer.get(id) ?? []), o.key]); }
  const ids = [...byTransfer.keys()];
  for (let i = 0; i < ids.length; i += 90) {
    const some = ids.slice(i, i + 90);
    const { results } = await env.DB.prepare(`SELECT id FROM share_transfers WHERE purged_at = 0 AND id IN (${some.map(() => '?').join(',')})`).bind(...some).all<{ id: string }>();
    const known = new Set(results.map((r) => r.id));
    for (const id of some) {
      if (known.has(id)) continue;
      await env[name].delete(byTransfer.get(id)!);
      await note(env, 'stray_removed', 'system', id, '', name.toLowerCase());
    }
  }
  await env.DB.prepare('INSERT INTO share_state (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (key) DO UPDATE SET value = ?2, updated_at = ?3').bind(key, page.truncated ? page.cursor : '', Date.now()).run();
}

/** Every five minutes. Access ended at the deadline by itself (access.ts); this is about the files and the records. */
export async function sweepShares(env: Env, now: number): Promise<void> {
  const due = async (where: string, why: Why, ...values: unknown[]) => {
    const { results } = await env.DB.prepare(`SELECT id FROM share_transfers WHERE closed_at = 0 AND ${where} LIMIT 50`).bind(...values).all<{ id: string }>();
    for (const { id } of results) await closeTransfer(env, id, why, 'system');
  };
  await due(`state = 'uploading' AND expires_at <= ?1`, 'unfinished', now);
  await due(`state != 'uploading' AND expires_at <= ?1`, 'expired', now);
  await due(`state IN ('checking', 'unchecked') AND held_by = '' AND MAX(finished_at, touched_at) <= ?1`, 'unchecked', now - CHECK_MS);
  // A closed transfer whose task was lost gets a new one.
  const lost = tasksFor(env, 'purge', `SELECT id AS ref FROM share_transfers t WHERE closed_at != 0 AND purged_at = 0 AND purge_at <= ?4 AND NOT EXISTS (SELECT 1 FROM share_tasks k WHERE k.id = 'purge:' || t.id AND k.state IN ('queued', 'running')) LIMIT 50`, now);
  await lost.run();
  await strays(env, 'QUARANTINE');
  await strays(env, 'APPROVED');
  await env.DB.batch([
    // The sender can read for a week which file was not shared. Nobody else ever sees that name.
    env.DB.prepare(`UPDATE share_objects SET name = '' WHERE name != '' AND state IN ('detected', 'unsupported', 'skipped') AND transfer_id IN (SELECT id FROM share_transfers WHERE purged_at != 0 AND purged_at < ?)`).bind(now - REASON_MS),
    env.DB.prepare('DELETE FROM share_transfers WHERE purged_at != 0 AND purged_at < ?').bind(now - SHOWN_MS),
    env.DB.prepare('DELETE FROM share_sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('DELETE FROM share_codes WHERE expires_at < ?').bind(now - 24 * 60 * 60_000),
    env.DB.prepare('DELETE FROM security_events WHERE at < ?').bind(now - EVENTS_MS),
    env.DB.prepare('DELETE FROM share_deletions WHERE deleted_at < ?').bind(now - EVENTS_MS),
    env.DB.prepare('DELETE FROM abuse_cases WHERE settled_at != 0 AND settled_at < ?').bind(now - CASES_MS),
    env.DB.prepare('DELETE FROM share_usage WHERE period < ?').bind(new Date(now - 62 * 24 * 60 * 60_000).toISOString().slice(0, 7)),
  ]);
}

/** An account is being deleted: everything it shares ends and goes with it. */
export async function dropSharesOf(env: Env, userId: string): Promise<void> {
  const { results } = await env.DB.prepare('SELECT id FROM share_transfers WHERE user_id = ? AND purged_at = 0').bind(userId).all<{ id: string }>();
  for (const { id } of results) {
    await closeTransfer(env, id, 'account', 'system');
    await env.DB.batch([env.DB.prepare('UPDATE share_transfers SET purge_at = MIN(purge_at, ?2) WHERE id = ?1').bind(id, Date.now()), task(env, 'purge', id)]);
    await kick(env, [taskId('purge', id)]);
  }
  await env.DB.batch(['share_prefs', 'share_senders'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(userId)));
  await env.DB.prepare('DELETE FROM share_usage WHERE who = ?').bind(userId).run();
}
