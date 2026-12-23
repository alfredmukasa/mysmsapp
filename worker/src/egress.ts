/**
 * The container has no direct internet access. Every HTTP and HTTPS connection any process
 * in it opens lands here, so these rules hold for redirects and subprocesses too.
 */
import { WorkerEntrypoint } from 'cloudflare:workers';
import { ApiError, log } from './http.ts';

const PRIVATE_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain|arpa)$/i;
export const FIXTURE_HOST = 'fixtures.mysms.test';

function blockedV4(host: string): boolean | null {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (!m) return null;
  const [a, b, c] = m.slice(1).map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32)
    || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113);
}

export function allowedDestination(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password || url.port) return false; // default ports only
  const host = url.hostname.replace(/\.$/, '');
  if (host.startsWith('[')) return false; // no literal IPv6 destinations
  return !(blockedV4(host) ?? (PRIVATE_NAME.test(host) || !host.includes('.')));
}

/** Validate a pasted link early, for a clear message before a container is involved. */
export function checkRemoteUrl(raw: string): string {
  let url: URL | null = null;
  try { url = new URL(raw.trim()); } catch { /* reported below */ }
  if (!url || raw.length > 4096) throw new ApiError(400, 'Paste a valid video link.', 'bad_url');
  if (!allowedDestination(url)) throw new ApiError(400, 'That address is not allowed.', 'blocked_url');
  return url.href;
}

export class EgressGuard extends WorkerEntrypoint<Env> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const own = this.env.PUBLIC_ORIGIN ? new URL(this.env.PUBLIC_ORIGIN).hostname : '';
    if (!allowedDestination(url) || url.hostname === own || !['GET', 'HEAD', 'POST'].includes(request.method)) {
      log('egress.blocked', { method: request.method });
      return new Response('Blocked', { status: 403 });
    }
    // Redirects go back to the container, whose next request is checked here again.
    if (this.env.ENVIRONMENT === 'local' && this.env.EGRESS_FIXTURE_ORIGIN && url.hostname === FIXTURE_HOST) {
      return fetch(new Request(this.env.EGRESS_FIXTURE_ORIGIN + url.pathname + url.search, request), { redirect: 'manual' });
    }
    return fetch(request, { redirect: 'manual' });
  }
}
