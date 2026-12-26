/** Shared request/response helpers. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly code = 'error', readonly extra: Record<string, unknown> = {}) { super(message); }
}

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store', ...headers } });

export const errorResponse = (e: ApiError) =>
  json({ ok: false, message: e.message, code: e.code, ...e.extra }, e.status);

export async function readJson(request: Request, limit = 16 * 1024): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) throw new ApiError(415, 'Send this request as JSON.', 'bad_type');
  const text = await readText(request, limit);
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* reported below */ }
  throw new ApiError(400, 'That request could not be read.', 'bad_json');
}

export async function readText(request: Request, limit: number): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new ApiError(413, 'That request is too large.', 'too_large'); }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export const str = (value: unknown) => (typeof value === 'string' ? value : '');
export const int = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && value !== '' && n >= 0 ? Math.floor(n) : fallback;
};

/** Signs sessions and email links. On this machine a fixed one will do. */
export const secretOf = (env: Env) => env.AUTH_SECRET || (env.ENVIRONMENT === 'local' ? 'only-for-this-machine-never-deployed-0123456789' : '');

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Structured diagnostics. Pass ids, codes and counts only: never message text, phone numbers or links. */
export const log = (event: string, fields: Record<string, string | number | boolean | null | undefined> = {}) =>
  console.log(JSON.stringify({ event, ...fields }));

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Count one use of a costly feature, atomically refusing it once the daily limit is reached. */
export async function countUse(env: Env, userId: string, kind: string, limit: number, refusal = 'You have reached today’s limit for this tool.'): Promise<void> {
  if (limit > 0) {
    const day = new Date().toISOString().slice(0, 10);
    const row = await env.DB.prepare(
      `INSERT INTO usage_daily (user_id, day, kind, count) VALUES (?1, ?2, ?3, 1)
       ON CONFLICT (user_id, day, kind) DO UPDATE SET count = count + 1 WHERE count < ?4 RETURNING count`,
    ).bind(userId, day, kind, limit).first();
    if (row) return;
  }
  throw new ApiError(429, refusal, 'quota');
}

/**
 * Who a public request counts against. One home or server usually gets a whole IPv6 block (/56),
 * so counting single addresses would let one visitor start again as often as they like.
 */
export function network(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (v4) return v4[1];
  if (!ip.includes(':')) return ip || 'unknown';
  const [head, tail] = ip.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((g) => g.padStart(4, '0')).join('').slice(0, 14)}/56`;
}

/** Give a use back when the request was turned away before any work was done. */
export async function returnUse(env: Env, userId: string, kind: string): Promise<void> {
  await env.DB.prepare('UPDATE usage_daily SET count = count - 1 WHERE user_id = ?1 AND day = ?2 AND kind = ?3 AND count > 0')
    .bind(userId, new Date().toISOString().slice(0, 10), kind).run();
}
