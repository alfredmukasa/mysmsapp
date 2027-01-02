/**
 * Cloud storage for finished files. A kept file is an upload with purpose 'keep': it is sent with
 * the same resumable upload, read back only by its owner, and deleted by the sweep when it expires.
 */
import type { User } from './auth.ts';
import { ApiError, json, str } from './http.ts';
import { TIERS, tierOf } from './plan.ts';
import type { Upload } from './uploads.ts';

export type KindId = 'pdf' | 'document' | 'image' | 'media' | 'text';
const EXT: Array<[KindId, RegExp]> = [
  ['pdf', /\.pdf$/i],
  ['document', /\.(docx?|docm|dotx?|odt|rtf|csv|xlsx?|xlsm|ods|pptx?|pptm|pps|ppsx|odp|key|pages|numbers|zip)$/i],
  ['image', /\.(jpe?g|jfif|png|webp|gif|bmp|tiff?|hei[cf]|avif)$/i],
  ['media', /\.(mp4|m4v|mov|webm|mkv|mp3|m4a|aac|wav|flac|ogg|opus)$/i],
  ['text', /\.(txt|md)$/i],
];
/** Null for a kind of file this app never makes. */
export const kindOf = (name: string): KindId | null => EXT.find(([, r]) => r.test(name))?.[0] ?? null;

const FOLDERS: Array<{ id: string; name: string; kinds: KindId[] }> = [
  { id: 'documents', name: 'Documents', kinds: ['pdf', 'document'] },
  { id: 'images', name: 'Images', kinds: ['image'] },
  { id: 'recordings', name: 'Recordings', kinds: ['media'] },
  { id: 'transcripts', name: 'Transcripts', kinds: ['text'] },
];

/** The tools whose finished files are kept, each with a folder of its own. */
export const MADE_BY = ['convert', 'compress', 'scan', 'video', 'transcript'];

type Kept = Pick<Upload, 'id' | 'file_name' | 'size' | 'created_at' | 'expires_at' | 'made_by'>;
async function kept(env: Env, userId: string): Promise<Kept[]> {
  const { results } = await env.DB.prepare(`SELECT id, file_name, size, created_at, expires_at, made_by FROM uploads WHERE user_id = ? AND purpose = 'keep' AND status = 'ready' AND expires_at > ? ORDER BY created_at DESC`)
    .bind(userId, Date.now()).all<Kept>();
  return results;
}

export async function storageView(env: Env, user: User) {
  const { storageBytes, keepHours } = TIERS[await tierOf(env, user)];
  const all = (await kept(env, user.id)).map((f) => ({ ...f, kind: kindOf(f.file_name) ?? 'document' }));
  const sum = (list: Kept[]) => ({ bytes: list.reduce((n, f) => n + f.size, 0), files: list.length });
  // An upload takes its room when it begins, so `used` holds unfinished ones too: it is what createKept checks.
  const taken = await env.DB.prepare(`SELECT COALESCE(SUM(size), 0) AS n FROM uploads WHERE user_id = ?1 AND purpose = 'keep' AND status != 'deleted' AND expires_at > ?2`).bind(user.id, Date.now()).first<{ n: number }>();
  return {
    used: taken!.n, limit: storageBytes, keepHours,
    kinds: EXT.map(([id]) => ({ id, ...sum(all.filter((f) => f.kind === id)) })),
    folders: FOLDERS.map(({ id, name, kinds }) => {
      const mine = all.filter((f) => kinds.includes(f.kind));
      return { id, name, ...sum(mine), nextDelete: mine.length ? Math.min(...mine.map((f) => f.expires_at)) : null };
    }).filter((f) => f.files),
  };
}

export async function listFiles(request: Request, env: Env, user: User): Promise<Response> {
  const folder = FOLDERS.find((f) => f.id === new URL(request.url).searchParams.get('folder'));
  if (!folder) throw new ApiError(400, 'Unknown folder.', 'bad_folder');
  const files = (await kept(env, user.id)).filter((f) => folder.kinds.includes(kindOf(f.file_name) ?? 'document'));
  return json({ files: files.map((f) => ({ id: f.id, name: f.file_name, size: f.size, deletesAt: f.expires_at })) });
}

/** Everything that is kept, newest first, and the tool each file came from. */
export async function keptFiles(env: Env, user: User): Promise<Response> {
  const files = await kept(env, user.id);
  return json({ keepHours: TIERS[await tierOf(env, user)].keepHours, files: files.map((f) => ({ id: f.id, name: f.file_name, size: f.size, deletesAt: f.expires_at, by: f.made_by ?? 'other' })) });
}

/** Always a download, never a page: the name and the bytes came from a person. */
export function attachment(name: string): string {
  const plain = name.replace(/[^\w .()-]/g, '_');
  const full = encodeURIComponent(name.replace(/\p{Surrogate}/gu, '_')).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${plain}"; filename*=UTF-8''${full}`;
}

export async function downloadFile(env: Env, user: User, id: string): Promise<Response> {
  const row = await env.DB.prepare(`SELECT * FROM uploads WHERE id = ? AND user_id = ? AND purpose = 'keep' AND status = 'ready' AND expires_at > ?`).bind(id, user.id, Date.now()).first<Upload>();
  const object = row && await env.FILES.get(row.r2_key);
  if (!row || !object) throw new ApiError(404, 'This file is no longer stored.', 'not_found');
  return new Response(object.body, { headers: {
    'Content-Type': 'application/octet-stream', 'Content-Length': String(object.size), 'Cache-Control': 'private, no-store',
    'Content-Disposition': attachment(row.file_name),
  } });
}

/** Everything in the person's folders, now. Files being worked on are left alone. */
export async function deleteFiles(env: Env, user: User): Promise<Response> {
  for (;;) {
    const { results } = await env.DB.prepare(`SELECT id, r2_key FROM uploads WHERE user_id = ? AND purpose = 'keep' AND status = 'ready' LIMIT 90`).bind(user.id).all<{ id: string; r2_key: string }>();
    if (!results.length) return json({ ok: true });
    await env.FILES.delete(results.map((r) => r.r2_key));
    const ids = results.map((_, i) => `?${i + 1}`).join(',');
    await env.DB.batch([
      env.DB.prepare(`UPDATE uploads SET status = 'deleted', file_name = '' WHERE id IN (${ids})`).bind(...results.map((r) => r.id)),
      env.DB.prepare(`DELETE FROM upload_parts WHERE upload_id IN (${ids})`).bind(...results.map((r) => r.id)),
    ]);
  }
}

/** Letters that change the direction of the text around them. In a name they can make `…exe.pdf` out of a program. */
const TURNERS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu;
export const cleanName = (name: unknown) => str(name).replace(TURNERS, '').replace(/[\\/\p{Cc}\p{Zl}\p{Zp}]/gu, '_').slice(-200);
