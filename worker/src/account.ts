/** What a person can see about their own account, and removing all of it. */
import { APIError } from 'better-auth/api';
import type { User } from './auth.ts';
import { endPlan, planView } from './billing.ts';
import { json } from './http.ts';
import { freeLimits, standing } from './plan.ts';
import { deleteUpload, type Upload } from './uploads.ts';

export async function accountView(env: Env, user: User): Promise<Response> {
  const [{ results }, now, plan] = await Promise.all([
    env.DB.prepare('SELECT providerId AS id FROM account WHERE userId = ?').bind(user.id).all<{ id: string }>(), standing(env, user), planView(env, user.id),
  ]);
  const { bytes, seconds } = freeLimits(env);
  return json({ email: user.email, name: user.name, password: results.some((r) => r.id === 'credential'), paid: now.paid, freeLeft: now.freeLeft, free: { bytes, seconds }, plan });
}

/** Runs before better-auth deletes the person. If the plan cannot be ended, the account stays. */
export async function removeUserData(env: Env, userId: string): Promise<void> {
  try { await endPlan(env, userId); } catch { throw new APIError('BAD_GATEWAY', { code: 'PLAN_NOT_ENDED', message: 'Your plan could not be cancelled just now, so the account was kept. Try again in a moment.' }); }
  // A container still working on a job stops at its next report, because the job is gone.
  const { results: jobs } = await env.DB.prepare('DELETE FROM jobs WHERE user_id = ? RETURNING id').bind(userId).all<{ id: string }>();
  if (jobs.length) {
    await env.FILES.delete(jobs.map((j) => `results/${j.id}.json`));
    await env.DB.batch(jobs.map((j) => env.DB.prepare('DELETE FROM job_parts WHERE job_id = ?').bind(j.id)));
  }
  const { results: uploads } = await env.DB.prepare(`SELECT * FROM uploads WHERE user_id = ? AND status != 'deleted'`).bind(userId).all<Upload>();
  for (const upload of uploads) await deleteUpload(env, upload);
  await env.DB.batch([env.DB.prepare('DELETE FROM uploads WHERE user_id = ?').bind(userId), env.DB.prepare('DELETE FROM usage_daily WHERE user_id = ?').bind(userId)]);
}
