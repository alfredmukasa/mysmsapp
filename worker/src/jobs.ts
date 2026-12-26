/**
 * Durable transcription jobs.
 *
 *   queued ──claim──▶ running ──▶ done | failed | cancelled
 *      ▲                 │
 *      └── lease lost ───┘  (up to MAX_ATTEMPTS)
 *
 * D1 is the source of truth. A queue message only says "look at this job", so repeated or
 * late deliveries are harmless: the claim is one conditional UPDATE and only one can win.
 */
import type { User } from './auth.ts';
import { ApiError, DAY_MS, countUse, int, json, log, readJson, str } from './http.ts';
import { deleteUpload, ownedUpload, type Upload } from './uploads.ts';
import { checkRemoteUrl } from './egress.ts';
import { giveBack, spend } from './plan.ts';

export type Job = {
  id: string; user_id: string; source_url: string | null; upload_id: string | null; status: string; progress: string; attempts: number;
  runner: string | null; lease_until: number; result_key: string | null; error: string | null; created_at: number; updated_at: number; expires_at: number; free: number;
};

export const LEASE_MS = 90_000;
export const MAX_ATTEMPTS = 3;
const MAX_ACTIVE = 2;
const KEEP_MS = DAY_MS;
const ACTIVE = `('queued','running')`;

export const jobView = (j: Job) => ({
  id: j.id, status: j.status, progress: JSON.parse(j.progress) as Record<string, unknown>, message: j.error, createdAt: j.created_at, updatedAt: j.updated_at,
});
export const loadJob = (env: Env, id: string) => env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(id).first<Job>();
export async function ownedJob(env: Env, user: User, id: string): Promise<Job> {
  const job = await env.DB.prepare('SELECT * FROM jobs WHERE id = ? AND user_id = ?').bind(id, user.id).first<Job>();
  if (!job) throw new ApiError(404, 'Job not found.', 'not_found');
  return job;
}

export async function createJob(request: Request, env: Env, user: User): Promise<Job> {
  const input = await readJson(request);
  const uploadId = str(input.uploadId);
  const url = uploadId ? null : checkRemoteUrl(str(input.url));
  const upload = uploadId ? await ownedUpload(env, user, uploadId, 'ready') : null;
  if (upload && upload.purpose !== 'transcribe') throw new ApiError(400, 'That upload is for something else.', 'bad_purpose');
  await countUse(env, user.id, 'transcribe', int(env.JOBS_USER_DAILY, 20));
  const id = crypto.randomUUID();
  const free = await spend(request, env, user, id, upload?.size);
  const now = Date.now();
  const made = await env.DB.prepare(
    `INSERT INTO jobs (id, user_id, source_url, upload_id, status, created_at, updated_at, expires_at, free)
     SELECT ?1, ?2, ?3, ?4, 'queued', ?5, ?5, ?6, ?8
     WHERE (SELECT COUNT(*) FROM jobs WHERE user_id = ?2 AND status IN ${ACTIVE}) < ?7
       AND (?4 IS NULL OR NOT EXISTS (SELECT 1 FROM jobs WHERE upload_id = ?4 AND status IN ${ACTIVE}))`,
  ).bind(id, user.id, url, uploadId || null, now, now + KEEP_MS, MAX_ACTIVE, free ? 1 : 0).run();
  if (!made.meta.changes) { await giveBack(env, id); throw new ApiError(429, 'Wait for your current transcription to finish.', 'busy'); }
  // If this send is lost, the scheduled sweep queues the job again.
  try { await env.JOBS.send({ jobId: id }); } catch { log('job.enqueue_failed', { id }); }
  return (await loadJob(env, id))!;
}

/** Take a queued job for one runner. Returns null if someone else has it or the runner is busy. */
export const claim = (env: Env, id: string, runner: string) => env.DB.prepare(
  `UPDATE jobs SET status = 'running', runner = ?2, lease_until = ?3, attempts = attempts + 1, updated_at = ?4
   WHERE id = ?1 AND status = 'queued' AND NOT EXISTS (SELECT 1 FROM jobs WHERE runner = ?2 AND status = 'running') RETURNING *`,
).bind(id, runner, Date.now() + LEASE_MS, Date.now()).first<Job>();

/**
 * Record progress, any newly finished parts, and extend the lease. False means the job is no
 * longer this runner's, and then nothing is stored. `from` is the number of the first part.
 */
export async function heartbeat(env: Env, id: string, runner: string, attempt: number, progress: unknown, parts: unknown[] = [], from = 0): Promise<boolean> {
  const beat = env.DB.prepare(`UPDATE jobs SET progress = ?4, lease_until = ?5, updated_at = ?6 WHERE id = ?1 AND runner = ?2 AND attempts = ?3 AND status = 'running'`)
    .bind(id, runner, attempt, JSON.stringify(progress), Date.now() + LEASE_MS, Date.now());
  const save = env.DB.prepare(`INSERT OR REPLACE INTO job_parts (job_id, part, segments) SELECT ?1, ?4, ?5 WHERE EXISTS (SELECT 1 FROM jobs WHERE id = ?1 AND runner = ?2 AND attempts = ?3 AND status = 'running')`);
  const [r] = await env.DB.batch([beat, ...parts.map((segments, i) => save.bind(id, runner, attempt, from + i, JSON.stringify(segments ?? [])))]);
  return r.meta.changes > 0;
}

export async function finish(env: Env, id: string, attempt: number, status: 'done' | 'failed', fields: { resultKey?: string; error?: string }): Promise<boolean> {
  const now = Date.now();
  const r = await env.DB.prepare(`UPDATE jobs SET status = ?3, result_key = ?4, error = ?5, runner = NULL, source_url = NULL, updated_at = ?6, expires_at = ?7 WHERE id = ?1 AND attempts = ?2 AND status = 'running'`)
    .bind(id, attempt, status, fields.resultKey ?? null, fields.error ?? null, now, now + KEEP_MS).run();
  if (!r.meta.changes) return false;
  log('job.finished', { id, status, attempt });
  if (status === 'done') await dropParts(env, id); // the stored result has everything; a failed job keeps what it managed
  else await giveBack(env, id);
  await dropSource(env, id);
  return true;
}

/** Put an interrupted job back in line, or end it after too many tries. */
export async function requeue(env: Env, id: string, attempt: number, { charge = true } = {}): Promise<'queued' | 'failed' | 'gone'> {
  if (charge && attempt >= MAX_ATTEMPTS) return (await finish(env, id, attempt, 'failed', { error: 'This file could not be processed after several tries.' })) ? 'failed' : 'gone';
  const r = await env.DB.prepare(`UPDATE jobs SET status = 'queued', runner = NULL, progress = '{"phase":"queued"}', attempts = attempts - ?3, updated_at = ?4 WHERE id = ?1 AND attempts = ?2 AND status = 'running'`)
    .bind(id, attempt, charge ? 0 : 1, Date.now()).run();
  if (r.meta.changes) log('job.requeued', { id, attempt, charge });
  return r.meta.changes ? 'queued' : 'gone';
}

export const dropParts = (env: Env, jobId: string) => env.DB.prepare('DELETE FROM job_parts WHERE job_id = ?').bind(jobId).run();

async function dropSource(env: Env, jobId: string) {
  const upload = await env.DB.prepare(`SELECT u.* FROM uploads u JOIN jobs j ON j.upload_id = u.id WHERE j.id = ? AND u.status != 'deleted'`).bind(jobId).first<Upload>();
  if (upload) await deleteUpload(env, upload);
}

/** A runner is free: wake the job that has waited longest. */
export async function dispatchNext(env: Env): Promise<void> {
  const next = await env.DB.prepare(`SELECT id FROM jobs WHERE status = 'queued' ORDER BY created_at LIMIT 1`).first<{ id: string }>();
  if (next) await env.JOBS.send({ jobId: next.id });
}

export async function cancelJob(env: Env, user: User, id: string, stop: (runner: string, id: string) => Promise<unknown>): Promise<Response> {
  const job = await ownedJob(env, user, id);
  const r = await env.DB.prepare(`UPDATE jobs SET status = 'cancelled', source_url = NULL, updated_at = ? WHERE id = ? AND status IN ${ACTIVE}`).bind(Date.now(), id).run();
  if (r.meta.changes) {
    log('job.cancelled', { id });
    if (job.status === 'queued') await giveBack(env, id); // it never ran
    if (job.runner) { try { await stop(job.runner, id); } catch { /* its next heartbeat sees the cancellation */ } }
    await dropSource(env, id);
    await dropParts(env, id);
  }
  return json(jobView((await loadJob(env, id))!));
}

export async function jobResult(env: Env, user: User, id: string): Promise<Response> {
  const job = await ownedJob(env, user, id);
  const object = job.status === 'done' && job.result_key && job.expires_at > Date.now() ? await env.FILES.get(job.result_key) : null;
  if (!object) throw new ApiError(404, 'This result is not available. Results are kept for a day.', 'no_result');
  return new Response(object.body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' } });
}

export async function latestJob(env: Env, user: User): Promise<Response> {
  const { results } = await env.DB.prepare('SELECT * FROM jobs WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 10').bind(user.id, Date.now()).all<Job>();
  return json({ jobs: results.map(jobView) });
}

/**
 * Progress as server-sent events: `job`, `progress`, a `part` for each finished piece of the
 * transcript (all of them again on every new stream), then `done` or `failed`. Closing the
 * stream never cancels the job. After STREAM_MS it ends with `reconnect`, and the browser
 * opens GET /api/jobs/:id/events to carry on.
 */
const STREAM_MS = 10 * 60_000;
const POLL_MS = 1500;
export function jobEvents(env: Env, jobId: string, signal: AbortSignal): Response {
  const encoder = new TextEncoder();
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const push = (text: string) => { if (!closed) { try { controller.enqueue(encoder.encode(text)); } catch { closed = true; } } };
      const send = (event: string, data: string) => push(`event: ${event}\ndata: ${data}\n\n`);
      signal.addEventListener('abort', () => { closed = true; });
      send('job', JSON.stringify({ id: jobId }));
      const end = Date.now() + STREAM_MS;
      let last = '';
      let quiet = 0;
      let sent = 0; // parts already on this stream
      const sendParts = async () => {
        const { results } = await env.DB.prepare('SELECT part, segments FROM job_parts WHERE job_id = ? AND part >= ? ORDER BY part').bind(jobId, sent).all<{ part: number; segments: string }>();
        for (const p of results) { send('part', `{"part":${p.part},"segments":${p.segments}}`); sent = p.part + 1; }
      };
      while (!closed) {
        const job = await loadJob(env, jobId);
        if (!job) { send('failed', JSON.stringify({ message: 'This job no longer exists.' })); break; }
        const first = !last;
        // A failed job shows what it managed before it says so.
        if (job.status !== 'done' && (first || job.status === 'failed' || ((JSON.parse(job.progress) as { done?: number }).done ?? 0) > sent)) await sendParts();
        if (job.progress !== last) { last = job.progress; quiet = 0; send('progress', last); } else if ((quiet += 1) % 10 === 0) push(': keep-alive\n\n');
        if (job.status === 'done') {
          const object = job.result_key ? await env.FILES.get(job.result_key) : null;
          if (object) send('done', await object.text()); else send('failed', JSON.stringify({ message: 'This result has expired.' }));
          break;
        }
        if (job.status === 'failed') { send('failed', JSON.stringify({ message: job.error ?? 'Transcription failed.' })); break; }
        if (job.status === 'cancelled') { send('failed', JSON.stringify({ message: 'Transcription cancelled.', cancelled: true })); break; }
        if (Date.now() > end) { send('reconnect', JSON.stringify({ id: jobId })); break; }
        await new Promise((r) => setTimeout(r, POLL_MS));
      }
      closed = true;
      try { controller.close(); } catch { /* the browser already left */ }
    },
    cancel() { closed = true; },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store, no-transform' } });
}
