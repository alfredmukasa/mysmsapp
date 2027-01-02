/**
 * What somebody who was invited can do. Opening the link shows a neutral page and nothing else. A code goes to the
 * invited address, never to one that is typed in here, and only the browser that asked for it can use it.
 *
 * `authorize` is the only way to a transfer from here. Every request runs it, also each part of a download, and
 * again every few seconds while bytes are sent.
 */
import { ApiError, DAY_MS, countUse, json, log, network, readJson, returnUse, str } from '../http.ts';
import { PAGE_HEADERS } from '../headers.ts';
import { attachment } from '../files.ts';
import { report } from './cases.ts';
import { event, eventIf, note } from './events.ts';
import { askCode, openTransferIs, sharingNow, tryCode } from './invites.ts';
import { SECRET, keyed, same, secret } from './keys.ts';
import { closeTransfer, closedNote } from './remove.ts';
import { CODES_HOURLY, CODE_TRIES, CODE_WAIT_MS, MAX_REPEATS, MAX_REQUESTS, OPEN_MS, RESUME_MS, SESSION_MS, WRONG_DAILY } from './rules.ts';
import { kick, task, taskId } from './tasks.ts';

/** The same words whatever the reason: ended, stopped, removed, on hold, or never there. */
const ENDED = () => new ApiError(410, 'These files are not available.', 'ended');
const COOKIE = 'mysms.share';
export const SESSION_ID = '([0-9a-f-]{36})';

type Access = {
  session: string; recipient: string; transfer: string; address_hash: string; sender_id: string; sender: string;
  open_until: number; expires_at: number; download_limit: number; files: number; notify: number; early: number;
};

const cookieName = (env: Env) => (env.ENVIRONMENT === 'local' ? COOKIE : `__Secure-${COOKIE}`);
const cookie = (env: Env, id: string, value: string, seconds: number) =>
  `${cookieName(env)}=${value}; Path=/api/open/${id}; HttpOnly; SameSite=Strict; Max-Age=${seconds}${env.ENVIRONMENT === 'local' ? '' : '; Secure'}`;
const sent = (request: Request, env: Env) => (request.headers.get('cookie') ?? '').split(/;\s*/).map((c) => c.split('=')).find(([n]) => n === cookieName(env))?.[1] ?? '';
/** A page of another site can neither send these requests nor start a download. */
function sameSite(request: Request): void {
  const site = request.headers.get('sec-fetch-site');
  const ok = (!site || site === 'same-origin' || site === 'none') && (['GET', 'HEAD'].includes(request.method) || request.headers.get('origin') === new URL(request.url).origin);
  if (!ok) throw new ApiError(403, 'This request came from another site.', 'cross_site');
}

const ALLOWED = `FROM share_sessions s JOIN share_recipients r ON r.id = s.recipient_id JOIN share_transfers t ON t.id = s.transfer_id AND t.id = r.transfer_id JOIN "user" u ON u.id = t.user_id
  WHERE s.id = ?1 AND s.state = 'live' AND s.expires_at > ?2 AND s.turn = r.turn AND r.state = 'invited' AND ${openTransferIs(2)} AND COALESCE(u.suspended, 0) = 0`;

/** Who this is and what they may open, or an error that says nothing. */
export async function authorize(request: Request, env: Env, id: string): Promise<Access> {
  sameSite(request);
  if (!sharingNow(env)) throw new ApiError(503, 'Sharing is switched off right now. Please check back soon.', 'service_off');
  const given = sent(request, env);
  const row = SECRET.test(given) ? await env.DB.prepare(
    `SELECT s.id AS session, s.secret_hash, s.open_until, r.id AS recipient, r.address_hash, t.id AS transfer, t.user_id AS sender_id, u.email AS sender, t.expires_at, t.download_limit, t.files, t.notify, t.early ${ALLOWED}`,
  ).bind(id, Date.now()).first<Access & { secret_hash: string }>() : null;
  if (!row || !same(row.secret_hash, await keyed(env, 'cookie', given))) throw ENDED();
  return row;
}
const isOpen = (a: Access) => a.open_until > Date.now();
const needOpen = (a: Access) => { if (!isOpen(a)) throw new ApiError(401, 'Ask for a new code to go on.', 'code_needed'); };

/** A database that was put back to an earlier moment may say something is open that was closed since. Storage remembers. */
async function notClosedSince(env: Env, a: Access): Promise<void> {
  const [all, one] = await Promise.all([env.APPROVED.head(closedNote(a.transfer)), env.APPROVED.head(closedNote(a.transfer, a.recipient))]);
  if (all) { await closeTransfer(env, a.transfer, 'revoked', 'system'); throw ENDED(); }
  if (one) { await env.DB.prepare(`UPDATE share_recipients SET state = 'removed' WHERE id = ?`).bind(a.recipient).run(); throw ENDED(); }
}

/** POST /api/open: trade the secret from the link for a session of this browser. Sends nothing, counts nothing. */
export async function openInvitation(request: Request, env: Env): Promise<Response> {
  sameSite(request);
  if (!sharingNow(env)) throw new ApiError(503, 'Sharing is switched off right now. Please check back soon.', 'service_off');
  const token = str((await readJson(request)).token);
  const from = (await keyed(env, 'reporter', network(request.headers.get('cf-connecting-ip') ?? ''))).slice(0, 32);
  await countUse(env, `ip:${from}`, 'open', 300, 'Too many links were opened from this connection today. Try again tomorrow.');
  if (!SECRET.test(token)) throw ENDED();
  const now = Date.now();
  const id = crypto.randomUUID();
  const value = secret();
  const hash = await keyed(env, 'invitation', token);
  const made = await env.DB.prepare(
    `INSERT INTO share_sessions (id, recipient_id, transfer_id, turn, secret_hash, state, created_at, expires_at)
     SELECT ?1, r.id, t.id, r.turn, ?3, 'live', ?2, MIN(t.expires_at, ?4) FROM share_recipients r JOIN share_transfers t ON t.id = r.transfer_id JOIN "user" u ON u.id = t.user_id
     WHERE r.token_hash = ?5 AND r.state = 'invited' AND ${openTransferIs(2)} AND COALESCE(u.suspended, 0) = 0 AND (SELECT COUNT(*) FROM share_sessions x WHERE x.recipient_id = r.id AND x.created_at > ?6) < 50
     RETURNING transfer_id, recipient_id`,
  ).bind(id, now, await keyed(env, 'cookie', value), now + SESSION_MS, hash, now - DAY_MS).first<{ transfer_id: string; recipient_id: string }>();
  if (!made) throw ENDED();
  return json({ id, state: 'code' }, 201, { 'Set-Cookie': cookie(env, id, value, SESSION_MS / 1000) });
}

async function askForCode(request: Request, env: Env, ctx: ExecutionContext, id: string): Promise<Response> {
  const a = await authorize(request, env, id);
  await notClosedSince(env, a);
  if ((await wrongToday(env, a.recipient)) >= WRONG_DAILY) throw LOCKED();
  const made = await askCode(env, 'open', a.recipient, a.session, CODES_HOURLY, CODE_WAIT_MS);
  if (!made) throw new ApiError(429, 'A code was sent a short while ago. Look in your inbox, or wait before you ask for another one.', 'wait', { waitMs: CODE_WAIT_MS });
  ctx.waitUntil(kick(env, [taskId('code', made)]));
  return json({ ok: true, digits: 8, waitMs: CODE_WAIT_MS });
}
const LOCKED = () => new ApiError(429, 'Too many wrong codes today. Try again tomorrow, or ask the sender to invite you again.', 'locked');
const wrongToday = async (env: Env, recipient: string) => (await env.DB.prepare(`SELECT count FROM usage_daily WHERE user_id = ?1 AND day = ?2 AND kind = 'share-wrong'`).bind(`share:${recipient}`, new Date().toISOString().slice(0, 10)).first<{ count: number }>())?.count ?? 0;

async function verify(request: Request, env: Env, id: string): Promise<Response> {
  const a = await authorize(request, env, id);
  const given = str((await readJson(request)).code).replace(/\D/g, '');
  // Counted first, and given back when the code was right, so that many at once cannot slip past.
  try { await countUse(env, `share:${a.recipient}`, 'share-wrong', WRONG_DAILY); } catch { await note(env, 'code_locked', 'recipient', a.transfer, a.recipient); throw LOCKED(); }
  const how = await tryCode(env, 'open', a.recipient, a.session, given, CODE_TRIES);
  if (how !== 'right') {
    await note(env, 'code_wrong', 'recipient', a.transfer, a.recipient, how);
    throw new ApiError(403, 'That code is not right, or it is no longer valid. Check it, or ask for a new one.', 'bad_code');
  }
  await returnUse(env, `share:${a.recipient}`, 'share-wrong');
  await notClosedSince(env, a);
  const value = secret(); // what the browser had before the code was worth less, so it gets a new one
  const now = Date.now();
  const until = Math.min(now + OPEN_MS, a.expires_at);
  const [done] = await env.DB.batch([
    env.DB.prepare(`UPDATE share_sessions SET secret_hash = ?3, open_until = ?4 WHERE id = ?1 AND state = 'live' AND expires_at > ?2`).bind(a.session, now, await keyed(env, 'cookie', value), until),
    env.DB.prepare('UPDATE share_recipients SET opened_at = CASE WHEN opened_at = 0 THEN ?2 ELSE opened_at END WHERE id = ?1').bind(a.recipient, now),
    event(env, 'verified', 'recipient', a.transfer, a.recipient),
  ]);
  if (!done.meta.changes) throw ENDED();
  const response = await view(env, { ...a, open_until: until });
  response.headers.append('Set-Cookie', cookie(env, id, value, Math.ceil((Math.min(now + SESSION_MS, a.expires_at) - now) / 1000)));
  return response;
}

type FileRow = { id: string; name: string; size: number; approved_key: string; approved_etag: string; checked_at: number };
/** Before the code: nothing. After it: the files of this transfer and what this person has left. Never who else was invited. */
async function view(env: Env, a: Access): Promise<Response> {
  if (!isOpen(a)) return json({ state: 'code' });
  const { results } = await env.DB.prepare(
    `SELECT o.id, o.name, o.size, o.checked_at, (SELECT COUNT(*) FROM share_downloads d WHERE d.recipient_id = ?2 AND d.object_id = o.id) AS used,
       (SELECT COUNT(*) FROM share_downloads d WHERE d.recipient_id = ?2 AND d.object_id = o.id AND d.done_at = 0 AND d.until > ?3) AS going FROM share_objects o WHERE o.transfer_id = ?1 AND o.state = 'clean' ORDER BY o.position`,
  ).bind(a.transfer, a.recipient, Date.now()).all<FileRow & { used: number; going: number }>();
  return json({
    state: 'open', until: a.open_until, now: Date.now(), from: a.sender, expires: a.expires_at, limit: a.download_limit,
    files: results.map((f) => ({ id: f.id, name: f.name, size: f.size, checked: f.checked_at, left: Math.max(0, a.download_limit - f.used), going: f.going > 0 })),
  });
}

/** Stop emails from this sender, or from everybody, or allow them again. */
async function refuse(request: Request, env: Env, id: string): Promise<Response> {
  const a = await authorize(request, env, id);
  const who = str((await readJson(request)).who);
  if (!['sender', 'everybody', 'nobody'].includes(who)) throw new ApiError(400, 'Choose whose emails to stop.', 'bad_choice');
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM share_refusals WHERE address_hash = ?1 AND sender_id IN ('', ?2)`).bind(a.address_hash, a.sender_id),
    ...(who === 'nobody' ? [] : [env.DB.prepare('INSERT INTO share_refusals (address_hash, sender_id, created_at) VALUES (?1, ?2, ?3)').bind(a.address_hash, who === 'sender' ? a.sender_id : '', Date.now())]),
    event(env, 'refused', 'recipient', '', a.recipient, who),
  ]);
  return json({ ok: true });
}

/** One range at a time, which is how a browser carries on with a download that was interrupted. */
export function rangeOf(header: string | null, size: number): { offset: number; length: number } | 'whole' | 'none' {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return 'whole';
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return from > to ? 'none' : { offset: from, length: to - from + 1 };
}

/**
 * One download is counted when it starts. Its other requests, side by side or after a break, belong to the same one
 * until all of it was sent or its time is up. Both the count and the limit are checked inside the statement.
 */
async function reserve(env: Env, a: Access, f: FileRow, length: number): Promise<{ id: string; fresh: boolean } | null> {
  const now = Date.now();
  const carryOn = () => env.DB.prepare(
    `UPDATE share_downloads SET requests = requests + 1, bytes = bytes + ?4 WHERE id = (SELECT id FROM share_downloads WHERE recipient_id = ?1 AND object_id = ?2 AND done_at = 0 AND until > ?3 ORDER BY started_at DESC LIMIT 1) AND requests < ?5 AND bytes + ?4 <= ?6 RETURNING id`,
  ).bind(a.recipient, f.id, now, length, MAX_REQUESTS, f.size * MAX_REPEATS).first<{ id: string }>();
  const going = await carryOn();
  if (going) return { id: going.id, fresh: false };
  if (!isOpen(a)) return null; // only a download that is going may outlast the quarter of an hour
  const id = crypto.randomUUID();
  const made = await env.DB.prepare(
    `INSERT INTO share_downloads (id, transfer_id, recipient_id, object_id, session_id, requests, bytes, started_at, until) SELECT ?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8
     WHERE (SELECT COUNT(*) FROM share_downloads WHERE recipient_id = ?3 AND object_id = ?4) < ?9
       AND NOT EXISTS (SELECT 1 FROM share_downloads WHERE recipient_id = ?3 AND object_id = ?4 AND done_at = 0 AND until > ?7 AND requests < ?10 AND bytes + ?6 <= ?11)`,
  ).bind(id, a.transfer, a.recipient, f.id, a.session, length, now, Math.min(a.expires_at, now + RESUME_MS), a.download_limit, MAX_REQUESTS, f.size * MAX_REPEATS).run();
  if (made.meta.changes) return { id, fresh: true };
  const other = await carryOn(); // another request of the same download got in first
  return other ? { id: other.id, fresh: false } : null;
}

/** Look again this often while bytes are being sent, so that a download in progress stops soon after access ends. */
const LOOK_MS = 10_000;

async function download(request: Request, env: Env, ctx: ExecutionContext, id: string, fileId: string): Promise<Response> {
  const a = await authorize(request, env, id);
  const f = await env.DB.prepare(`SELECT id, name, size, approved_key, approved_etag, checked_at FROM share_objects WHERE id = ?1 AND transfer_id = ?2 AND state = 'clean' AND approved_key != ''`).bind(fileId, a.transfer).first<FileRow>();
  if (!f) throw ENDED();
  if (request.method === 'HEAD') needOpen(a);
  await notClosedSince(env, a);
  const etag = `"${f.approved_etag}"`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes', ETag: etag, 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer',
    'Content-Disposition': attachment(f.name), 'Content-Length': String(f.size),
  };
  if (request.method === 'HEAD') return new Response(null, { headers });
  const still = request.headers.get('if-range');
  const asked = still && still !== etag ? 'whole' : rangeOf(request.headers.get('range'), f.size);
  if (asked === 'none') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${f.size}` } });
  const { offset, length } = asked === 'whole' ? { offset: 0, length: f.size } : asked;

  const d = await reserve(env, a, f, length);
  if (!d) {
    needOpen(a);
    await note(env, 'download_denied', 'recipient', a.transfer, a.recipient, 'limit');
    throw new ApiError(403, 'You have downloaded this file as often as the sender allows.', 'limit');
  }
  const object = await env.APPROVED.get(f.approved_key, { onlyIf: { etagMatches: f.approved_etag }, ...(asked === 'whole' ? {} : { range: { offset, length } }) });
  if (!object || !('body' in object)) { log('share.file_missing'); throw ENDED(); }
  await env.DB.batch([
    // Carrying on from inside a stretch that broke off shows that everything before that point had arrived.
    env.DB.prepare('UPDATE share_ranges SET b = ?2, sure = 1 WHERE download_id = ?1 AND sure = 0 AND a <= ?2 AND b >= ?2').bind(d.id, offset),
    ...(d.fresh ? [event(env, 'download_started', 'recipient', a.transfer, a.recipient, f.id)] : []),
  ]);

  let passed = 0;
  let looked = Date.now();
  const meter = new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, controller) {
      if (Date.now() - looked > LOOK_MS) {
        looked = Date.now();
        const ok = looked < a.expires_at && sharingNow(env) && await env.DB.prepare(`SELECT 1 ${ALLOWED}`).bind(a.session, looked).first();
        if (!ok) { controller.error(new Error('ended')); return; }
      }
      passed += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });
  const out = new FixedLengthStream(length);
  const sending = object.body.pipeThrough(meter).pipeTo(out.writable);
  ctx.waitUntil(sending.then(() => finished(env, ctx, a, f, d.id, offset, length, true), () => finished(env, ctx, a, f, d.id, offset, passed, false)).catch(() => log('share.ledger_failed')));
  if (asked === 'whole') return new Response(out.readable, { headers });
  return new Response(out.readable, { status: 206, headers: { ...headers, 'Content-Length': String(length), 'Content-Range': `bytes ${offset}-${offset + length - 1}/${f.size}` } });
}

/** Write down what was handed over. The download is complete when its stretches cover the whole file. */
async function finished(env: Env, ctx: ExecutionContext, a: Access, f: FileRow, downloadId: string, offset: number, length: number, whole: boolean): Promise<void> {
  if (length > 0) await env.DB.prepare('INSERT INTO share_ranges (download_id, a, b, sure) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM share_downloads WHERE id = ?1)').bind(downloadId, offset, offset + length, whole ? 1 : 0).run();
  if (!whole) { await note(env, 'download_stopped', 'recipient', a.transfer, a.recipient, f.id); return; }
  const { results } = await env.DB.prepare('SELECT a, b FROM share_ranges WHERE download_id = ? AND sure = 1 ORDER BY a').bind(downloadId).all<{ a: number; b: number }>();
  let end = 0;
  for (const r of results) { if (r.a > end) break; end = Math.max(end, r.b); }
  if (end < f.size) return;
  const now = Date.now();
  const [done] = await env.DB.batch([
    env.DB.prepare('UPDATE share_downloads SET done_at = ?2 WHERE id = ?1 AND done_at = 0').bind(downloadId, now),
    eventIf(env, 'EXISTS (SELECT 1 FROM share_downloads WHERE id = ?8 AND done_at = ?9)', [downloadId, now], 'download_done', 'recipient', a.transfer, a.recipient, f.id),
    ...(a.notify ? [task(env, 'notice', `${a.transfer}:downloaded`, now + 2 * 60_000)] : []),
  ]);
  if (!done.meta.changes || !a.early) return;
  // Everybody who is still invited has received every file completely.
  const open = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM share_recipients r JOIN share_objects o ON o.transfer_id = r.transfer_id WHERE r.transfer_id = ?1 AND r.state != 'removed' AND NOT EXISTS (SELECT 1 FROM share_downloads d WHERE d.recipient_id = r.id AND d.object_id = o.id AND d.done_at != 0)`,
  ).bind(a.transfer).first<{ n: number }>();
  if (!open!.n) ctx.waitUntil(closeTransfer(env, a.transfer, 'received', 'system'));
}

/** /api/open/<session>/… */
export async function opened(request: Request, env: Env, ctx: ExecutionContext, id: string, what: string, fileId: string): Promise<Response> {
  switch (`${request.method} ${what}`) {
    case 'GET ': return view(env, await authorize(request, env, id));
    case 'POST code': return askForCode(request, env, ctx, id);
    case 'POST verify': return verify(request, env, id);
    case 'POST refuse': return refuse(request, env, id);
    case 'GET files': case 'HEAD files': return download(request, env, ctx, id, fileId);
    // Also from a page whose files are gone meanwhile, or while sharing is switched off.
    case 'POST report': {
      const s = await env.DB.prepare('SELECT transfer_id, secret_hash FROM share_sessions WHERE id = ?').bind(id).first<{ transfer_id: string; secret_hash: string }>();
      return report(request, env, ctx, s && same(s.secret_hash, await keyed(env, 'cookie', sent(request, env))) ? s.transfer_id : '');
    }
    default: return json({ ok: false, message: 'Method not allowed.', code: 'method' }, 405);
  }
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/**
 * The page behind an invitation. It is the same for everybody and looks nothing up: the secret of the link comes
 * after the #, which browsers do not send, so neither this server's log nor a preview robot ever sees it.
 */
export async function invitationPage(request: Request, env: Env, known: boolean): Promise<Response> {
  const { origin } = new URL(request.url);
  const title = known ? 'Files for you' : 'This link has ended';
  const page = await env.ASSETS.fetch(new Request(`${origin}/`));
  const tags: Array<['name' | 'property', string, string]> = [['name', 'robots', 'noindex, nofollow'], ['name', 'referrer', 'no-referrer'], ['name', 'description', 'Open it on Stationarry'],
    ['property', 'og:type', 'website'], ['property', 'og:site_name', 'Stationarry'], ['property', 'og:title', title], ['property', 'og:description', 'Open it on Stationarry'], ['property', 'og:image', `${origin}/share-preview.png`]];
  const out = new HTMLRewriter()
    .on('title', { element: (e) => { e.setInnerContent(`${title} · Stationarry`); } })
    .on('head', { element: (e) => { for (const [kind, key, value] of tags) e.append(`<meta ${kind}="${key}" content="${escape(value)}">`, { html: true }); } })
    .transform(page);
  // While developing, the page needs what the development server allows, which is more than the real one does.
  const headers = env.ENVIRONMENT === 'local' ? { 'Content-Security-Policy': page.headers.get('content-security-policy') ?? "frame-ancestors 'none'" } : PAGE_HEADERS;
  return new Response(out.body, { status: known ? 200 : 410, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' } });
}
