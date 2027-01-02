/**
 * Files that were sent with the first version of sharing, where a link was enough to open them. Those links open
 * nothing any more and no new ones can be made. What is left can be deleted by its sender and goes at its own deadline.
 */
import type { User } from '../auth.ts';
import { ApiError, json } from '../http.ts';

type Old = { id: string; status: string; r2_upload_id: string };
export const OLD_ID = '([0-9A-Za-z]{22})';
const keyOf = (id: string) => `sent/${id}`;

async function drop(env: Env, t: Old): Promise<void> {
  if (t.status === 'open' && t.r2_upload_id) { try { await env.FILES.resumeMultipartUpload(keyOf(t.id), t.r2_upload_id).abort(); } catch { /* already finished or aborted */ } }
  await env.FILES.delete(keyOf(t.id));
  await env.DB.batch(['DELETE FROM transfer_parts WHERE transfer_id = ?', 'DELETE FROM transfer_reports WHERE transfer_id = ?', 'DELETE FROM transfers WHERE id = ?'].map((sql) => env.DB.prepare(sql).bind(t.id)));
}
const find = async (env: Env, where: string, ...values: unknown[]) => (await env.DB.prepare(`SELECT id, status, r2_upload_id FROM transfers WHERE ${where} LIMIT 200`).bind(...values).all<Old>()).results;

export async function deleteOld(env: Env, user: User, id: string): Promise<Response> {
  const [t] = await find(env, 'id = ?1 AND user_id = ?2', id, user.id);
  if (!t) throw new ApiError(404, 'This is no longer here.', 'not_found');
  await drop(env, t);
  return json({ ok: true });
}
export async function dropOldOf(env: Env, userId: string): Promise<void> { for (const t of await find(env, 'user_id = ?', userId)) await drop(env, t); }
export async function sweepOld(env: Env, now: number): Promise<void> { for (const t of await find(env, 'expires_at < ?', now)) await drop(env, t); }
