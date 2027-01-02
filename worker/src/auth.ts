/**
 * Accounts: email and password (confirmed by email), Google, and Facebook once it is approved.
 * better-auth keeps the sessions, passwords (scrypt) and Google handshake; this file decides what
 * it may do, and is the only place the rest of the app asks "who is this?".
 */
import { waitUntil } from 'cloudflare:workers';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { isPasswordCompromised } from 'better-auth/plugins';
import { ApiError, countUse, log, readText, secretOf, sha256, str } from './http.ts';
import { mails, sendMail } from './mail.ts';
import { removeUserData } from './account.ts';

export type User = { id: string; email: string; name: string; admin: boolean };

const DAY_S = 24 * 60 * 60;
/** Wrong passwords for one account in a day, from anywhere, before only a reset or Google works. */
const WRONG_PASSWORDS = 20;

const isLocal = (request: Request, env: Env) =>
  env.ENVIRONMENT === 'local' && ['localhost', '127.0.0.1'].includes(new URL(request.url).hostname);

/** The one address people sign in on. Links in emails are built from it, never from what a request claims. */
const home = (request: Request, env: Env) => {
  const { origin } = new URL(request.url);
  if (isLocal(request, env)) return origin;
  return origin === env.PUBLIC_ORIGIN && origin.startsWith('https://') ? origin : '';
};
/** Where this app lives, for links that come back to it. */
export const homeOrigin = home;
export const accountsReady = (request: Request, env: Env) =>
  Boolean(home(request, env)) && (isLocal(request, env) || (env.AUTH_SECRET.length >= 32 && Boolean(env.MAIL_FROM && env.EMAIL)));
export const providers = (env: Env) => ({ google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), apple: Boolean(env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET), facebook: Boolean(env.FACEBOOK_CLIENT_ID && env.FACEBOOK_CLIENT_SECRET) });

export const isAdmin = (env: Env, email: string) => env.ADMIN_EMAILS.toLowerCase().split(',').map((s) => s.trim()).filter(Boolean).includes(email.toLowerCase());

/** Passwords that are long enough but guessed first, or that are simply the person's own address. */
const OBVIOUS = /^(password|qwerty|iloveyou|welcome|letmein|admin|abc|mysmsapp|stationarry)[\d!@#$%^&*._-]*$|^(\d)\2+$|^(0?123456789\d*|9876543210?|qwertyuiop.*|1q2w3e4r.*)$/i;
async function weakPassword(env: Env, password: string, email: string): Promise<boolean> {
  const name = email.toLowerCase().split('@')[0];
  if (OBVIOUS.test(password) || (name.length > 3 && password.toLowerCase().replace(/[\d\W_]+$/, '') === name)) return true;
  if (env.ENVIRONMENT === 'local') return false;
  // Asks haveibeenpwned.com with the first five characters of a hash, never the password. If it is down, carry on.
  try { return await isPasswordCompromised(password); } catch { log('password_check.unavailable'); return false; }
}
const triesKey = async (email: string) => `login:${(await sha256(email.trim().toLowerCase())).slice(0, 32)}`;
const forgetTries = async (env: Env, email: string) => { await env.DB.prepare(`DELETE FROM usage_daily WHERE user_id = ? AND kind = 'login'`).bind(await triesKey(email)).run(); };

function build(env: Env, origin: string) {
  const local = env.ENVIRONMENT === 'local';
  const has = providers(env);
  // Email confirmation is on unless CONFIRM_EMAIL is exactly "off" (fail-closed: a missing or
  // mistyped value still confirms). Beta runs it off to skip the step. An ADMIN_EMAILS address is
  // never waved through, so the owner account cannot be seized by registering its address: it always
  // confirms by email, and that link is still sent even while confirmation is off for everyone else.
  const confirm = str(env.CONFIRM_EMAIL) !== 'off';
  const needsLink = (email: string) => confirm || isAdmin(env, email);
  // The token goes after the #, which browsers never send to a server or to another site.
  const page = (path: string, token?: string) => `${origin}${path}${token ? `#token=${encodeURIComponent(token)}` : ''}`;
  const later = (work: Promise<unknown>) => { waitUntil(work); }; // not awaited, so the reply takes the same time whether or not the address is known
  const social = (id: string, secret: string) => ({ clientId: id, clientSecret: secret, requireEmailVerification: confirm, disableIdTokenSignIn: true });
  return betterAuth({
    appName: 'Stationarry',
    baseURL: origin,
    basePath: '/api/auth',
    secret: secretOf(env),
    database: env.DB,
    trustedOrigins: [origin],
    emailAndPassword: {
      enabled: true, requireEmailVerification: confirm, autoSignIn: !confirm, minPasswordLength: 10, maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true, resetPasswordTokenExpiresIn: 30 * 60,
      sendResetPassword: async ({ user, token }) => later(sendMail(env, user.email, mails.reset(page('/reset-password', token)))),
      onExistingUserSignUp: async ({ user }) => later(sendMail(env, user.email, mails.already(page('/signin')))),
      onPasswordReset: async ({ user }) => { await forgetTries(env, user.email); later(sendMail(env, user.email, mails.changed(page('/forgot-password')))); },
    },
    emailVerification: {
      sendOnSignUp: true, sendOnSignIn: confirm, expiresIn: DAY_S,
      // Confirming does not sign anyone in: otherwise a link could put someone into another person's account.
      autoSignInAfterVerification: false,
      // With confirmation off, only an owner address still needs the link; everyone else is auto-confirmed.
      sendVerificationEmail: async ({ user, token }) => { if (needsLink(user.email)) later(sendMail(env, user.email, mails.confirm(page('/confirm-email', token)))); },
    },
    socialProviders: {
      ...(has.google ? { google: { ...social(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET), prompt: 'select_account' as const } } : {}),
      ...(has.facebook ? { facebook: social(env.FACEBOOK_CLIENT_ID, env.FACEBOOK_CLIENT_SECRET) } : {}),
      // Apple is recognised once its keys are set and the flow starts, but its web sign-in returns via a
      // cross-site form_post POST that these same-site/JSON checks (correctly) refuse, so completing it needs
      // more work before it can sign anyone in. Google is the provider that works end to end today.
      ...(has.apple ? { apple: social(env.APPLE_CLIENT_ID, env.APPLE_CLIENT_SECRET) } : {}),
    },
    // Google never opens an account that was made with a password. While confirmation is off, whoever made it
    // may not own the address, and would share the account with the person who does. A password reset proves it.
    account: { encryptOAuthTokens: true, accountLinking: { enabled: false } },
    session: { expiresIn: 30 * DAY_S, updateAge: DAY_S, freshAge: 15 * 60 },
    verification: { storeIdentifier: 'hashed' },
    user: { deleteUser: { enabled: true, beforeDelete: async (user) => { await removeUserData(env, user.id); }, afterDelete: async (user) => later(sendMail(env, user.email, mails.deleted())) } },
    databaseHooks: { user: { create: { before: async (user) => ({ data: { ...user, emailVerified: needsLink(user.email) ? user.emailVerified : true, name: str(user.name).replace(/\p{Cc}/gu, '').trim().slice(0, 80) || 'Friend', image: null } }) } } },
    rateLimit: {
      enabled: true, storage: 'database', window: 60, max: 60,
      customRules: {
        '/sign-in/email': { window: 60, max: 20 }, '/sign-in/social': { window: 60, max: 20 }, '/sign-up/email': { window: 3600, max: 20 },
        '/request-password-reset': { window: 3600, max: 10 }, '/send-verification-email': { window: 3600, max: 10 },
        '/reset-password': { window: 600, max: 10 }, '/change-password': { window: 600, max: 10 }, '/delete-user': { window: 600, max: 10 }, '/verify-email': { window: 600, max: 20 },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const input = (ctx.body ?? {}) as Record<string, unknown>;
        if (ctx.path === '/sign-in/email' && str(input.email)) {
          try { await countUse(env, await triesKey(str(input.email)), 'login', WRONG_PASSWORDS); } catch {
            throw new APIError('TOO_MANY_REQUESTS', { code: 'LOCKED', message: 'Too many wrong passwords for this account today. Reset the password, or sign in with Google.' });
          }
        }
        const chosen = ctx.path === '/sign-up/email' ? str(input.password) : ['/change-password', '/reset-password'].includes(ctx.path) ? str(input.newPassword) : '';
        if (chosen.length >= 10 && chosen.length <= 128 && await weakPassword(env, chosen, str(input.email))) {
          throw new APIError('BAD_REQUEST', { code: 'PASSWORD_COMPROMISED', message: 'That password is easy to guess or has appeared in a leak elsewhere. Choose a different one.' });
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const user = ctx.context.newSession?.user;
        if (user && ctx.path === '/sign-in/email') await forgetTries(env, user.email);
        if (ctx.path === '/change-password' && ctx.context.session?.user && !(ctx.context.returned instanceof Error)) later(sendMail(env, ctx.context.session.user.email, mails.changed(page('/forgot-password'))));
      }),
    },
    onAPIError: { errorURL: page('/signin') },
    advanced: {
      cookiePrefix: 'mysms', useSecureCookies: !local,
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'], ipv6Subnet: 56 },
      backgroundTasks: { handler: waitUntil },
    },
    telemetry: { enabled: false },
    // Its messages can hold email addresses, so only the wording is kept.
    logger: { level: 'error', log: (level, message) => log('auth', { level, message: message.replace(/\S+@\S+/g, '…').slice(0, 200) }) },
  });
}

const built = new WeakMap<object, Map<string, ReturnType<typeof build>>>();
export function authFor(request: Request, env: Env) {
  const origin = home(request, env);
  let mine = built.get(env);
  if (!mine) { mine = new Map(); built.set(env, mine); }
  let auth = mine.get(origin);
  if (!auth) { auth = build(env, origin); mine.set(origin, auth); }
  return auth;
}

/** The session is looked up every time, so signing out elsewhere or deleting an account works at once. */
export async function currentUser(request: Request, env: Env): Promise<User | null> {
  if (!accountsReady(request, env) || !request.headers.get('cookie')) return null;
  const found = await authFor(request, env).api.getSession({ headers: request.headers, query: { disableRefresh: true } });
  if (!found?.user.emailVerified) return null;
  const { id, email, name } = found.user;
  // A suspended account cannot act: it is treated as signed out everywhere. One small keyed read.
  const row = await env.DB.prepare('SELECT suspended FROM "user" WHERE id = ?').bind(id).first<{ suspended: number }>();
  if (row?.suspended) return null;
  return { id, email, name, admin: isAdmin(env, email) };
}

/** Which sign-in this request uses, so it can be told apart from the person's other ones. */
export async function sessionId(request: Request, env: Env): Promise<string> {
  const found = await authFor(request, env).api.getSession({ headers: request.headers, query: { disableRefresh: true } });
  if (!found) throw new ApiError(401, 'Sign in to use this tool.', 'signin');
  return found.session.id;
}

/** A recently-created session, for stepping up before a destructive or secret-setting action. */
const FRESH_MS = 15 * 60 * 1000;
export async function requireFresh(request: Request, env: Env): Promise<string> {
  const found = await authFor(request, env).api.getSession({ headers: request.headers, query: { disableRefresh: true } });
  const created = found?.session?.createdAt ? new Date(found.session.createdAt).getTime() : 0;
  if (!created || Date.now() - created > FRESH_MS) throw new ApiError(401, 'For your security, sign in again before doing this.', 'reauth');
  return found!.session.id;
}

function sameSite(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  return ['GET', 'HEAD'].includes(request.method) || request.headers.get('origin') === new URL(request.url).origin;
}
const OTHER_SITE = () => new ApiError(403, 'This request came from another site.', 'cross_site');

/** Signed-in user, or a clear error. State-changing requests must also come from this site. */
export async function requireUser(request: Request, env: Env): Promise<User> {
  if (!accountsReady(request, env)) throw new ApiError(503, 'Accounts are not switched on yet, so this tool is off.', 'auth_unavailable');
  if (!sameSite(request)) throw OTHER_SITE();
  const user = await currentUser(request, env);
  if (!user) throw new ApiError(401, 'Sign in to use this tool.', 'signin');
  return user;
}

/** better-auth can do much more than this app needs. Only these are reachable. */
const ALLOWED = new Set([
  'POST /sign-up/email', 'POST /sign-in/email', 'POST /sign-in/social', 'POST /sign-out', 'POST /request-password-reset', 'POST /reset-password',
  'POST /send-verification-email', 'POST /change-password', 'POST /revoke-other-sessions', 'POST /delete-user', 'GET /get-session',
  'GET /verify-email', 'GET /callback/google', 'GET /callback/facebook', 'GET /callback/apple',
]);
export async function authRoutes(request: Request, env: Env, path: string): Promise<Response> {
  if (!ALLOWED.has(`${request.method} ${path}`)) throw new ApiError(404, 'Not found.', 'not_found');
  if (!accountsReady(request, env)) throw new ApiError(503, 'Accounts are not switched on yet.', 'auth_unavailable');
  let forward = request;
  if (request.method === 'POST') {
    if (!sameSite(request)) throw OTHER_SITE();
    if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) throw new ApiError(415, 'Send this request as JSON.', 'bad_type');
    forward = new Request(request.url, { method: 'POST', headers: request.headers, body: await readText(request, 8 * 1024) });
  }
  const response = await authFor(request, env).handler(forward);
  const out = new Response(response.body, response);
  out.headers.set('Cache-Control', 'private, no-store');
  return out;
}
