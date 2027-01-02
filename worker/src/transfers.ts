/**
 * Files sent with a link. The sender has an account; the person who gets the link needs none. A file is
 * sent in parts to private storage, where only this Worker can read it, and it is gone when the link ends.
 * Most are ZIPs made in the sender's browser while they are being sent, so the final size is only known at
 * the end. The id is the link: never write one to the log, nor a name or a code.
 */
import { waitUntil } from 'cloudflare:workers';
import type { User } from './auth.ts';
import { attachment, cleanName } from './files.ts';
import { PAGE_HEADERS } from './headers.ts';
import { ApiError, DAY_MS, countUse, json, log, network, readJson, secretOf, sha256, str } from './http.ts';
import { mails, sendMail } from './mail.ts';
import { TIERS, tierOf } from './plan.ts';
import { seal, unseal } from './saving.ts';

export type Transfer = {
  id: string; user_id: string; name: string; size: number; was: number; part_size: number; packed: number; r2_upload_id: string; status: string; code: string;
  tries: number; locked_at: number; created_at: number; touched_at: number; done_at: number; expires_at: number;
};

const MB = 1024 ** 2;
const GB = 1024 * MB;
/** At most 6,400 parts for 100 GB. Storage takes 10,000, all of one size but the last. */
const partSize = (size: number) => (size > GB ? 16 * MB : 8 * MB);
/** An upload can be taken up again for this long, and a finished file waits this long for its link. */
const WAIT_MS = 7 * DAY_MS;
const LINK_DAYS = [1, 7, 30];
/** However often a link is renewed, the storage rule in scripts/deploy.mjs must never be first (45 days). */
const OLDEST_MS = 40 * DAY_MS;
const MAX_OPEN = 5;
const IDLE_MS = 60 * 60_000;
const DOWNLOAD_MS = DAY_MS;
const TRIES = 10;
const LOCK_MS = 15 * 60_000;
export const TRANSFER_ID = '([0-9A-Za-z]{22})';

const keyOf = (t: { id: string }) => `sent/${t.id}`;
const partsOf = (t: Transfer) => Math.ceil(t.size / t.part_size);
const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const SAFE = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // nothing that looks like something else
/** Every character equally likely. */
function random(from: string, length: number): string {
  const fair = 256 - (256 % from.length);
  let out = '';
  while (out.length < length) for (const b of crypto.getRandomValues(new Uint8Array(length))) if (b < fair && out.length < length) out += from[b % from.length];
  return out;
}
function same(a: string, b: string): boolean {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i += 1) d |= a.charCodeAt(i) ^ b.charCodeAt(i % (b.length || 1));
  return d === 0;
}
const room = (bytes: number) => (bytes >= GB ? `${Math.round(bytes / GB)} GB` : `${Math.round(bytes / MB)} MB`);

/* ---- the sender ---- */

async function mine(env: Env, user: User, id: string): Promise<Transfer> {
  const row = await env.DB.prepare('SELECT * FROM transfers WHERE id = ?1 AND user_id = ?2 AND expires_at > ?3').bind(id, user.id, Date.now()).first<Transfer>();
  if (!row) throw new ApiError(404, 'This file is no longer here.', 'not_found');
  return row;
}

async function view(request: Request, env: Env, t: Transfer) {
  const shared = t.status === 'shared';
  return {
    id: t.id, name: t.name, size: t.size, was: t.was, status: t.status, expires: t.expires_at,
    ...(shared ? { link: `${new URL(request.url).origin}/d/${t.id}`, code: t.code ? await unseal(env, keyOf(t), t.code).catch(() => '') : '' } : {}),
  };
}

const usedBy = async (env: Env, userId: string) => (await env.DB.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM transfers WHERE user_id = ?1 AND expires_at > ?2').bind(userId, Date.now()).first<{ n: number }>())!.n;

export async function createTransfer(request: Request, env: Env, user: User): Promise<Response> {
  const input = await readJson(request);
  const name = cleanName(input.name).trim() || 'Files.zip';
  const size = Number(input.size);
  const packed = input.packed === true;
  const tier = await tierOf(env, user);
  const limit = TIERS[tier].shareBytes;
  if (!Number.isSafeInteger(size) || size <= 0) throw new ApiError(400, 'That file is empty.', 'bad_size');
  if (size > limit) throw tier === 'premium' ? new ApiError(413, `Files can be up to ${room(limit)}.`, 'too_large') : new ApiError(402, `Your plan shares files up to ${room(limit)}.`, 'plan_size');
  await countUse(env, user.id, 'transfer', tier === 'free' ? 30 : 300, 'You have shared a lot of files today. Try again tomorrow.');

  const id = random(LETTERS, 22);
  const now = Date.now();
  // Room is taken in the same statement that checks for it.
  const reserve = () => env.DB.prepare(
    `INSERT INTO transfers (id, user_id, name, size, was, part_size, packed, status, created_at, touched_at, expires_at)
     SELECT ?1, ?2, ?3, ?4, ?4, ?5, ?6, 'open', ?7, ?7, ?8
     WHERE (SELECT COALESCE(SUM(size), 0) FROM transfers WHERE user_id = ?2 AND expires_at > ?7) + ?4 <= ?9
       AND (SELECT COUNT(*) FROM transfers WHERE user_id = ?2 AND status = 'open' AND expires_at > ?7) < ?10
       AND (SELECT COUNT(*) FROM transfers WHERE user_id = ?2 AND expires_at > ?7) < 500`,
  ).bind(id, user.id, name, size, partSize(size), packed ? 1 : 0, now, now + WAIT_MS, limit, MAX_OPEN).run();
  let reserved = await reserve();
  if (!reserved.meta.changes) {
    // Uploads that were left behind give their room back to a new one.
    const { results } = await env.DB.prepare(`SELECT * FROM transfers WHERE user_id = ?1 AND status = 'open' AND touched_at < ?2`).bind(user.id, now - IDLE_MS).all<Transfer>();
    for (const t of results) await dropTransfer(env, t);
    if (results.length) reserved = await reserve();
  }
  if (!reserved.meta.changes) {
    const used = await usedBy(env, user.id);
    if (used + size > limit) throw new ApiError(413, `You are sharing ${used < MB ? 'less than 1 MB' : room(used)} of ${room(limit)}. Delete a file first.`, 'share_full');
    throw new ApiError(429, 'Too many uploads at the same time. Let one finish first.', 'upload_quota');
  }
  try {
    const multipart = await env.FILES.createMultipartUpload(keyOf({ id }), { httpMetadata: { contentType: 'application/octet-stream' } });
    await env.DB.prepare('UPDATE transfers SET r2_upload_id = ? WHERE id = ?').bind(multipart.uploadId, id).run();
  } catch (e) { await env.DB.prepare('DELETE FROM transfers WHERE id = ?').bind(id).run(); throw e; }
  return json({ id, partSize: partSize(size), parts: [] }, 201);
}

/** What arrived so far, so an upload can be taken up again. */
export async function getTransfer(request: Request, env: Env, user: User, id: string): Promise<Response> {
  const t = await mine(env, user, id);
  if (t.status !== 'open') return json(await view(request, env, t));
  const { results } = await env.DB.prepare('SELECT part, digest FROM transfer_parts WHERE transfer_id = ? ORDER BY part').bind(id).all<{ part: number; digest: string }>();
  return json({ id, status: 'open', partSize: t.part_size, parts: results.map((r) => [r.part, r.digest]) });
}

export async function putTransferPart(request: Request, env: Env, user: User, id: string, n: number): Promise<Response> {
  const t = await mine(env, user, id);
  if (t.status !== 'open') throw new ApiError(409, 'This upload is already finished.', 'bad_state');
  const count = partsOf(t);
  const sent = Number(request.headers.get('content-length') ?? NaN);
  const digest = request.headers.get('x-part-digest') ?? '';
  // A ZIP of files that do not shrink is a little larger than they were, so it may need one part more.
  if (!Number.isInteger(n) || n < 1 || n > count + t.packed) throw new ApiError(400, 'Unknown part.', 'bad_part');
  const right = t.packed ? sent > 0 && sent <= t.part_size : sent === (n < count ? t.part_size : t.size - (count - 1) * t.part_size);
  if (!right || !request.body || !/^[0-9a-f]{32}$/.test(digest)) throw new ApiError(400, 'That part has the wrong size.', 'bad_part_size');
  let part: R2UploadedPart;
  try {
    // FixedLengthStream makes a short or long body an error instead of a stored bad part.
    part = await env.FILES.resumeMultipartUpload(keyOf(t), t.r2_upload_id).uploadPart(n, request.body.pipeThrough(new FixedLengthStream(sent)));
  } catch { throw new ApiError(502, 'That part did not arrive. Try it again.', 'part_failed'); }
  await env.DB.batch([
    env.DB.prepare('INSERT INTO transfer_parts (transfer_id, part, etag, bytes, digest) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (transfer_id, part) DO UPDATE SET etag = ?3, bytes = ?4, digest = ?5').bind(id, n, part.etag, sent, digest),
    env.DB.prepare('UPDATE transfers SET touched_at = ?2 WHERE id = ?1').bind(id, Date.now()),
  ]);
  return json({ ok: true });
}

export async function completeTransfer(request: Request, env: Env, user: User, id: string): Promise<Response> {
  const t = await mine(env, user, id);
  const input = await readJson(request);
  if (t.status !== 'open') return json(await view(request, env, t)); // asked again, because the first answer was lost
  const count = t.packed ? Number(input.parts) : partsOf(t);
  const size = t.packed ? Number(input.size) : t.size;
  const { results } = await env.DB.prepare('SELECT part, etag, bytes FROM transfer_parts WHERE transfer_id = ?1 AND part <= ?2 ORDER BY part').bind(id, count || 0).all<{ part: number; etag: string; bytes: number }>();
  const whole = results.length > 0 && results.length === count && results.every((r, i) => r.part === i + 1 && (i === count - 1 || r.bytes === t.part_size));
  if (!whole || results.reduce((sum, r) => sum + r.bytes, 0) !== size) throw new ApiError(409, 'Some parts are missing.', 'incomplete');
  try {
    await env.FILES.resumeMultipartUpload(keyOf(t), t.r2_upload_id).complete(results.map((r) => ({ partNumber: r.part, etag: r.etag })));
  } catch (e) {
    // The first "complete" may have worked with its reply lost; the size check below decides.
    if (!(await env.FILES.head(keyOf(t)))) throw e;
  }
  const stored = await env.FILES.head(keyOf(t));
  if (stored?.size !== size) { await dropTransfer(env, t); throw new ApiError(422, 'The file did not arrive whole. Send it again.', 'mismatch'); }
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`UPDATE transfers SET status = 'ready', size = ?2, done_at = ?3, expires_at = ?4 WHERE id = ?1 AND status = 'open'`).bind(id, size, now, now + WAIT_MS),
    env.DB.prepare('DELETE FROM transfer_parts WHERE transfer_id = ?').bind(id),
  ]);
  log('transfer.stored', { mb: Math.round(size / MB) });
  return json(await view(request, env, await mine(env, user, id)));
}

/** Make the link, with its end and its code. Asking again changes both, and the old code stops working. */
export async function linkTransfer(request: Request, env: Env, user: User, id: string): Promise<Response> {
  const input = await readJson(request);
  const t = await mine(env, user, id);
  const days = Number(input.days);
  if (!LINK_DAYS.includes(days)) throw new ApiError(400, 'A link lasts a day, a week or a month.', 'bad_days');
  if (t.status === 'open') throw new ApiError(409, 'This file is still uploading.', 'bad_state');
  if (t.status === 'stopped') throw new ApiError(403, 'This link was stopped.', 'stopped');
  const code = input.code === false ? '' : random(SAFE, 8);
  const expires = Math.min(Date.now() + days * DAY_MS, t.done_at + OLDEST_MS);
  await env.DB.prepare(`UPDATE transfers SET status = 'shared', expires_at = ?2, code = ?3, tries = 0, locked_at = 0 WHERE id = ?1 AND status IN ('ready', 'shared')`)
    .bind(id, expires, code ? await seal(env, keyOf(t), code) : '').run();
  return json(await view(request, env, await mine(env, user, id)));
}

/** The room for files sent with a link, unfinished uploads included. It is apart from the storage for kept files. */
export async function sharedView(env: Env, user: User) {
  const row = await env.DB.prepare(`SELECT COALESCE(SUM(size), 0) AS used, COALESCE(SUM(status != 'open'), 0) AS files FROM transfers WHERE user_id = ?1 AND expires_at > ?2`).bind(user.id, Date.now()).first<{ used: number; files: number }>();
  return { ...row!, limit: TIERS[await tierOf(env, user)].shareBytes };
}

export async function listTransfers(request: Request, env: Env, user: User): Promise<Response> {
  const { results } = await env.DB.prepare(`SELECT * FROM transfers WHERE user_id = ?1 AND status != 'open' AND expires_at > ?2 ORDER BY created_at DESC LIMIT 500`).bind(user.id, Date.now()).all<Transfer>();
  return json({ used: await usedBy(env, user.id), limit: TIERS[await tierOf(env, user)].shareBytes, files: await Promise.all(results.map((t) => view(request, env, t))) });
}

export async function deleteTransfer(env: Env, user: User, id: string): Promise<Response> {
  const t = await env.DB.prepare('SELECT * FROM transfers WHERE id = ?1 AND user_id = ?2').bind(id, user.id).first<Transfer>();
  if (t) await dropTransfer(env, t);
  return json({ ok: true });
}

/** The bytes first: if that fails the row stays, and the sweep tries again. */
export async function dropTransfer(env: Env, t: Transfer): Promise<void> {
  if (t.status === 'open' && t.r2_upload_id) { try { await env.FILES.resumeMultipartUpload(keyOf(t), t.r2_upload_id).abort(); } catch { /* already finished or aborted */ } }
  await env.FILES.delete(keyOf(t));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM transfer_parts WHERE transfer_id = ?').bind(t.id),
    env.DB.prepare('DELETE FROM transfer_reports WHERE transfer_id = ?').bind(t.id),
    env.DB.prepare('DELETE FROM transfers WHERE id = ?').bind(t.id),
  ]);
}
export async function dropTransfersOf(env: Env, userId: string): Promise<void> {
  const { results } = await env.DB.prepare('SELECT * FROM transfers WHERE user_id = ?').bind(userId).all<Transfer>();
  for (const t of results) await dropTransfer(env, t);
}
export async function sweepTransfers(env: Env, now: number): Promise<void> {
  const { results } = await env.DB.prepare('SELECT * FROM transfers WHERE expires_at < ? LIMIT 100').bind(now).all<Transfer>();
  for (const t of results) await dropTransfer(env, t);
}

/* ---- the person with the link ---- */

const ENDED = () => new ApiError(410, 'This link has ended.', 'ended');
/** A link works while its owner may use the site. */
async function live(env: Env, id: string): Promise<Transfer | null> {
  return env.DB.prepare(`SELECT t.* FROM transfers t JOIN "user" u ON u.id = t.user_id WHERE t.id = ?1 AND t.status = 'shared' AND t.expires_at > ?2 AND COALESCE(u.suspended, 0) = 0`).bind(id, Date.now()).first<Transfer>();
}

const bytes = new TextEncoder();
const signer = async (env: Env) => crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', bytes.encode(`${secretOf(env)}|file download`)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
const sign = async (env: Env, t: Transfer, until: number) => [...new Uint8Array(await crypto.subtle.sign('HMAC', await signer(env), bytes.encode(`${t.id}|${t.code}|${until}`)))].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function openInfo(env: Env, id: string): Promise<Response> {
  const t = await live(env, id);
  if (!t) throw ENDED();
  return json({ needsCode: Boolean(t.code), expires: t.expires_at });
}

/** The name, the size and a download address that works for a day, in exchange for the code. */
export async function openTransfer(request: Request, env: Env, id: string): Promise<Response> {
  if (request.headers.get('origin') !== new URL(request.url).origin) throw new ApiError(403, 'This request came from another site.', 'cross_site');
  const given = str((await readJson(request)).code).toUpperCase().replace(/[^0-9A-Z]/g, '');
  const t = await live(env, id);
  if (!t) throw ENDED();
  if (t.code) {
    // The try is counted before it is checked, in one statement, so many at once cannot slip past the limit.
    const now = Date.now();
    const may = await env.DB.prepare(
      `UPDATE transfers SET tries = CASE WHEN locked_at < ?2 THEN 1 ELSE tries + 1 END, locked_at = CASE WHEN locked_at < ?2 THEN ?3 ELSE locked_at END
       WHERE id = ?1 AND (tries < ?4 OR locked_at < ?2) RETURNING tries`,
    ).bind(id, now - LOCK_MS, now, TRIES).first();
    if (!may) throw new ApiError(429, 'Too many tries. Wait 15 minutes.', 'locked');
    const code = await unseal(env, keyOf(t), t.code).catch(() => '');
    if (!code || !same(code, given)) throw new ApiError(403, 'That code is not right.', 'bad_code');
    await env.DB.prepare('UPDATE transfers SET tries = 0, locked_at = 0 WHERE id = ?').bind(id).run();
  }
  const until = Math.min(t.expires_at, Date.now() + DOWNLOAD_MS);
  return json({ name: t.name, size: t.size, expires: t.expires_at, url: `/api/open/${id}/file?until=${until}&key=${await sign(env, t, until)}` });
}

export async function openFile(request: Request, env: Env, id: string): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const until = Number(q.get('until'));
  const t = await live(env, id);
  if (!t) throw ENDED();
  // The code is part of what is signed, so making a new one ends the downloads of the old one.
  if (!(until > Date.now()) || !same(await sign(env, t, until), q.get('key') ?? '')) throw new ApiError(403, 'Open the link again.', 'old_address');
  return sendFile(request, env, t);
}
export async function ownFile(request: Request, env: Env, user: User, id: string): Promise<Response> {
  const t = await mine(env, user, id);
  if (!['ready', 'shared'].includes(t.status)) throw new ApiError(409, 'This file cannot be downloaded.', 'bad_state');
  return sendFile(request, env, t);
}

/** One range at a time, which is how a browser carries on with a download that was interrupted. */
export function rangeOf(header: string | null, size: number): { offset: number; length: number } | 'whole' | 'none' {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return 'whole';
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return from > to ? 'none' : { offset: from, length: to - from + 1 };
}
async function sendFile(request: Request, env: Env, t: Transfer): Promise<Response> {
  const head = await env.FILES.head(keyOf(t));
  if (!head) throw ENDED();
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store', 'Accept-Ranges': 'bytes', ETag: head.httpEtag, 'X-Robots-Tag': 'noindex',
    'Content-Disposition': attachment(t.name), 'Content-Length': String(head.size),
  };
  if (request.method === 'HEAD') return new Response(null, { headers });
  const still = request.headers.get('if-range');
  const range = still && still !== head.httpEtag ? 'whole' : rangeOf(request.headers.get('range'), head.size);
  if (range === 'none') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${head.size}` } });
  const object = await env.FILES.get(keyOf(t), range === 'whole' ? {} : { range });
  if (!object) throw ENDED();
  if (range === 'whole') return new Response(object.body, { headers });
  return new Response(object.body, { status: 206, headers: { ...headers, 'Content-Length': String(range.length), 'Content-Range': `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}` } });
}

/** Anybody with the link can say that something is wrong with the file. The owner of the site hears about the first one. */
export async function reportTransfer(request: Request, env: Env, id: string): Promise<Response> {
  if (request.headers.get('origin') !== new URL(request.url).origin) throw new ApiError(403, 'This request came from another site.', 'cross_site');
  const reason = str((await readJson(request)).reason).replace(/\p{Cc}/gu, ' ').trim().slice(0, 300);
  if (!reason) throw new ApiError(400, 'Say what is wrong.', 'empty');
  const t = await live(env, id);
  if (!t) throw ENDED();
  await countUse(env, `ip:${(await sha256(network(request.headers.get('cf-connecting-ip') ?? ''))).slice(0, 32)}`, 'report', 10, 'You have sent many reports today. Try again tomorrow.');
  const known = await env.DB.prepare('SELECT COUNT(*) AS n FROM transfer_reports WHERE transfer_id = ?').bind(id).first<{ n: number }>();
  if (known!.n < 50) await env.DB.prepare('INSERT INTO transfer_reports (id, transfer_id, reason, created_at) VALUES (?1, ?2, ?3, ?4)').bind(crypto.randomUUID(), id, reason, Date.now()).run();
  const owner = env.ADMIN_EMAILS.split(',')[0].trim();
  if (!known!.n && owner) waitUntil(sendMail(env, owner, mails.reported(`${new URL(request.url).origin}/settings/reports`)));
  return json({ ok: true });
}

/* ---- the page behind the link ---- */

/** The app's own page, with what a chat app reads to draw a preview. With a code, the name of the file stays private. */
export async function transferPage(request: Request, env: Env, id: string): Promise<Response> {
  const { origin } = new URL(request.url);
  const t = id ? await live(env, id) : null;
  const title = t ? (t.code ? 'A file for you' : t.name) : 'This link has ended';
  const page = await env.ASSETS.fetch(new Request(`${origin}/`));
  const tags: Array<['name' | 'property', string, string]> = [
    ['name', 'robots', 'noindex'], ['name', 'description', 'Open it on Stationarry'],
    ['property', 'og:type', 'website'], ['property', 'og:site_name', 'Stationarry'], ['property', 'og:title', title], ['property', 'og:description', 'Open it on Stationarry'],
    ...(t ? [['property', 'og:url', `${origin}/d/${t.id}`], ['property', 'og:image', `${origin}/share-preview.png`], ['property', 'og:image:width', '1200'], ['property', 'og:image:height', '630'],
      ['name', 'twitter:card', 'summary_large_image'], ['name', 'twitter:title', title], ['name', 'twitter:image', `${origin}/share-preview.png`]] as Array<['name' | 'property', string, string]> : []),
  ];
  const out = new HTMLRewriter()
    .on('title', { element: (e) => { e.setInnerContent(`${title} · Stationarry`); } })
    .on('head', { element: (e) => { for (const [kind, key, value] of tags) e.append(`<meta ${kind}="${key}" content="${escape(value)}">`, { html: true }); } })
    .transform(page);
  // The link must not be passed on to other sites, nor kept by anybody on the way.
  return new Response(out.body, { status: t ? 200 : 410, headers: { ...(env.ENVIRONMENT === 'local' ? localHeaders(page) : PAGE_HEADERS), 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' } });
}
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** While developing, the page needs what the development server allows, which is more than the real one does. */
const localHeaders = (page: Response): Record<string, string> => ({ 'Content-Security-Policy': page.headers.get('content-security-policy') ?? "frame-ancestors 'none'" });

/* ---- the owner of the site ---- */

export async function listReports(request: Request, env: Env): Promise<Response> {
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.name, t.size, t.status, t.expires_at, u.email, u.id AS user_id, COUNT(r.id) AS reports, MAX(r.created_at) AS last, GROUP_CONCAT(r.reason, char(10)) AS reasons
     FROM transfer_reports r JOIN transfers t ON t.id = r.transfer_id JOIN "user" u ON u.id = t.user_id GROUP BY t.id ORDER BY (t.status = 'stopped'), last DESC LIMIT 100`,
  ).all<{ id: string; name: string; size: number; status: string; expires_at: number; email: string; user_id: string; reports: number; last: number; reasons: string }>();
  const { origin } = new URL(request.url);
  return json({ rows: results.map((r) => ({ id: r.id, name: r.name, size: r.size, stopped: r.status === 'stopped', expires: r.expires_at, email: r.email, userId: r.user_id, reports: r.reports, last: r.last, reasons: r.reasons.split('\n').slice(0, 10), link: `${origin}/d/${r.id}` })) });
}
/** "stop" ends the link at once, for good. "ignore" forgets the reports. */
export async function settleReport(env: Env, id: string, what: string): Promise<void> {
  if (what !== 'stop' && what !== 'ignore') throw new ApiError(400, 'Choose what to do with it.', 'bad_action');
  const done = what === 'stop'
    ? await env.DB.prepare(`UPDATE transfers SET status = 'stopped' WHERE id = ? AND status IN ('ready', 'shared')`).bind(id).run()
    : await env.DB.prepare('DELETE FROM transfer_reports WHERE transfer_id = ?').bind(id).run();
  if (!done.meta.changes) throw new ApiError(404, 'That file is no longer here.', 'not_found');
}
