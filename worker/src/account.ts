/** What a person can see about their own account, and removing all of it. */
import { APIError } from 'better-auth/api';
import type { User } from './auth.ts';
import { endPlan, planView } from './billing.ts';
import { storageView } from './files.ts';
import { ApiError, int, json, readJson, str } from './http.ts';
import { freeLimits, sharingOffered, standing, tierOf } from './plan.ts';
import { cloudsOf, dropClouds } from './from.ts';
import { dropDrive, savingView } from './saving.ts';
import { serviceOn } from './settings.ts';
import { dropTransfersOf, sharedView } from './transfers.ts';
import { deleteUpload, type Upload } from './uploads.ts';

export async function accountView(env: Env, user: User): Promise<Response> {
  const day = new Date().toISOString().slice(0, 10);
  const [{ results }, now, plan, tier, storage, saving, { results: used }, person, clouds, shared] = await Promise.all([
    env.DB.prepare('SELECT providerId AS id FROM account WHERE userId = ?').bind(user.id).all<{ id: string }>(), standing(env, user), planView(env, user.id),
    tierOf(env, user), storageView(env, user), savingView(env, user.id),
    env.DB.prepare(`SELECT kind, count FROM usage_daily WHERE user_id = ? AND day = ? AND kind IN ('convert', 'transcribe', 'media')`).bind(user.id, day).all<{ kind: string; count: number }>(),
    env.DB.prepare('SELECT image, createdAt FROM "user" WHERE id = ?').bind(user.id).first<{ image: string | null; createdAt: string }>(),
    cloudsOf(env, user.id), sharingOffered(env) && serviceOn(env, 'SHARING') ? sharedView(env, user) : undefined,
  ]);
  const { bytes, seconds } = freeLimits(env);
  const today = (kind: string, limit: number) => ({ used: used.find((u) => u.kind === kind)?.count ?? 0, limit });
  const links = int(env.MEDIA_USER_DAILY, 200);
  return json({
    tier, storage, shared, saving, clouds, image: person?.image ?? null, since: person ? Date.parse(person.createdAt) : null,
    today: { convert: today('convert', int(env.CONVERT_USER_DAILY, 100)), transcribe: today('transcribe', int(env.JOBS_USER_DAILY, 20)), links: today('media', now.paid ? links : Math.min(links, int(env.FREE_LINKS_DAILY, 5))) },
    email: user.email, name: user.name, password: results.some((r) => r.id === 'credential'), paid: now.paid, freeLeft: now.freeLeft, free: { bytes, seconds }, plan,
  });
}

export async function changeName(request: Request, env: Env, user: User): Promise<Response> {
  const name = str((await readJson(request)).name).replace(/\p{Cc}/gu, '').trim();
  if (!name || name.length > 80) throw new ApiError(400, 'Enter a name of up to 80 characters.', 'bad_name');
  await env.DB.prepare('UPDATE "user" SET name = ?2, updatedAt = ?3 WHERE id = ?1').bind(user.id, name, new Date().toISOString()).run();
  return json({ ok: true });
}

/** Runs before better-auth deletes the person. If the plan cannot be ended, the account stays. */
export async function removeUserData(env: Env, userId: string): Promise<void> {
  try { await endPlan(env, userId); } catch { throw new APIError('BAD_GATEWAY', { code: 'PLAN_NOT_ENDED', message: 'Your plan could not be cancelled just now, so the account was kept. Try again in a moment.' }); }
  await dropDrive(env, userId);
  await dropClouds(env, userId);
  // A container still working on a job stops at its next report, because the job is gone.
  const { results: jobs } = await env.DB.prepare('DELETE FROM jobs WHERE user_id = ? RETURNING id').bind(userId).all<{ id: string }>();
  if (jobs.length) {
    await env.FILES.delete(jobs.map((j) => `results/${j.id}.json`));
    await env.DB.batch(jobs.map((j) => env.DB.prepare('DELETE FROM job_parts WHERE job_id = ?').bind(j.id)));
  }
  const { results: uploads } = await env.DB.prepare(`SELECT * FROM uploads WHERE user_id = ? AND status != 'deleted'`).bind(userId).all<Upload>();
  for (const upload of uploads) await deleteUpload(env, upload);
  await dropTransfersOf(env, userId);
  await env.DB.batch([env.DB.prepare('DELETE FROM uploads WHERE user_id = ?').bind(userId), env.DB.prepare('DELETE FROM usage_daily WHERE user_id = ?').bind(userId)]);
}
