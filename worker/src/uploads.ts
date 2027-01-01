/**
 * Resumable uploads. The browser sends bounded chunks through the Worker, which writes them
 * to a private R2 multipart upload. Clients only ever see an upload id; the object key,
 * owner, size and type are fixed when the session is created.
 */
import type { User } from './auth.ts';
import { ApiError, DAY_MS, countUse, int, json, readJson, str } from './http.ts';
import { MADE_BY, cleanName, kindOf } from './files.ts';
import { RANK, TIERS, allow, tierOf } from './plan.ts';

export type Upload = {
  id: string; user_id: string; purpose: string; file_name: string; size: number; part_size: number;
  r2_key: string; r2_upload_id: string; status: string; created_at: number; expires_at: number; made_by: string | null;
};

const MB = 1024 * 1024;
export const PART_SIZE = 8 * MB; // R2 needs at least 5 MiB for every part but the last
const TTL_MS = DAY_MS;
const MAX_OPEN = 5;
const MAX_STORED = 3 * 1024 * MB;

const MEDIA_EXT = /\.(mp4|m4v|mov|webm|mkv|avi|mpe?g|ts|mts|3gp|flv|wmv|asf|mp3|m4a|aac|wav|flac|ogg|oga|ogv|opus|amr|aiff?|caf)$/i;
const CONVERT_EXT = /\.(docx?|docm|dotx?|odt|rtf|txt|md|csv|xlsx?|xlsm|ods|pptx?|pptm|pps|ppsx|odp|key|pages|numbers|pub|wpd|html?|xps|pdf|ai|eps|cr2|cr3|nef|arw|dng|orf|rw2|raf|raw|3fr|erf|mrw|pef|dcr|kdc|jpe?g|jfif|png|webp|gif|bmp|ico|tiff?|hei[cf]|avif|psd|psb|xcf|tga|pcx|ppm)$/i;

export const limits = (env: Env) => ({
  transcribe: int(env.MAX_TRANSCRIBE_MB, 1024) * MB,
  convert: int(env.MAX_CONVERT_MB, 100) * MB,
  /** The same for people on Max and Premium. */
  convertMax: Math.max(int(env.MAX_CONVERT_MB, 100), int(env.MAX_PLAN_CONVERT_MB, 1024)) * MB,
});
/** The largest document this person may convert on the server. */
export const convertLimit = async (env: Env, user: User) => (RANK[await tierOf(env, user)] >= RANK.max ? limits(env).convertMax : limits(env).convert);

const partCount = (u: Upload) => Math.ceil(u.size / u.part_size);
const partLength = (u: Upload, n: number) => (n < partCount(u) ? u.part_size : u.size - (partCount(u) - 1) * u.part_size);

export async function createUpload(request: Request, env: Env, user: User): Promise<Response> {
  const input = await readJson(request);
  const purpose = str(input.purpose);
  const name = cleanName(input.name);
  const size = Number(input.size);
  if (purpose === 'keep') return createKept(env, user, name, size, MADE_BY.includes(str(input.by)) ? str(input.by) : null);
  const max = purpose === 'transcribe' ? limits(env).transcribe : purpose === 'convert' ? await convertLimit(env, user) : 0;
  if (!max) throw new ApiError(400, 'Unknown upload purpose.', 'bad_purpose');
  if (!Number.isSafeInteger(size) || size <= 0) throw new ApiError(400, 'That file is empty.', 'bad_size');
  if (size > max) throw new ApiError(413, `Files can be up to ${Math.round(max / MB)} MB.`, 'too_large');
  if (!(purpose === 'transcribe' ? MEDIA_EXT : CONVERT_EXT).test(name)) throw new ApiError(415, 'This file type is not supported.', 'bad_type');

  await allow(env, user, size);

  const id = crypto.randomUUID();
  const key = `uploads/${id}`;
  const now = Date.now();
  // Reserve quota first, atomically, then open the multipart upload.
  const reserved = await env.DB.prepare(
    `INSERT INTO uploads (id, user_id, purpose, file_name, size, part_size, r2_key, r2_upload_id, status, created_at, expires_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, '', 'open', ?8, ?9
     WHERE (SELECT COUNT(*) FROM uploads WHERE user_id = ?2 AND purpose != 'keep' AND status != 'deleted') < ?10
       AND (SELECT COALESCE(SUM(size), 0) FROM uploads WHERE user_id = ?2 AND purpose != 'keep' AND status != 'deleted') + ?5 <= ?11`,
  ).bind(id, user.id, purpose, name, size, PART_SIZE, key, now, now + TTL_MS, MAX_OPEN, MAX_STORED).run();
  if (!reserved.meta.changes) throw new ApiError(429, 'You have too many unfinished uploads. Cancel one or wait a while.', 'upload_quota');
  return openMultipart(env, id, key, size, now + TTL_MS);
}

async function openMultipart(env: Env, id: string, key: string, size: number, expiresAt: number): Promise<Response> {
  const multipart = await env.FILES.createMultipartUpload(key, { httpMetadata: { contentType: 'application/octet-stream' } });
  await env.DB.prepare('UPDATE uploads SET r2_upload_id = ? WHERE id = ?').bind(multipart.uploadId, id).run();
  return json({ id, partSize: PART_SIZE, parts: Math.ceil(size / PART_SIZE), expiresAt }, 201);
}

/** A finished file somebody wants kept in their storage. Room is taken in the same statement that checks for it. */
async function createKept(env: Env, user: User, name: string, size: number, by: string | null): Promise<Response> {
  const tier = TIERS[await tierOf(env, user)];
  if (!Number.isSafeInteger(size) || size <= 0) throw new ApiError(400, 'That file is empty.', 'bad_size');
  if (!kindOf(name)) throw new ApiError(415, 'This file type cannot be stored.', 'bad_type');
  if (size > tier.fileBytes) throw new ApiError(413, `On your plan, a stored file can be up to ${Math.round(tier.fileBytes / MB)} MB.`, 'too_large');
  await countUse(env, user.id, 'keep', 500, 'You have saved a lot of files today. Try again tomorrow.');
  const id = crypto.randomUUID();
  const key = `uploads/${id}`;
  const now = Date.now();
  const expires = now + tier.keepHours * 60 * 60_000;
  const reserved = await env.DB.prepare(
    `INSERT INTO uploads (id, user_id, purpose, file_name, size, part_size, r2_key, r2_upload_id, status, created_at, expires_at, made_by)
     SELECT ?1, ?2, 'keep', ?3, ?4, ?5, ?6, '', 'open', ?7, ?8, ?10
     WHERE (SELECT COALESCE(SUM(size), 0) FROM uploads WHERE user_id = ?2 AND purpose = 'keep' AND status != 'deleted' AND expires_at > ?7) + ?4 <= ?9
       AND (SELECT COUNT(*) FROM uploads WHERE user_id = ?2 AND purpose = 'keep' AND status != 'deleted') < 2000`,
  ).bind(id, user.id, name, size, PART_SIZE, key, now, expires, tier.storageBytes, by).run();
  if (!reserved.meta.changes) throw new ApiError(413, 'Your storage is full. Delete some files on your account page, or upgrade.', 'storage_full');
  return openMultipart(env, id, key, size, expires);
}

export async function ownedUpload(env: Env, user: User, id: string, status?: string): Promise<Upload> {
  const row = await env.DB.prepare(`SELECT * FROM uploads WHERE id = ? AND user_id = ? AND status != 'deleted'`).bind(id, user.id).first<Upload>();
  if (!row) throw new ApiError(404, 'Upload not found.', 'not_found');
  if (row.expires_at < Date.now()) throw new ApiError(410, 'This upload has expired. Start again.', 'expired');
  if (status && row.status !== status) throw new ApiError(409, status === 'ready' ? 'This upload is not finished yet.' : 'This upload is already finished.', 'bad_state');
  return row;
}

export async function getUpload(env: Env, user: User, id: string): Promise<Response> {
  const u = await ownedUpload(env, user, id);
  const { results } = await env.DB.prepare('SELECT part FROM upload_parts WHERE upload_id = ? ORDER BY part').bind(id).all<{ part: number }>();
  return json({ id, name: u.file_name, size: u.size, status: u.status, partSize: u.part_size, parts: partCount(u), received: results.map((r) => r.part), expiresAt: u.expires_at });
}

export async function putPart(request: Request, env: Env, user: User, id: string, n: number): Promise<Response> {
  const u = await ownedUpload(env, user, id, 'open');
  if (!Number.isInteger(n) || n < 1 || n > partCount(u)) throw new ApiError(400, 'Unknown part.', 'bad_part');
  const expected = partLength(u, n);
  if (Number(request.headers.get('content-length')) !== expected || !request.body) throw new ApiError(400, 'That part has the wrong size.', 'bad_part_size');
  let part: R2UploadedPart;
  try {
    // FixedLengthStream makes a short or long body an error instead of a stored bad part.
    part = await env.FILES.resumeMultipartUpload(u.r2_key, u.r2_upload_id).uploadPart(n, request.body.pipeThrough(new FixedLengthStream(expected)));
  } catch { throw new ApiError(502, 'That part did not arrive. Try it again.', 'part_failed'); }
  await env.DB.prepare('INSERT INTO upload_parts (upload_id, part, etag, size) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (upload_id, part) DO UPDATE SET etag = ?3, size = ?4')
    .bind(id, n, part.etag, expected).run();
  return json({ ok: true, part: n });
}

export async function completeUpload(env: Env, user: User, id: string): Promise<Response> {
  const u = await ownedUpload(env, user, id);
  if (u.status === 'ready') return json({ ok: true, id, size: u.size }); // a retried "complete"
  const { results } = await env.DB.prepare('SELECT part, etag FROM upload_parts WHERE upload_id = ? ORDER BY part').bind(id).all<{ part: number; etag: string }>();
  if (results.length !== partCount(u)) throw new ApiError(409, 'Some parts are missing.', 'incomplete', { received: results.map((r) => r.part) });
  try {
    await env.FILES.resumeMultipartUpload(u.r2_key, u.r2_upload_id).complete(results.map((r) => ({ partNumber: r.part, etag: r.etag })));
  } catch (e) {
    // The first "complete" may have worked with its reply lost; the size check below decides.
    if (!(await env.FILES.head(u.r2_key))) throw e;
  }
  const stored = await env.FILES.head(u.r2_key);
  if (!stored || stored.size !== u.size) { await deleteUpload(env, u); throw new ApiError(422, 'The uploaded file did not match. Start again.', 'mismatch'); }
  await env.DB.prepare(`UPDATE uploads SET status = 'ready' WHERE id = ? AND status = 'open'`).bind(id).run();
  return json({ ok: true, id, size: stored.size });
}

/** Remove the stored bytes and close the session. Safe to repeat. */
export async function deleteUpload(env: Env, u: Upload): Promise<void> {
  if (u.status === 'open' && u.r2_upload_id) { try { await env.FILES.resumeMultipartUpload(u.r2_key, u.r2_upload_id).abort(); } catch { /* already finished or aborted */ } }
  await env.FILES.delete(u.r2_key);
  await env.DB.batch([
    env.DB.prepare(`UPDATE uploads SET status = 'deleted', file_name = '' WHERE id = ?`).bind(u.id),
    env.DB.prepare('DELETE FROM upload_parts WHERE upload_id = ?').bind(u.id),
  ]);
}

export async function cancelUpload(env: Env, user: User, id: string): Promise<Response> {
  const u = await env.DB.prepare(`SELECT * FROM uploads WHERE id = ? AND user_id = ? AND status != 'deleted'`).bind(id, user.id).first<Upload>();
  if (!u) throw new ApiError(404, 'Upload not found.', 'not_found');
  if (await env.DB.prepare(`SELECT 1 FROM jobs WHERE upload_id = ? AND status IN ('queued','running')`).bind(id).first()) throw new ApiError(409, 'This file is being processed.', 'in_use');
  await deleteUpload(env, u);
  return json({ ok: true });
}
