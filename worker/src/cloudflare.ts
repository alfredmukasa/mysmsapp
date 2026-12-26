/**
 * Writing the sign-in and payment keys into Cloudflare's own Worker-secret store through its API.
 * The panel only ever sets a secret or checks whether one is set; it never reads a value back.
 * Needs CF_API_TOKEN, CF_ACCOUNT_ID and CF_SCRIPT_NAME, which the owner sets once with the cf CLI.
 * Setting a secret rolls the Worker to a new version, so a change takes about a minute to take effect.
 */
import { ApiError, log } from './http.ts';

/**
 * The only secrets the panel may write. AUTH_SECRET, ADMIN_EMAILS and the Cloudflare token itself
 * are deliberately excluded: rotating AUTH_SECRET would reset every free try and sign everyone out,
 * and ADMIN_EMAILS decides who may act here at all.
 */
export const CF_SECRET_KEYS = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'APPLE_CLIENT_ID', 'APPLE_CLIENT_SECRET', 'FACEBOOK_CLIENT_ID', 'FACEBOOK_CLIENT_SECRET', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'] as const;
export type CfSecretKey = typeof CF_SECRET_KEYS[number];
const ALLOWED = new Set<string>(CF_SECRET_KEYS);
export const isCfSecretKey = (k: string): k is CfSecretKey => ALLOWED.has(k);

const field = (env: Env, key: string): string => String((env as unknown as Record<string, unknown>)[key] ?? '');
export const cfConfigured = (env: Env) => Boolean(field(env, 'CF_API_TOKEN') && field(env, 'CF_ACCOUNT_ID') && field(env, 'CF_SCRIPT_NAME'));

const API = 'https://api.cloudflare.com/client/v4';
/** The live endpoint, or a local stand-in used by tests and development (LOCAL_CF). */
const endpoint = (env: Env) => {
  const local = field(env, 'LOCAL_CF');
  if (env.ENVIRONMENT === 'local' && local) return `${local.replace(/\/$/, '')}/secrets`;
  return `${API}/accounts/${field(env, 'CF_ACCOUNT_ID')}/workers/scripts/${field(env, 'CF_SCRIPT_NAME')}/secrets`;
};

type CfResult<T> = { success?: boolean; result?: T; errors?: Array<{ message?: string }> };
async function cf<T>(env: Env, init: RequestInit): Promise<T> {
  const res = await fetch(endpoint(env), { ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${field(env, 'CF_API_TOKEN')}`, ...(init.headers ?? {}) } });
  const data = (await res.json().catch(() => ({}))) as CfResult<T>;
  if (!res.ok || data.success === false) {
    // The token or account is wrong, or Cloudflare refused. Never log the token or the value.
    log('cloudflare.api_failed', { status: res.status });
    throw new ApiError(502, 'Cloudflare did not accept the change. Check the API token, account and script name, then try again.', 'cf_failed');
  }
  return data.result as T;
}

/**
 * Which of the allowlisted secrets are set. With a Cloudflare token connected this asks Cloudflare
 * for the secret names; without one it falls back to whether the value is bound to this Worker now.
 * Either way, no value is ever returned.
 */
export async function cfSecretsStatus(env: Env): Promise<{ connected: boolean; secrets: Array<{ key: CfSecretKey; set: boolean }> }> {
  if (!cfConfigured(env)) return { connected: false, secrets: CF_SECRET_KEYS.map((key) => ({ key, set: Boolean(field(env, key)) })) };
  const list = (await cf<Array<{ name: string }>>(env, { method: 'GET' })) ?? [];
  const names = new Set(list.map((s) => s.name));
  return { connected: true, secrets: CF_SECRET_KEYS.map((key) => ({ key, set: names.has(key) })) };
}

/** Set one secret on the deployed Worker. It takes effect on the Worker's next version (~a minute). */
export async function cfSetSecret(env: Env, key: CfSecretKey, value: string): Promise<void> {
  if (!value.trim()) throw new ApiError(400, 'That value is empty.', 'empty');
  if (!cfConfigured(env)) throw new ApiError(503, 'Connect a Cloudflare API token, account id and script name first.', 'cf_unconfigured');
  await cf(env, { method: 'PUT', body: JSON.stringify({ name: key, text: value, type: 'secret_text' }) });
}
