/** Small helpers shared by the sign-in pages. */
import { ApiProblem } from '../api/client';

/** Pages to return to after signing in. Anything else in the address is ignored, so a link can never lead away. */
const RETURN_TO = ['/', '/share', '/video-downloader', '/messages', '/account', '/account/file-sharing', '/pricing', '/settings', '/settings/reports'];
export const nextPage = (search: string) => { const next = new URLSearchParams(search).get('next') ?? '/'; return RETURN_TO.includes(next) ? next : '/'; };
export const withNext = (to: string, next: string) => (next !== '/' && RETURN_TO.includes(next) ? `${to}?next=${encodeURIComponent(next)}` : to);

const SAYS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'That email and password don’t match.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'That email already has an account. Sign in instead.',
  EMAIL_NOT_VERIFIED: 'Confirm your email address first. We’ve sent you a new link.',
  INVALID_TOKEN: 'This link has expired or was already used.',
  TOKEN_EXPIRED: 'This link has expired or was already used.',
  USER_NOT_FOUND: 'This link has expired or was already used.',
  INVALID_PASSWORD: 'That password isn’t right.',
  INVALID_EMAIL: 'Check the email address.',
  PASSWORD_TOO_SHORT: 'Use at least 10 characters for the password.',
  PASSWORD_TOO_LONG: 'Use at most 128 characters for the password.',
  SESSION_EXPIRED: 'For safety, sign out and in again first.',
  SESSION_NOT_FRESH: 'For safety, sign out and in again first.',
};
/** One plain sentence for the person. */
export function say(e: unknown): string {
  if (!(e instanceof ApiProblem)) return 'The connection was lost. Try again.';
  if (SAYS[e.code]) return SAYS[e.code];
  if (e.status === 429 && e.code !== 'LOCKED') return 'Too many tries. Wait a few minutes, then try again.';
  return e.code || e.status < 500 ? e.message : 'Something went wrong. Try again.';
}
