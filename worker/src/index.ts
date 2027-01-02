import { accountView, changeName } from './account.ts';
import { accountsReady, authFor, authRoutes, currentUser, providers, requireUser, type User } from './auth.ts';
import { appPayments, checkout, payInApp, paymentsReady, portal, refresh, setEnding, upgradeInApp, webhook } from './billing.ts';
import { ApiError, DAY_MS, countUse, errorResponse, int, json, log, readJson, returnUse, sha256, str } from './http.ts';
import { listDevices, signOutDevices } from './devices.ts';
import { checkRemoteUrl } from './egress.ts';
import { secure } from './headers.ts';
import { cancelJob, claim, createJob, dispatchNext, jobEvents, jobResult, jobView, latestJob, loadJob, ownedJob, requeue, finish } from './jobs.ts';
import { deleteFiles, downloadFile, keptFiles, listFiles } from './files.ts';
import { cloudFile, disconnectCloud, fromLink, listCloud, listPicked, openPlace, pickedFile, placeDone, places } from './from.ts';
import { disconnectDrive, driveFiles, driveUpload, finishDrive, savingView, setSaving, startDrive } from './saving.ts';
import { cancelUpload, completeUpload, convertLimit, createUpload, deleteUpload, getUpload, limits, ownedUpload, putPart, type Upload } from './uploads.ts';
import { PLAN, TIERS, freeLimits, giveBack, spend, sharingOffered, standing, tierOf, tiersOffered } from './plan.ts';
import { createShare, shareCard, sharePage } from './share.ts';
import { sweep } from './sweep.ts';
import { SESSION_ID, invitationPage, openInvitation, opened } from './sharing/access.ts';
import { appeal, report } from './sharing/cases.ts';
import { invite, inviteGaveUp, notice, sendCode, sharingNow } from './sharing/invites.ts';
import { OLD_ID, deleteOld } from './sharing/legacy.ts';
import { purge } from './sharing/remove.ts';
import { scanGaveUp, startScan } from './sharing/scan.ts';
import { activity, addPerson, askSenderCode, checkAgain, completeTransfer, createTransfer, deleteNow, inviteAgain, listTransfers, proveSender, putPart as putTransferPart, removePerson, revoke, savePrefs, sharingRules, sharingView, showTransfer } from './sharing/sender.ts';
import { runTask, type Workers } from './sharing/tasks.ts';
import { adminRoutes, requireAdmin } from './admin.ts';
import { maintenanceOn, serviceOn, withSettings } from './settings.ts';

export { MediaContainer } from './container.ts';
export { EgressGuard } from './egress.ts';
export { Scanner, SignatureGate } from './sharing/scanner.ts';

/** Files up to this size may be posted directly; the edge refuses bodies over 100 MB. */
const DIRECT_MAX = 90 * 1024 * 1024;
/** What a form adds around a file, generously. */
const FORM_EXTRA = 64 * 1024;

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
  const signIn = accountsReady(request, env);
  const user = await currentUser(request, env);
  const now = user ? await standing(env, user) : null;
  const max = limits(env);
  const free = freeLimits(env);
  // How large a document each plan may convert on the server.
  const convertBytes = { free: free.bytes, monthly: max.convert, max: max.convertMax, premium: max.convertMax };
  const response = json({
    hosted: true,
    signIn,
    providers: signIn ? providers(env) : { google: false, apple: false, facebook: false },
    user: user && now ? { email: user.email, name: user.name, admin: user.admin, ...now, tier: await tierOf(env, user), saveTo: (await savingView(env, user.id)).to } : null,
    plan: { cents: PLAN.cents, onSale: paymentsReady(env), inApp: appPayments(env), freeBytes: free.bytes, freeSeconds: free.seconds, tiers: Object.fromEntries(tiersOffered(env).map((t) => [t, { ...TIERS[t], convertBytes: convertBytes[t] }])) },
    uploads: { sessions: true, directMaxBytes: DIRECT_MAX, maxTranscribeBytes: max.transcribe, maxConvertBytes: user ? await convertLimit(env, user) : max.convert },
    ...(sharingOffered(env) ? { sharing: { on: sharingNow(env), ...sharingRules(env) } } : {}),
    // Where files can be added from, besides the device and a link.
    places: places(env),
    // Shown on the About/Contact page. Falls back to the sending address once email is set up.
    supportEmail: str(env.SUPPORT_EMAIL) || str(env.MAIL_FROM),
  });
  // The page asks for this whenever it opens, which is when a session in use is extended.
  if (user) {
    const { headers } = await authFor(request, env).api.getSession({ headers: request.headers, returnHeaders: true });
    for (const cookie of headers.getSetCookie()) response.headers.append('Set-Cookie', cookie);
  }
  return response;
}

async function convert(request: Request, env: Env, ctx: ExecutionContext, user: User): Promise<Response> {
  const direct = /^multipart\/form-data\b/i.test(request.headers.get('content-type') ?? '');
  if (direct) {
    const size = Number(request.headers.get('content-length') ?? NaN);
    if (!Number.isFinite(size)) throw new ApiError(411, 'Say how large the file is.', 'no_length');
    if (size > DIRECT_MAX + FORM_EXTRA) throw new ApiError(413, 'Send files this large as an upload session.', 'use_upload');
    return counted(request, env, user, 'convert', int(env.CONVERT_USER_DAILY, 100), Math.max(0, size - FORM_EXTRA), () => toContainer(request, env, ctx, user, '/api/convert-to-image'));
  }
  const input = await readJson(request);
  const upload = await ownedUpload(env, user, str(input.uploadId), 'ready');
  if (upload.purpose !== 'convert') throw new ApiError(400, 'That upload is for something else.', 'bad_purpose');
  const object = await env.FILES.get(upload.r2_key);
  if (!object) throw new ApiError(410, 'This upload has expired. Start again.', 'expired');
  const query = new URLSearchParams({ name: upload.file_name, format: String(input.format ?? 'jpg'), quality: String(input.quality ?? ''), width: String(input.width ?? '') });
  const response = await counted(request, env, user, 'convert', int(env.CONVERT_USER_DAILY, 100), object.size, () => toContainer(request, env, ctx, user, `/internal/convert?${query}`, object.body, { 'content-type': 'application/octet-stream', 'x-source-size': String(object.size) }));
  if (response.status < 500 && response.status !== 429) ctx.waitUntil(deleteUpload(env, upload)); // done with it, or it can never work
  return response;
}

/**
 * Count a use against the plan (or as the free try) and the daily limit, then run it. The daily use
 * is given back if the container was too busy to take it, and the free try if nothing came of it.
 */
async function counted(request: Request, env: Env, user: User, kind: string, limit: number, bytes: number, work: () => Promise<Response>): Promise<Response> {
  const useId = crypto.randomUUID();
  await countUse(env, user.id, kind, limit);
  await spend(request, env, user, useId, bytes);
  let response: Response | null = null;
  try { response = await work(); } finally { if (!response?.ok) await giveBack(env, useId); }
  if (response.status === 503) await returnUse(env, user.id, kind);
  return response;
}

const linkKey = async (url: string) => `link:${(await sha256(url)).slice(0, 32)}`;
/** Without a plan, only a video that was looked up here can be played: the player is not a free relay for any address. */
async function knownLink(env: Env, user: User, url: string): Promise<void> {
  const yesterday = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
  if ((await standing(env, user)).paid || await env.DB.prepare('SELECT 1 FROM usage_daily WHERE user_id = ? AND kind = ? AND day >= ?').bind(user.id, await linkKey(url), yesterday).first()) return;
  throw new ApiError(402, 'Look the video up first.', 'plan_needed');
}

async function media(request: Request, env: Env, ctx: ExecutionContext, user: User, action: string): Promise<Response> {
  if (action === 'stream') {
    const query = new URL(request.url).searchParams;
    const url = checkRemoteUrl(query.get('url') ?? '');
    await knownLink(env, user, url);
    return toContainer(request, env, ctx, user, `/api/media/stream?${new URLSearchParams({ url, q: query.get('q') ?? 'best' })}`, null);
  }
  const input = await readJson(request);
  const url = checkRemoteUrl(str(input.url));
  const body = JSON.stringify({ url, quality: str(input.quality) || undefined, title: str(input.title) || undefined });
  const go = () => toContainer(request, env, ctx, user, `/api/media/${action}`, body);
  const limit = int(env.MEDIA_USER_DAILY, 200);
  if (action === 'download') return counted(request, env, user, 'media', limit, 0, go);
  // Looking a link up is not the free try, but without a plan there are only a few a day.
  const { paid } = await standing(env, user);
  await countUse(env, user.id, 'media', paid ? limit : Math.min(limit, int(env.FREE_LINKS_DAILY, 5)), paid ? undefined : 'You can look up a few links a day without the monthly plan. Try again tomorrow.');
  const response = await go();
  if (response.status === 503) await returnUse(env, user.id, 'media');
  if (response.ok && !paid) await countUse(env, user.id, await linkKey(url), 1_000_000);
  return response;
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
  // Sharing files. Each of these decides for itself what still works while sharing is switched off or the plan has
  // ended: nothing new can be sent, but looking, stopping, deleting and appealing always work.
  ['GET', /^\/api\/sharing$/, ({ env, user }) => sharingView(env, user)],
  ['POST', /^\/api\/sharing$/, ({ request, env, user }) => savePrefs(request, env, user)],
  ['POST', /^\/api\/sharing\/address$/, ({ env, ctx, user }) => askSenderCode(env, ctx, user)],
  ['POST', /^\/api\/sharing\/address\/confirm$/, ({ request, env, user }) => proveSender(request, env, user)],
  ['POST', /^\/api\/transfers$/, ({ request, env, user }) => createTransfer(request, env, user)],
  ['GET', /^\/api\/transfers$/, ({ env, user }) => listTransfers(env, user)],
  ['GET', new RegExp(`^/api/transfers/${ID}$`), ({ env, user, p }) => showTransfer(env, user, p[0])],
  ['DELETE', new RegExp(`^/api/transfers/${ID}$`), ({ request, env, ctx, user, p }) => deleteNow(request, env, ctx, user, p[0])],
  ['PUT', new RegExp(`^/api/transfers/${ID}/files/${ID}/parts/(\\d{1,4})$`), ({ request, env, user, p }) => putTransferPart(request, env, user, p[0], p[1], Number(p[2]))],
  ['POST', new RegExp(`^/api/transfers/${ID}/complete$`), ({ env, ctx, user, p }) => completeTransfer(env, ctx, user, p[0])],
  ['GET', new RegExp(`^/api/transfers/${ID}/activity$`), ({ env, user, p }) => activity(env, user, p[0])],
  ['POST', new RegExp(`^/api/transfers/${ID}/stop$`), ({ env, user, p }) => revoke(env, user, p[0])],
  ['POST', new RegExp(`^/api/transfers/${ID}/check$`), ({ env, ctx, user, p }) => checkAgain(env, ctx, user, p[0])],
  ['POST', new RegExp(`^/api/transfers/${ID}/appeal$`), ({ request, env, ctx, user, p }) => appeal(request, env, ctx, user, p[0])],
  ['POST', new RegExp(`^/api/transfers/${ID}/people$`), ({ request, env, ctx, user, p }) => addPerson(request, env, ctx, user, p[0])],
  ['DELETE', new RegExp(`^/api/transfers/${ID}/people/${ID}$`), ({ env, user, p }) => removePerson(env, user, p[0], p[1])],
  ['POST', new RegExp(`^/api/transfers/${ID}/people/${ID}/again$`), ({ env, ctx, user, p }) => inviteAgain(env, ctx, user, p[0], p[1])],
  ['DELETE', new RegExp(`^/api/transfers/${OLD_ID}$`), ({ env, user, p }) => deleteOld(env, user, p[0])],
  ['GET', /^\/api\/jobs$/, ({ env, user }) => latestJob(env, user)],
  ['GET', new RegExp(`^/api/jobs/${ID}$`), async ({ env, user, p }) => json(jobView(await ownedJob(env, user, p[0])))],
  ['GET', new RegExp(`^/api/jobs/${ID}/events$`), async ({ request, env, user, p }) => jobEvents(env, (await ownedJob(env, user, p[0])).id, request.signal)],
  ['GET', new RegExp(`^/api/jobs/${ID}/result$`), ({ env, user, p }) => jobResult(env, user, p[0])],
  ['DELETE', new RegExp(`^/api/jobs/${ID}$`), ({ env, ctx, user, p }) => cancelJob(env, user, p[0], (name, id) => runner(ctx, name).cancelJob(id))],
  ['POST', /^\/api\/media\/transcribe$/, async ({ request, env, user }) => jobEvents(env, (await createJob(request, env, user)).id, request.signal)],
  ['POST', /^\/api\/media\/(info|download)$/, ({ request, env, ctx, user, p }) => media(request, env, ctx, user, p[0])],
  ['GET', /^\/api\/media\/(stream)$/, ({ request, env, ctx, user, p }) => media(request, env, ctx, user, p[0])],
  ['GET', /^\/api\/convert\/capabilities$/, ({ request, env, ctx, user }) => toContainer(request, env, ctx, user, '/api/convert/capabilities')],
  ['POST', /^\/api\/convert-to-image$/, ({ request, env, ctx, user }) => convert(request, env, ctx, user)],
  ['GET', /^\/api\/account$/, ({ env, user }) => accountView(env, user)],
  ['POST', /^\/api\/account\/name$/, ({ request, env, user }) => changeName(request, env, user)],
  ['GET', /^\/api\/account\/devices$/, ({ request, env, user }) => listDevices(request, env, user)],
  ['POST', /^\/api\/account\/devices\/sign-out$/, ({ request, env, user }) => signOutDevices(request, env, user)],
  ['GET', /^\/api\/account\/kept$/, ({ env, user }) => keptFiles(env, user)],
  ['GET', /^\/api\/account\/drive$/, ({ env, user }) => driveFiles(env, user)],
  ['GET', /^\/api\/account\/files$/, ({ request, env, user }) => listFiles(request, env, user)],
  ['GET', new RegExp(`^/api/account/files/${ID}$`), ({ env, user, p }) => downloadFile(env, user, p[0])],
  ['POST', /^\/api\/account\/files\/delete$/, ({ env, user }) => deleteFiles(env, user)],
  ['POST', /^\/api\/account\/saving$/, ({ request, env, user }) => setSaving(request, env, user)],
  ['POST', /^\/api\/connections\/google-drive\/start$/, ({ request, env, user }) => startDrive(request, env, user)],
  ['POST', /^\/api\/connections\/google-drive\/disconnect$/, ({ env, user }) => disconnectDrive(env, user)],
  ['POST', /^\/api\/connections\/google-drive\/upload$/, ({ request, env, user }) => driveUpload(request, env, user)],
  ['POST', /^\/api\/from\/link$/, ({ request, env, user }) => fromLink(request, env, user)],
  ['GET', /^\/api\/from\/(google|dropbox|onedrive)\/open$/, ({ request, env, user, p }) => openPlace(request, env, user, p[0])],
  ['GET', /^\/api\/from\/(dropbox|onedrive)\/files$/, ({ request, env, user, p }) => listCloud(request, env, user, p[0])],
  ['GET', /^\/api\/from\/(dropbox|onedrive)\/file$/, ({ request, env, user, p }) => cloudFile(request, env, user, p[0])],
  ['POST', /^\/api\/from\/(dropbox|onedrive)\/disconnect$/, ({ env, user, p }) => disconnectCloud(env, user, p[0])],
  ['GET', new RegExp(`^/api/from/google/picked/${ID}$`), ({ env, user, p }) => listPicked(env, user, p[0])],
  ['GET', new RegExp(`^/api/from/google/picked/${ID}/(\\d{1,2})$`), ({ env, user, p }) => pickedFile(env, user, p[0], Number(p[1]))],
  ['POST', /^\/api\/billing\/checkout$/, async ({ request, env, user }) => checkout(env, user, new URL(request.url).origin, (await readJson(request)).plan)],
  ['POST', /^\/api\/billing\/app$/, async ({ request, env, user }) => payInApp(env, user, (await readJson(request)).plan)],
  ['POST', /^\/api\/billing\/upgrade$/, async ({ request, env, user }) => { const { at, plan } = await readJson(request); return upgradeInApp(env, user, at, plan); }],
  ['POST', /^\/api\/billing\/end$/, async ({ request, env, user }) => setEnding(env, user, (await readJson(request)).end)],
  ['POST', /^\/api\/billing\/portal$/, ({ request, env, user }) => portal(env, user, new URL(request.url).origin)],
  ['POST', /^\/api\/billing\/refresh$/, ({ env, user }) => refresh(env, user)],
  ['GET', /^\/api\/health\/container$/, ({ request, env, ctx, user }) => {
    if (!user.admin) throw new ApiError(403, 'Only an administrator can see this.', 'admin_only');
    return toContainer(request, env, ctx, user, '/readyz');
  }],
  // The admin panel. Each one re-checks for an administrator; they are here so they also get the
  // signed-in and same-site checks that requireUser applies to everything in this table.
  ...adminRoutes.map(([method, pattern, handler]): [string, RegExp, Handler] => [method, pattern, (c) => { requireAdmin(c.user); return handler(c); }]),
];

/** What somebody does who was invited: /api/open/<session>, with no account. */
const OPENED = new RegExp(`^/api/open/${SESSION_ID}(?:/(code|verify|refuse|report)|/(files)/${ID})?$`);
/** Work for file sharing that is done in the background (sharing/tasks.ts). */
const WORKERS: Workers = {
  scan: { run: startScan, dead: scanGaveUp }, invite: { run: invite, dead: inviteGaveUp }, code: { run: sendCode }, notice: { run: notice }, purge: { run: purge },
};

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  // Links to shared messages and files that were passed on with www in front (the pages themselves do this in src/mainAddress.ts).
  if (request.method === 'GET' && url.hostname.startsWith('www.') && !pathname.startsWith('/api/')) { url.hostname = url.hostname.slice(4); return new Response(null, { status: 301, headers: { Location: url.href } }); }
  const at = `${request.method} ${pathname}`;
  if (at === 'GET /api/health') {
    await env.DB.prepare('SELECT 1 FROM jobs LIMIT 1').first();
    return json({ ok: true });
  }
  if (at === 'GET /api/config') return config(request, env);
  if (pathname.startsWith('/api/auth/')) return authRoutes(request, env, pathname.slice('/api/auth'.length));
  // Opened by Google's redirect, so it comes from another site; it checks who is signed in by itself.
  // Google knows one address for both: connecting Drive to save files, and choosing files from it.
  if (at === 'GET /api/connections/google-drive/callback') return str(new URL(request.url).searchParams.get('state')).split('.')[1] === 'google' ? placeDone(request, env, 'google') : finishDrive(request, env);
  const place = /^\/api\/from\/(dropbox|onedrive)\/callback$/.exec(pathname);
  if (place && request.method === 'GET') return placeDone(request, env, place[1]);
  if (at === 'POST /api/billing/webhook') return webhook(request, env);

  // Public shared messages. Creating one is same-origin only; the links are public.
  if (at === 'POST /api/share') {
    if (maintenanceOn(env)) throw new ApiError(503, 'The site is briefly down for maintenance. Please try again shortly.', 'maintenance');
    if (!serviceOn(env, 'MESSAGES')) throw new ApiError(503, 'Sharing is switched off right now. Please check back soon.', 'service_off');
    return createShare(request, env);
  }
  const sharePath = /^\/s\/([0-9a-f]{40})(\/card)?$/.exec(pathname);
  if (sharePath) {
    if (request.method !== 'GET') return json({ ok: false, message: 'Method not allowed.', code: 'method' }, 405, { Allow: 'GET' });
    return sharePath[2] ? shareCard(request, env, sharePath[1]) : sharePage(request, env, sharePath[1]);
  }
  // A link that lost characters when it was pasted: people get the "no longer available" page, not JSON.
  if (request.method === 'GET' && pathname.startsWith('/s/')) return sharePage(request, env, '');

  // The page behind an invitation. What is secret in the link comes after the #, so it never gets here. Links of the
  // first version had the secret in the path; those open nothing any more.
  if (pathname === '/d' || pathname.startsWith('/d/')) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ ok: false, message: 'Method not allowed.', code: 'method' }, 405, { Allow: 'GET, HEAD' });
    return invitationPage(request, env, pathname.length <= 3);
  }
  if (at === 'POST /api/open') return openInvitation(request, env);
  const asked = OPENED.exec(pathname);
  if (asked) return opened(request, env, ctx, asked[1], asked[2] ?? asked[3] ?? '', asked[4] ?? '');
  // Anybody can report, without an account, whatever is switched off.
  if (at === 'POST /api/reports') return report(request, env, ctx);

  const matches = routes.map(([method, pattern, handler]) => ({ method, handler, m: pattern.exec(pathname) })).filter((r) => r.m);
  if (!matches.length) throw new ApiError(404, 'Not found.', 'not_found');
  const hit = matches.find((r) => r.method === request.method);
  if (!hit) return json({ ok: false, message: 'Method not allowed.', code: 'method' }, 405, { Allow: matches.map((r) => r.method).join(', ') });
  // Maintenance pauses the tools but never the admin panel (that is how it gets turned back off) or
  // the container health check the Services panel reads.
  if (maintenanceOn(env) && !pathname.startsWith('/api/admin/') && !/^\/api\/(transfers|sharing)\b/.test(pathname) && pathname !== '/api/health/container') throw new ApiError(503, 'The site is briefly down for maintenance. Please try again shortly.', 'maintenance');
  // A switched-off service refuses its own routes.
  if ((pathname.startsWith('/api/convert') && !serviceOn(env, 'CONVERT')) || (pathname.startsWith('/api/media') && !serviceOn(env, 'VIDEO'))) throw new ApiError(503, 'This tool is switched off right now. Please check back soon.', 'service_off');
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

/**
 * The development server drops the connection when an upload is answered before it was read to the
 * end, and shows a "fetch failed" page instead of the answer. Cloudflare delivers the answer by itself.
 */
async function readRest(request: Request, env: Env): Promise<void> {
  if (env.ENVIRONMENT !== 'local' || !request.body || request.bodyUsed) return;
  await request.body.pipeTo(new WritableStream()).catch(() => { /* already being read, or the person left */ });
}

export default {
  async fetch(request, env, ctx) {
    try {
      const response = await route(request, await withSettings(env), ctx);
      await readRest(request, env);
      return secure(response);
    } catch (e) {
      await readRest(request, env);
      if (e instanceof ApiError) return secure(errorResponse(e));
      log('error', { path: new URL(request.url).pathname.replace(/^(\/d|\/api\/open|\/api\/transfers)\/[^/]+/, '$1/…'), name: e instanceof Error ? e.name : 'unknown',
        // Messages can quote links, so they are only shown on this machine.
        detail: env.ENVIRONMENT === 'local' ? String(e) : undefined });
      return secure(errorResponse(new ApiError(500, 'Something went wrong. Try again.', 'internal')));
    }
  },
  async queue(batch, env, ctx) {
    const e = await withSettings(env);
    for (const message of batch.messages) {
      const { task, jobId } = message.body as { task?: string; jobId?: string };
      // A task keeps its own tries and times in the database, so its message is done with either way.
      if (task) { await runTask(e, ctx, task, WORKERS); message.ack(); continue; }
      const outcome = await dispatch(jobId ?? '', e, ctx);
      if (outcome === 'retry') message.retry({ delaySeconds: 15 }); else message.ack();
    }
  },
  async scheduled(_controller, env) { await sweep(await withSettings(env)); },
} satisfies ExportedHandler<Env>;
