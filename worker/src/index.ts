import { accessConfigured, currentUser, login, logout, requireUser, type User } from './auth.ts';
import { ApiError, countUse, errorResponse, int, json, log, readJson, returnUse, str } from './http.ts';
import { checkRemoteUrl } from './egress.ts';
import { secure } from './headers.ts';
import { cancelJob, claim, createJob, dispatchNext, jobEvents, jobResult, jobView, latestJob, loadJob, ownedJob, requeue, finish } from './jobs.ts';
import { cancelUpload, completeUpload, createUpload, deleteUpload, getUpload, limits, ownedUpload, putPart, type Upload } from './uploads.ts';
import { createShare, shareCard, sharePage } from './share.ts';
import { sweep } from './sweep.ts';

export { MediaContainer } from './container.ts';
export { EgressGuard } from './egress.ts';

/** Files up to this size may be posted directly; the edge refuses bodies over 100 MB. */
const DIRECT_MAX = 90 * 1024 * 1024;

const runnerName = (n: number) => `media-${n}`;
const runner = (ctx: ExecutionContext, name: string) => ctx.exports.MediaContainer.getByName(name);
function homeRunner(env: Env, userId: string): number {
  let hash = 0;
  for (const c of userId) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return hash % Math.max(1, int(env.CONTAINER_SLOTS, 2));
}

/** Send a request to the user's container, passing on only the headers it needs. */
async function toContainer(request: Request, env: Env, ctx: ExecutionContext, user: User, path: string, body: BodyInit | null = request.body, extra: Record<string, string> = {}): Promise<Response> {
  const headers = new Headers(extra);
  for (const h of ['content-type', 'range', 'accept']) { const v = request.headers.get(h); if (v && !headers.has(h)) headers.set(h, v); }
  const send = () => runner(ctx, runnerName(homeRunner(env, user.id))).fetch(new Request(`http://container${path}`, { method: request.method, headers, body, signal: request.signal }));
  let response: Response;
  try { response = await send(); } catch (e) {
    // The connection dropped before any reply. Reads can simply be asked again; anything else might have run.
    log('container.connection_lost', { method: request.method, detail: env.ENVIRONMENT === 'local' ? String(e) : undefined });
    if (request.signal.aborted) throw e;
    if (request.method !== 'GET') throw new ApiError(502, 'The media service was interrupted. Try again.', 'interrupted');
    response = await send();
  }
  const out = new Headers({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  for (const h of ['content-type', 'content-length', 'content-disposition', 'content-range', 'accept-ranges', 'retry-after']) { const v = response.headers.get(h); if (v) out.set(h, v); }
  if (/^text\/event-stream/.test(out.get('content-type') ?? '')) out.set('Cache-Control', 'private, no-store, no-transform');
  return new Response(response.body, { status: response.status, headers: out });
}

async function config(request: Request, env: Env): Promise<Response> {
  const user = await currentUser(request, env);
  const signIn = accessConfigured(request, env);
  const max = limits(env);
  return json({
    hosted: true,
    signIn,
    user: user ? { email: user.email, admin: user.admin } : null,
    uploads: { sessions: true, directMaxBytes: DIRECT_MAX, maxTranscribeBytes: max.transcribe, maxConvertBytes: max.convert },
  });
}

async function convert(request: Request, env: Env, ctx: ExecutionContext, user: User): Promise<Response> {
  const direct = /^multipart\/form-data\b/i.test(request.headers.get('content-type') ?? '');
  if (direct) {
    if (Number(request.headers.get('content-length')) > DIRECT_MAX + 1024 * 1024) throw new ApiError(413, 'Send files this large as an upload session.', 'use_upload');
    return counted(env, user, 'convert', int(env.CONVERT_USER_DAILY, 100), () => toContainer(request, env, ctx, user, '/api/convert-to-image'));
  }
  const input = await readJson(request);
  const upload = await ownedUpload(env, user, str(input.uploadId), 'ready');
  if (upload.purpose !== 'convert') throw new ApiError(400, 'That upload is for something else.', 'bad_purpose');
  const object = await env.FILES.get(upload.r2_key);
  if (!object) throw new ApiError(410, 'This upload has expired. Start again.', 'expired');
  const query = new URLSearchParams({ name: upload.file_name, format: String(input.format ?? 'jpg'), quality: String(input.quality ?? ''), width: String(input.width ?? '') });
  const response = await counted(env, user, 'convert', int(env.CONVERT_USER_DAILY, 100), () => toContainer(request, env, ctx, user, `/internal/convert?${query}`, object.body, { 'content-type': 'application/octet-stream', 'x-source-size': String(object.size) }));
  if (response.status < 500 && response.status !== 429) ctx.waitUntil(deleteUpload(env, upload)); // done with it, or it can never work
  return response;
}

/** Count a use, run it, and give the use back if the container was too busy to take it. */
async function counted(env: Env, user: User, kind: string, limit: number, work: () => Promise<Response>): Promise<Response> {
  await countUse(env, user.id, kind, limit);
  const response = await work();
  if (response.status === 503) await returnUse(env, user.id, kind);
  return response;
}

async function media(request: Request, env: Env, ctx: ExecutionContext, user: User, action: string): Promise<Response> {
  if (action === 'stream') {
    const query = new URL(request.url).searchParams;
    const q = new URLSearchParams({ url: checkRemoteUrl(query.get('url') ?? ''), q: query.get('q') ?? 'best' });
    return toContainer(request, env, ctx, user, `/api/media/stream?${q}`, null);
  }
  const input = await readJson(request);
  const body = JSON.stringify({ url: checkRemoteUrl(str(input.url)), quality: str(input.quality) || undefined, title: str(input.title) || undefined });
  return counted(env, user, 'media', int(env.MEDIA_USER_DAILY, 200), () => toContainer(request, env, ctx, user, `/api/media/${action}`, body));
}

async function transcribe(request: Request, env: Env, ctx: ExecutionContext, user: User): Promise<Response> {
  if (!/^multipart\/form-data\b/i.test(request.headers.get('content-type') ?? '')) return jobEvents(env, (await createJob(request, env, user)).id, request.signal);
  // Small files may still be posted directly and are transcribed while the client waits.
  if (Number(request.headers.get('content-length')) > DIRECT_MAX + 1024 * 1024) throw new ApiError(413, 'Send files this large as an upload session.', 'use_upload');
  return counted(env, user, 'transcribe', int(env.JOBS_USER_DAILY, 20), () => toContainer(request, env, ctx, user, '/api/media/transcribe'));
}

type Handler = (c: { request: Request; env: Env; ctx: ExecutionContext; user: User; p: string[] }) => Promise<Response> | Response;
const ID = '([0-9a-f-]{36})';
/** Everything here needs a signed-in user. */
const routes: Array<[string, RegExp, Handler]> = [
  ['POST', /^\/api\/uploads$/, ({ request, env, user }) => createUpload(request, env, user)],
  ['GET', new RegExp(`^/api/uploads/${ID}$`), ({ env, user, p }) => getUpload(env, user, p[0])],
  ['PUT', new RegExp(`^/api/uploads/${ID}/parts/(\\d{1,4})$`), ({ request, env, user, p }) => putPart(request, env, user, p[0], Number(p[1]))],
  ['POST', new RegExp(`^/api/uploads/${ID}/complete$`), ({ env, user, p }) => completeUpload(env, user, p[0])],
  ['DELETE', new RegExp(`^/api/uploads/${ID}$`), ({ env, user, p }) => cancelUpload(env, user, p[0])],
  ['GET', /^\/api\/jobs$/, ({ env, user }) => latestJob(env, user)],
  ['GET', new RegExp(`^/api/jobs/${ID}$`), async ({ env, user, p }) => json(jobView(await ownedJob(env, user, p[0])))],
  ['GET', new RegExp(`^/api/jobs/${ID}/events$`), async ({ request, env, user, p }) => jobEvents(env, (await ownedJob(env, user, p[0])).id, request.signal)],
  ['GET', new RegExp(`^/api/jobs/${ID}/result$`), ({ env, user, p }) => jobResult(env, user, p[0])],
  ['DELETE', new RegExp(`^/api/jobs/${ID}$`), ({ env, ctx, user, p }) => cancelJob(env, user, p[0], (name, id) => runner(ctx, name).cancelJob(id))],
  ['POST', /^\/api\/media\/transcribe$/, ({ request, env, ctx, user }) => transcribe(request, env, ctx, user)],
  ['POST', /^\/api\/media\/(info|download)$/, ({ request, env, ctx, user, p }) => media(request, env, ctx, user, p[0])],
  ['GET', /^\/api\/media\/(stream)$/, ({ request, env, ctx, user, p }) => media(request, env, ctx, user, p[0])],
  ['GET', /^\/api\/convert\/capabilities$/, ({ request, env, ctx, user }) => toContainer(request, env, ctx, user, '/api/convert/capabilities')],
  ['POST', /^\/api\/convert-to-image$/, ({ request, env, ctx, user }) => convert(request, env, ctx, user)],
  ['GET', /^\/api\/health\/container$/, ({ request, env, ctx, user }) => {
    if (!user.admin) throw new ApiError(403, 'Only an administrator can see this.', 'admin_only');
    return toContainer(request, env, ctx, user, '/readyz');
  }],
];

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const { pathname } = new URL(request.url);
  const at = `${request.method} ${pathname}`;
  if (at === 'GET /api/health') {
    await env.DB.prepare('SELECT 1 FROM jobs LIMIT 1').first();
    return json({ ok: true });
  }
  if (at === 'GET /api/config') return config(request, env);
  if (at === 'GET /api/auth/login') return login(request, env);
  if (at === 'GET /api/auth/logout') return logout(request, env);

  // Public shared messages. Creating one is same-origin only; the links are public.
  if (at === 'POST /api/share') return createShare(request, env);
  const sharePath = /^\/s\/([0-9a-f]{40})(\/card)?$/.exec(pathname);
  if (sharePath) {
    if (request.method !== 'GET') return json({ ok: false, message: 'Method not allowed.', code: 'method' }, 405, { Allow: 'GET' });
    return sharePath[2] ? shareCard(request, env, sharePath[1]) : sharePage(request, env, sharePath[1]);
  }
  // A link that lost characters when it was pasted: people get the "no longer available" page, not JSON.
  if (request.method === 'GET' && pathname.startsWith('/s/')) return sharePage(request, env, '');

  const matches = routes.map(([method, pattern, handler]) => ({ method, handler, m: pattern.exec(pathname) })).filter((r) => r.m);
  if (!matches.length) throw new ApiError(404, 'Not found.', 'not_found');
  const hit = matches.find((r) => r.method === request.method);
  if (!hit) return json({ ok: false, message: 'Method not allowed.', code: 'method' }, 405, { Allow: matches.map((r) => r.method).join(', ') });
  const user = await requireUser(request, env);
  return hit.handler({ request, env, ctx, user, p: hit.m!.slice(1) });
}

/** Hand one queued job to a free container. Leaves it queued when all are busy. */
export async function dispatch(jobId: string, env: Env, ctx: ExecutionContext): Promise<'started' | 'waiting' | 'retry' | 'done'> {
  const queued = await loadJob(env, jobId);
  if (!queued || queued.status !== 'queued') return 'done'; // repeated or late delivery
  const slots = Math.max(1, int(env.CONTAINER_SLOTS, 2));
  const home = homeRunner(env, queued.user_id);
  for (let i = 0; i < slots; i += 1) {
    const name = runnerName((home + i) % slots);
    const job = await claim(env, jobId, name);
    if (!job) continue;
    const upload = job.upload_id ? await env.DB.prepare('SELECT * FROM uploads WHERE id = ?').bind(job.upload_id).first<Upload>() : null;
    try {
      const outcome = await runner(ctx, name).startJob(job, upload);
      if (outcome === 'started') return 'started';
      if (outcome === 'busy') { await requeue(env, jobId, job.attempts, { charge: false }); return 'retry'; }
      await finish(env, jobId, job.attempts, 'failed', { error: outcome === 'missing' ? 'The uploaded file has expired. Upload it again.' : outcome.failed });
      ctx.waitUntil(dispatchNext(env));
      return 'done';
    } catch {
      return (await requeue(env, jobId, job.attempts)) === 'queued' ? 'retry' : 'done';
    }
  }
  return 'waiting'; // the runner that frees up next, or the sweep, picks it up
}

export default {
  async fetch(request, env, ctx) {
    try {
      return secure(await route(request, env, ctx));
    } catch (e) {
      if (e instanceof ApiError) return secure(errorResponse(e));
      log('error', { path: new URL(request.url).pathname, name: e instanceof Error ? e.name : 'unknown',
        // Messages can quote links, so they are only shown on this machine.
        detail: env.ENVIRONMENT === 'local' ? String(e) : undefined });
      return secure(errorResponse(new ApiError(500, 'Something went wrong. Try again.', 'internal')));
    }
  },
  async queue(batch, env, ctx) {
    for (const message of batch.messages) {
      const outcome = await dispatch((message.body as { jobId: string }).jobId, env, ctx);
      if (outcome === 'retry') message.retry({ delaySeconds: 15 }); else message.ack();
    }
  },
  async scheduled(_controller, env) { await sweep(env); },
} satisfies ExportedHandler<Env>;
