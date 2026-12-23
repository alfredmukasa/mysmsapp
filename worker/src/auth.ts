/**
 * Identity. On Cloudflare this is Cloudflare Access: the login route sits behind an Access
 * application, and every protected route verifies the signed Access token itself. Nothing
 * trusts the network path, so other hostnames or direct requests get no further.
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { ApiError } from './http.ts';

export type User = { id: string; email: string; admin: boolean };

const cookie = (request: Request, name: string) => {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return '';
};

/** Local simulation: only in the local build, and only on this machine. */
const isLocal = (request: Request, env: Env) =>
  env.ENVIRONMENT === 'local' && ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname);

const teamOrigin = (env: Env) => (/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_TEAM_DOMAIN) ? `https://${env.ACCESS_TEAM_DOMAIN}` : '');
export const accessConfigured = (request: Request, env: Env) => isLocal(request, env) || Boolean(teamOrigin(env) && env.ACCESS_AUD);

const keySets = new Map<string, JWTVerifyGetKey>();
const keysFor = (origin: string) => {
  let keys = keySets.get(origin);
  if (!keys) { keys = createRemoteJWKSet(new URL(`${origin}/cdn-cgi/access/certs`)); keySets.set(origin, keys); }
  return keys;
};

const isAdmin = (env: Env, email: string) => env.ADMIN_EMAILS.toLowerCase().split(',').map((s) => s.trim()).filter(Boolean).includes(email.toLowerCase());

export async function verifyAccessToken(token: string, env: Env, keys?: JWTVerifyGetKey): Promise<User | null> {
  const origin = teamOrigin(env);
  if (!origin || !env.ACCESS_AUD || !token) return null;
  try {
    const { payload } = await jwtVerify(token, keys ?? keysFor(origin), { issuer: origin, audience: env.ACCESS_AUD, algorithms: ['RS256'] });
    const email = typeof payload.email === 'string' ? payload.email : '';
    // Service tokens have no `sub`; only people may use paid features.
    if (!payload.sub || !email) return null;
    return { id: payload.sub, email, admin: isAdmin(env, email) };
  } catch { return null; }
}

export async function currentUser(request: Request, env: Env): Promise<User | null> {
  if (isLocal(request, env)) {
    const email = decodeURIComponent(cookie(request, 'mysms_local_user'));
    return /^[\w.+-]+@[\w.-]+$/.test(email) ? { id: `local:${email}`, email, admin: isAdmin(env, email) } : null;
  }
  return verifyAccessToken(request.headers.get('cf-access-jwt-assertion') || cookie(request, 'CF_Authorization'), env);
}

/** Signed-in user, or a clear error. State-changing requests must also come from this site. */
export async function requireUser(request: Request, env: Env): Promise<User> {
  if (!accessConfigured(request, env)) throw new ApiError(503, 'Sign-in is not set up yet, so this tool is switched off.', 'auth_unavailable');
  const site = request.headers.get('sec-fetch-site');
  const sameSite = !site || site === 'same-origin' || site === 'none';
  const sameOrigin = request.headers.get('origin') === new URL(request.url).origin;
  if (!sameSite || (!['GET', 'HEAD'].includes(request.method) && !sameOrigin)) throw new ApiError(403, 'This request came from another site.', 'cross_site');
  const user = await currentUser(request, env);
  if (!user) throw new ApiError(401, 'Sign in to use this tool.', 'signin');
  return user;
}

const safeReturn = (value: string | null) => (value && /^\/(?![/\\])[\w\-./]*$/.test(value) && !value.startsWith('/api') ? value : '/');

/** Access shows its login page in front of this route; by the time it runs the visitor is approved. */
export async function login(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const headers = new Headers({ Location: safeReturn(url.searchParams.get('return')), 'Cache-Control': 'no-store' });
  if (isLocal(request, env)) {
    const email = url.searchParams.get('user') ?? 'tester@example.test';
    headers.append('Set-Cookie', `mysms_local_user=${encodeURIComponent(email)}; Path=/; HttpOnly; SameSite=Lax`);
    return new Response(null, { status: 302, headers });
  }
  if (!accessConfigured(request, env)) throw new ApiError(503, 'Sign-in is not set up yet.', 'auth_unavailable');
  if (!(await currentUser(request, env))) throw new ApiError(401, 'Sign-in did not complete. Close this tab and try again.', 'signin');
  return new Response(null, { status: 302, headers });
}

export function logout(request: Request, env: Env): Response {
  const headers = new Headers({ Location: isLocal(request, env) ? '/' : '/cdn-cgi/access/logout', 'Cache-Control': 'no-store' });
  if (isLocal(request, env)) headers.append('Set-Cookie', 'mysms_local_user=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
  return new Response(null, { status: 302, headers });
}
