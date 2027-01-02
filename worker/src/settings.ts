/**
 * Runtime-editable settings, stored in D1 and overlaid onto the environment. Only the allowlisted,
 * non-secret keys below are ever applied — never AUTH_SECRET, ADMIN_EMAILS, PUBLIC_ORIGIN, the
 * sign-in/Stripe/Cloudflare secrets, or anything that decides who may act. The overlaid object is
 * cached per isolate so better-auth (which caches on the env's identity) is not rebuilt every request.
 */

/** Numeric limits an administrator may tune without a redeploy. */
const NUMERIC = ['FREE_MAX_MB', 'FREE_MAX_SECONDS', 'FREE_LINKS_DAILY', 'FREE_SITE_DAILY', 'JOBS_USER_DAILY', 'MEDIA_USER_DAILY', 'CONVERT_USER_DAILY', 'MAX_TRANSCRIBE_MB', 'MAX_CONVERT_MB', 'SHARE_SITE_DAILY', 'MAIL_SITE_DAILY', 'SHARE_MONTH_GB', 'SHARE_SITE_DAY_GB', 'SHARE_MAIL_DAILY'] as const;
/** On/off switches for whole services, plus a site-wide maintenance pause. */
const FLAGS = ['SERVICE_CONVERT', 'SERVICE_VIDEO', 'SERVICE_MESSAGES', 'SERVICE_SHARING', 'MAINTENANCE'] as const;
/** Free-text settings that are safe to show (never secret). */
const TEXT = ['SUPPORT_EMAIL'] as const;

export const SETTING_KEYS = [...NUMERIC, ...FLAGS, ...TEXT] as const;
export type SettingKey = typeof SETTING_KEYS[number];
const ALLOWED = new Set<string>(SETTING_KEYS);
export const isSettingKey = (k: string): k is SettingKey => ALLOWED.has(k);
export const settingKind = (k: SettingKey): 'number' | 'flag' | 'text' =>
  (NUMERIC as readonly string[]).includes(k) ? 'number' : (FLAGS as readonly string[]).includes(k) ? 'flag' : 'text';

const get = (env: Env, key: string): string => String((env as unknown as Record<string, unknown>)[key] ?? '');
/** A whole service is on unless explicitly switched off. */
export const serviceOn = (env: Env, name: 'CONVERT' | 'VIDEO' | 'MESSAGES' | 'SHARING'): boolean => get(env, `SERVICE_${name}`) !== 'off';
export const maintenanceOn = (env: Env): boolean => get(env, 'MAINTENANCE') === 'on';

const TTL_MS = 15_000;
let cache: { base: Env; env: Env; at: number } | null = null;

/**
 * An env with the stored overrides applied. When there is nothing to override the original env is
 * returned unchanged, so better-auth keeps its per-isolate cache. A read failure (e.g. the table is
 * missing) leaves the plain environment in place.
 */
export async function withSettings(env: Env): Promise<Env> {
  if (cache && cache.base === env && Date.now() - cache.at < TTL_MS) return cache.env;
  let merged = env;
  try {
    const over = await readSettings(env);
    if (Object.keys(over).length) merged = { ...env, ...over } as Env;
  } catch { /* run on the plain environment */ }
  cache = { base: env, env: merged, at: Date.now() };
  return merged;
}

/** Drop the cache so a just-written setting is visible in this isolate at once. */
export const bustSettings = () => { cache = null; };

/** The stored overrides, allowlisted. */
export async function readSettings(env: Env): Promise<Record<string, string>> {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const out: Record<string, string> = {};
  for (const { key, value } of results) if (ALLOWED.has(key)) out[key] = value;
  return out;
}

/** What each setting is right now: its stored override if any, otherwise the environment default. */
export async function settingsView(env: Env): Promise<Array<{ key: SettingKey; kind: ReturnType<typeof settingKind>; value: string; overridden: boolean }>> {
  const over = await readSettings(env);
  return SETTING_KEYS.map((key) => ({ key, kind: settingKind(key), value: key in over ? over[key] : get(env, key), overridden: key in over }));
}

/** Store or clear one setting. An empty value removes the override, restoring the deployed default. */
export async function putSetting(env: Env, key: SettingKey, value: string): Promise<void> {
  if (value === '') await env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(key).run();
  else await env.DB.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (key) DO UPDATE SET value = ?2, updated_at = ?3').bind(key, value, Date.now()).run();
  bustSettings();
}
