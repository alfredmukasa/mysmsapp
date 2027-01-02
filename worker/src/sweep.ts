/** Runs every five minutes: recovers stuck work and deletes what has expired. Safe to repeat. */
import { DAY_MS, log } from './http.ts';
import { recheckPlans } from './billing.ts';
import { requeue, type Job } from './jobs.ts';
import { giveBack } from './plan.ts';
import { sweepHealth } from './sharing/health.ts';
import { sweepOld } from './sharing/legacy.ts';
import { sweepShares } from './sharing/remove.ts';
import { sweepTasks } from './sharing/tasks.ts';
import { deleteUpload, type Upload } from './uploads.ts';

const QUEUE_LOST_MS = 2 * 60_000;

export async function sweep(env: Env, now = Date.now()): Promise<void> {
  const step = async (name: string, work: () => Promise<void>) => { try { await work(); } catch (e) { log('sweep.failed', { step: name, name: e instanceof Error ? e.name : 'unknown' }); } };

  await step('leases', async () => {
    const { results } = await env.DB.prepare(`SELECT * FROM jobs WHERE status = 'running' AND lease_until < ? LIMIT 50`).bind(now).all<Job>();
    for (const job of results) if ((await requeue(env, job.id, job.attempts)) === 'queued') await env.JOBS.send({ jobId: job.id });
  });
  await step('queued', async () => {
    const { results: stale } = await env.DB.prepare(`UPDATE jobs SET status = 'failed', source_url = NULL, error = 'This job waited too long and was stopped. Try again.', updated_at = ?1, expires_at = ?2 WHERE status = 'queued' AND expires_at < ?1 RETURNING id`).bind(now, now + DAY_MS).all<{ id: string }>();
    for (const { id } of stale) await giveBack(env, id);
    const { results } = await env.DB.prepare(`SELECT id FROM jobs WHERE status = 'queued' AND updated_at < ? ORDER BY created_at LIMIT 20`).bind(now - QUEUE_LOST_MS).all<{ id: string }>();
    for (const { id } of results) await env.JOBS.send({ jobId: id });
  });
  await step('uploads', async () => {
    const { results } = await env.DB.prepare(
      `SELECT * FROM uploads u WHERE expires_at < ? AND status != 'deleted' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.upload_id = u.id AND j.status IN ('queued','running')) LIMIT 100`,
    ).bind(now).all<Upload>();
    for (const upload of results) await deleteUpload(env, upload);
    await env.DB.prepare(`DELETE FROM uploads WHERE status = 'deleted' AND expires_at < ?`).bind(now - DAY_MS).run();
  });
  // A file that never finished arriving must not hold on to somebody's storage for a month.
  await step('unfinished', async () => {
    const { results } = await env.DB.prepare(`SELECT * FROM uploads WHERE purpose = 'keep' AND status = 'open' AND created_at < ? LIMIT 100`).bind(now - DAY_MS).all<Upload>();
    for (const upload of results) await deleteUpload(env, upload);
  });
  await step('jobs', async () => {
    const { results } = await env.DB.prepare(`SELECT * FROM jobs WHERE expires_at < ? AND status NOT IN ('queued','running') LIMIT 200`).bind(now).all<Job>();
    const keys = results.map((j) => j.result_key).filter((k): k is string => Boolean(k));
    if (keys.length) await env.FILES.delete(keys);
    for (const job of results) await env.DB.batch([env.DB.prepare('DELETE FROM job_parts WHERE job_id = ?').bind(job.id), env.DB.prepare('DELETE FROM jobs WHERE id = ?').bind(job.id)]);
  });
  await step('shares', async () => {
    const { results } = await env.DB.prepare('SELECT id, card_key FROM shares WHERE expires_at < ? LIMIT 200').bind(now).all<{ id: string; card_key: string }>();
    const keys = results.map((s) => s.card_key).filter((k): k is string => Boolean(k));
    if (keys.length) await env.FILES.delete(keys);
    for (const s of results) await env.DB.prepare('DELETE FROM shares WHERE id = ?').bind(s.id).run();
  });
  // Shared files. Deadlines come first, so that nothing later in the list can keep them from being deleted.
  await step('sharing', () => sweepShares(env, now));
  await step('tasks', () => sweepTasks(env, now));
  await step('old transfers', () => sweepOld(env, now));
  await step('health', () => sweepHealth(env, now));
  await step('picks', async () => { await env.DB.prepare('DELETE FROM picks WHERE expires_at < ?').bind(now).run(); });
  await step('plans', () => recheckPlans(env, now));
  await step('accounts', async () => {
    const time = new Date(now).toISOString();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM session WHERE expiresAt < ?').bind(time),
      env.DB.prepare('DELETE FROM verification WHERE expiresAt < ?').bind(time),
      env.DB.prepare('DELETE FROM rateLimit WHERE lastRequest < ?').bind(now - DAY_MS),
      // Sign-ups nobody confirmed within a week.
      env.DB.prepare('DELETE FROM user WHERE emailVerified = 0 AND createdAt < ?').bind(new Date(now - 7 * DAY_MS).toISOString()),
    ]);
  });
  await step('retention', async () => {
    await env.DB.prepare('DELETE FROM usage_daily WHERE day < ?').bind(new Date(now - 7 * DAY_MS).toISOString().slice(0, 10)).run();
  });
}
