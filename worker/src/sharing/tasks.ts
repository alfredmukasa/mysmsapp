/**
 * Work that must not get lost: checks, emails and deletions. A task is written in the same database step as the
 * change that needs it. The queue only says "look at this task", so messages that are lost, late or repeated do no
 * harm: taking a task is one conditional UPDATE, and the sweep looks for tasks that nobody took.
 */
import { log } from '../http.ts';
import { note } from './events.ts';

export type TaskKind = 'scan' | 'invite' | 'code' | 'notice' | 'purge';
export type Task = { id: string; kind: TaskKind; ref: string; state: string; attempts: number; run_at: number; lease_until: number };
export type Outcome =
  | 'done'
  | 'handed-over' // somebody else finishes it, and keeps the lease alive meanwhile
  | { retry: string } // failed, and counts
  | { wait: string; ms: number } // could not start, which does not count
  | { dead: string };

const LEASE_MS = 3 * 60_000;
/** After this many failures a person has to look. A deletion never gives up. */
const TRIES: Record<TaskKind, number> = { scan: 4, invite: 5, code: 3, notice: 3, purge: Infinity };
const PAUSE_MS = [20_000, 60_000, 5 * 60_000, 20 * 60_000, 60 * 60_000];

export const taskId = (kind: TaskKind, ref: string) => `${kind}:${ref}`;
const AGAIN = `ON CONFLICT (id) DO UPDATE SET state = 'queued', attempts = CASE WHEN state = 'queued' THEN attempts ELSE 0 END, run_at = CASE WHEN state = 'queued' THEN MIN(run_at, excluded.run_at) ELSE excluded.run_at END,
  lease_until = 0, error = '', updated_at = excluded.updated_at WHERE state != 'running'`;
/** A statement that puts a task in line. Asking again for one that is waiting only moves it forward. */
export const task = (env: Env, kind: TaskKind, ref: string, at = Date.now()) =>
  env.DB.prepare(`INSERT INTO share_tasks (id, kind, ref, state, run_at, created_at, updated_at) VALUES (?1, ?2, ?3, 'queued', ?4, ?5, ?5) ${AGAIN}`).bind(taskId(kind, ref), kind, ref, at, Date.now());
/** One task for each row of `select`, which gives the refs. Its values follow ?3. */
export const tasksFor = (env: Env, kind: TaskKind, select: string, ...values: unknown[]) =>
  env.DB.prepare(`INSERT INTO share_tasks (id, kind, ref, state, run_at, created_at, updated_at) SELECT ?1 || ':' || ref, ?1, ref, 'queued', ?2, ?3, ?3 FROM (${select}) WHERE true ${AGAIN}`).bind(kind, Date.now(), Date.now(), ...values);

/** Wake the queue. If this is lost, the sweep does it. */
export async function kick(env: Env, ids: string[], delayMs = 0): Promise<void> {
  for (const id of ids) {
    try { await env.JOBS.send({ task: id }, delayMs ? { delaySeconds: Math.min(43_200, Math.ceil(delayMs / 1000)) } : undefined); } catch { log('task.enqueue_failed', { kind: id.split(':')[0] }); }
  }
}

/** Take a task that is due. Null when somebody else has it, or when it is not its time. */
const claim = (env: Env, id: string) => env.DB.prepare(
  `UPDATE share_tasks SET state = 'running', attempts = attempts + 1, lease_until = ?2, updated_at = ?3
   WHERE id = ?1 AND ((state = 'queued' AND run_at <= ?3) OR (state = 'running' AND lease_until < ?3)) RETURNING *`,
).bind(id, Date.now() + LEASE_MS, Date.now()).first<Task>();
/** Keep a task that takes long. False means it was taken away. */
export const extend = async (env: Env, id: string, attempt: number, ms = LEASE_MS) =>
  (await env.DB.prepare(`UPDATE share_tasks SET lease_until = ?3, updated_at = ?4 WHERE id = ?1 AND attempts = ?2 AND state = 'running'`).bind(id, attempt, Date.now() + ms, Date.now()).run()).meta.changes > 0;

/** Write down how it went. Says 'dead' when it was the last try. */
export async function settle(env: Env, t: Pick<Task, 'id' | 'kind' | 'ref' | 'attempts'>, outcome: Exclude<Outcome, 'handed-over'>): Promise<'done' | 'again' | 'dead'> {
  const now = Date.now();
  const mark = (state: string, error: string, at: number, back = 0) => env.DB.prepare(
    `UPDATE share_tasks SET state = ?3, error = ?4, run_at = ?5, lease_until = 0, attempts = attempts - ?6, updated_at = ?7 WHERE id = ?1 AND attempts = ?2 AND state = 'running'`,
  ).bind(t.id, t.attempts, state, error.slice(0, 60), at, back, now).run();
  if (outcome === 'done') { await mark('done', '', now); return 'done'; }
  if ('wait' in outcome) { await mark('queued', outcome.wait, now + outcome.ms, 1); await kick(env, [t.id], outcome.ms); return 'again'; }
  const reason = 'dead' in outcome ? outcome.dead : outcome.retry;
  if ('dead' in outcome || t.attempts >= TRIES[t.kind]) {
    await mark('dead', reason, now);
    log('task.dead', { kind: t.kind, code: reason });
    await note(env, 'task_dead', 'system', t.ref, '', `${t.kind}:${reason}`);
    return 'dead';
  }
  const pause = PAUSE_MS[Math.min(t.attempts, PAUSE_MS.length) - 1];
  await mark('queued', reason, now + pause);
  await kick(env, [t.id], pause);
  return 'again';
}

export type Workers = Record<TaskKind, { run: (env: Env, ctx: ExecutionContext, t: Task) => Promise<Outcome>; /** When it can never work. */ dead?: (env: Env, t: Task, code: string) => Promise<void> }>;
/** Do one task, if it is due. */
export async function runTask(env: Env, ctx: ExecutionContext, id: string, workers: Workers): Promise<void> {
  const t = await claim(env, id);
  if (!t) return;
  const worker = workers[t.kind];
  let outcome: Outcome;
  // A file that brings the scanner down each time would otherwise go round for ever.
  if (t.attempts > TRIES[t.kind]) outcome = { dead: 'gave_up' };
  else try { outcome = await worker.run(env, ctx, t); } catch (e) {
    log('task.failed', { kind: t.kind, name: e instanceof Error ? e.name : 'unknown', detail: env.ENVIRONMENT === 'local' ? String(e) : undefined });
    outcome = { retry: 'error' };
  }
  if (outcome === 'handed-over') return;
  if ((await settle(env, t, outcome)) === 'dead') await worker.dead?.(env, t, typeof outcome === 'object' ? ('dead' in outcome ? outcome.dead : 'retry' in outcome ? outcome.retry : '') : '');
}

/** Something became free: whoever has waited for it the longest goes now, instead of at the end of a pause. */
export async function wakeLongest(env: Env, kind: TaskKind, why: string): Promise<void> {
  const next = await env.DB.prepare(`UPDATE share_tasks SET run_at = ?3, updated_at = ?3 WHERE state = 'queued' AND id = (SELECT id FROM share_tasks WHERE kind = ?1 AND state = 'queued' AND error = ?2 ORDER BY created_at LIMIT 1) RETURNING id`).bind(kind, why, Date.now()).first<{ id: string }>();
  if (next) await kick(env, [next.id]);
}

/** Every five minutes: tasks whose message was lost, or whose worker vanished. */
export async function sweepTasks(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare(`SELECT id FROM share_tasks WHERE (state = 'queued' AND run_at <= ?1) OR (state = 'running' AND lease_until < ?1) ORDER BY run_at LIMIT 100`).bind(now).all<{ id: string }>();
  await kick(env, results.map((r) => r.id));
  await env.DB.prepare(`DELETE FROM share_tasks WHERE state IN ('done', 'dead') AND updated_at < ?`).bind(now - 7 * 24 * 60 * 60_000).run();
}
