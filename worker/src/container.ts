/**
 * Owns one media container: starts it on demand, forwards requests, and supervises the
 * transcription job running inside it. All durable state is in D1 and R2.
 */
import { DurableObject } from 'cloudflare:workers';
import { ApiError, int, log } from './http.ts';
import { dispatchNext, finish, heartbeat, requeue, type Job } from './jobs.ts';
import { freeLimits } from './plan.ts';
import { limits, type Upload } from './uploads.ts';

const PORT = 8080;
/** Idle time before the container stops. Requests and job alarms keep it awake. */
const IDLE_MS = 5 * 60_000;
const START_TIMEOUT_MS = 90_000;
const TICK_MS = 2000;

/** `parts` counts the pieces of the transcript already copied to D1. */
type Running = { jobId: string; attempt: number; runner: string; misses: number; parts?: number };
type InnerState = { status: 'running' | 'done' | 'failed' | 'cancelled'; progress: unknown; parts?: unknown[]; result: unknown; error: string };

export class MediaContainer extends DurableObject<Env> {
  private starting: Promise<void> | null = null;

  /** On a developer's machine the same service can run without a container, started by `npm run dev`. */
  private get local(): string { return this.env.ENVIRONMENT === 'local' ? this.env.LOCAL_MEDIA : ''; }
  private get up(): boolean { return Boolean(this.local || this.ctx.container?.running); }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Runs again after a deploy or eviction while the container may still be up.
    if (ctx.container?.running) ctx.blockConcurrencyWhile(async () => { try { await ctx.container!.setInactivityTimeout(IDLE_MS); this.watch(); } catch { /* it just stopped */ } });
  }

  /** Forward a request. The path has already been authorised and rewritten by the Worker. */
  async fetch(request: Request): Promise<Response> {
    // No container deployed (MEDIA_CONTAINER=off): say so, rather than that it is still starting.
    if (!this.local && !this.ctx.container) return Response.json({ message: 'Video and server conversion are not available yet.', code: 'not_available' }, { status: 503 });
    try { await this.ensure(); } catch { return Response.json({ message: 'The media service is starting. Try again in a moment.', code: 'starting' }, { status: 503, headers: { 'Retry-After': '10' } }); }
    return this.inner(request);
  }

  /** Take over a claimed job. Throws `busy` or `start` errors so the queue can try later. */
  async startJob(job: Job, upload: Upload | null): Promise<'started' | 'busy' | 'missing' | { failed: string }> {
    await this.ensure();
    const cap: Record<string, string> = job.free ? { 'x-max-seconds': String(freeLimits(this.env).seconds) } : {};
    let init: RequestInit;
    if (upload) {
      const object = await this.env.FILES.get(upload.r2_key);
      if (!object) return 'missing';
      init = { method: 'POST', body: object.body, headers: { 'content-type': 'application/octet-stream', 'x-source-size': String(object.size), ...cap } };
    } else init = { method: 'POST', body: JSON.stringify({ url: job.source_url }), headers: { 'content-type': 'application/json', ...cap } };
    // Large files take a while to copy in; keep the claim alive meanwhile.
    const alive = setInterval(() => { void heartbeat(this.env, job.id, job.runner!, job.attempts, { phase: 'extract' }); }, 20_000);
    let response: Response;
    try { response = await this.inner(new Request(`http://container/internal/jobs/${job.id}`, init)); } finally { clearInterval(alive); }
    if (response.status === 503) return 'busy';
    if (!response.ok) return { failed: ((await response.json().catch(() => ({}))) as { message?: string }).message ?? 'Transcription failed.' };
    await response.body?.cancel();
    await this.ctx.storage.put<Running>('job', { jobId: job.id, attempt: job.attempts, runner: job.runner!, misses: 0 });
    await this.ctx.storage.setAlarm(Date.now() + 500);
    return 'started';
  }

  async cancelJob(jobId: string): Promise<void> {
    if (!this.up) return;
    const r = await this.inner(new Request(`http://container/internal/jobs/${jobId}`, { method: 'DELETE' }));
    await r.body?.cancel();
  }

  /** Every couple of seconds while a job runs: copy progress out, or settle the result. */
  async alarm(): Promise<void> {
    const run = await this.ctx.storage.get<Running>('job');
    if (!run) return;
    // A new job may have been handed over while this alarm was awaiting; leave its record alone.
    const current = async () => { const now = await this.ctx.storage.get<Running>('job'); return now?.jobId === run.jobId && now.attempt === run.attempt; };
    const next = async () => { if (await current()) await this.ctx.storage.delete('job'); await dispatchNext(this.env); };
    const update = async (fields: Partial<Running>) => { if (await current()) await this.ctx.storage.put<Running>('job', { ...run, ...fields }); };
    const from = run.parts ?? 0;

    let state: InnerState | null = null;
    let forgotten = !this.up;
    if (!forgotten) {
      try {
        const r = await this.inner(new Request(`http://container/internal/jobs/${run.jobId}?from=${from}`));
        if (r.ok) state = await r.json(); else { forgotten = r.status === 404; await r.body?.cancel(); }
      } catch { /* counted below */ }
    }
    if (forgotten || (!state && run.misses >= 10)) { // the container restarted or stopped answering
      log('job.lost', { id: run.jobId, attempt: run.attempt });
      if ((await requeue(this.env, run.jobId, run.attempt)) === 'queued' && !forgotten) await this.ctx.container?.destroy();
      return next();
    }
    const parts = state?.parts ?? [];
    if (!state) await update({ misses: run.misses + 1 });
    else if (state.status === 'running') {
      if (!(await heartbeat(this.env, run.jobId, run.runner, run.attempt, state.progress, parts, from))) { await this.cancelJob(run.jobId); return next(); }
      if (run.misses || parts.length) await update({ misses: 0, parts: from + parts.length });
    } else {
      if (state.status === 'done') {
        const key = `results/${run.jobId}.json`;
        await this.env.FILES.put(key, JSON.stringify(state.result), { httpMetadata: { contentType: 'application/json' } });
        // Cancelled or superseded while finishing: leave nothing behind.
        if (!(await finish(this.env, run.jobId, run.attempt, 'done', { resultKey: key }))) await this.env.FILES.delete(key);
      } else if (state.status === 'failed') {
        if (parts.length) await heartbeat(this.env, run.jobId, run.runner, run.attempt, state.progress, parts, from); // keep the last pieces too
        await finish(this.env, run.jobId, run.attempt, 'failed', { error: state.error });
      } else await requeue(this.env, run.jobId, run.attempt); // stopped inside the container; no effect if the user cancelled
      await this.cancelJob(run.jobId); // forget it inside the container too
      return next();
    }
    await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
  }

  private async inner(request: Request): Promise<Response> {
    const headers = new Headers(request.headers);
    headers.set('x-internal-token', await this.token());
    const url = new URL(request.url);
    if (this.local) return fetch(`${this.local}${url.pathname}${url.search}`, new Request(request, { headers, redirect: 'manual' }));
    return this.ctx.container!.getTcpPort(PORT).fetch(`http://container${url.pathname}${url.search}`, new Request(request, { headers, redirect: 'manual' }));
  }

  private async token(): Promise<string> {
    if (this.local) return this.env.LOCAL_MEDIA_TOKEN;
    let token = await this.ctx.storage.get<string>('token');
    if (!token) { token = crypto.randomUUID() + crypto.randomUUID(); await this.ctx.storage.put('token', token); }
    return token;
  }

  private ensure(): Promise<void> {
    this.starting ??= this.start().finally(() => { this.starting = null; });
    return this.starting;
  }

  private async start(): Promise<void> {
    if (this.local) {
      const r = await fetch(`${this.local}/healthz`, { signal: AbortSignal.timeout(5000) });
      await r.body?.cancel();
      if (!r.ok) throw new ApiError(503, 'The media service is starting. Try again in a moment.', 'starting');
      return;
    }
    const container = this.ctx.container;
    if (!container) throw new ApiError(503, 'The media service is not available.', 'no_container');
    const began = Date.now();
    const cold = !container.running;
    if (cold) {
      const guard = this.ctx.exports.EgressGuard({});
      await container.interceptAllOutboundHttp(guard);
      await container.interceptOutboundHttps('*', guard);
      container.start({
        image: container.images.backend,
        instance: this.env.CONTAINER_SIZE as 'standard-2',
        enableInternet: false,
        env: {
          INTERNAL_TOKEN: await this.token(), EGRESS_MODE: 'platform',
          MAX_UPLOAD_MB: String(int(this.env.MAX_TRANSCRIBE_MB, 1024)), MAX_CONVERT_MB: String(limits(this.env).convertMax / (1024 * 1024)), // the Worker holds each person to their own plan
        },
      });
      await container.setInactivityTimeout(IDLE_MS);
      this.watch();
    }
    for (;;) {
      try {
        const r = await container.getTcpPort(PORT).fetch('http://container/healthz', { signal: AbortSignal.timeout(5000) });
        await r.body?.cancel();
        if (r.ok) break;
      } catch { /* still booting */ }
      if (Date.now() - began > START_TIMEOUT_MS || !container.running) {
        log('container.start_failed', { ms: Date.now() - began });
        if (container.running) await container.destroy();
        throw new ApiError(503, 'The media service is starting. Try again in a moment.', 'starting');
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    if (cold) log('container.started', { ms: Date.now() - began });
  }

  private watch(): void {
    this.ctx.container!.monitor().then(() => log('container.stopped'), () => log('container.crashed'));
  }
}
