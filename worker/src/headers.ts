/**
 * Protective headers. The site's own files get PAGE_HEADERS from a `_headers` file that
 * vite.config.ts writes from this list at build time; the Worker adds the rest itself.
 */
const COMMON = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Strict-Transport-Security': 'max-age=31536000',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

const PAGE_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'", // text recognition runs as WebAssembly
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'", // the animation library writes style elements
  "img-src 'self' data: blob: https:", // video thumbnails come from the video's own site
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self' blob: data: https://www.googleapis.com", // finished files go straight to the person's own Drive
  "object-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

export const PAGE_HEADERS: Record<string, string> = { ...COMMON, 'Content-Security-Policy': PAGE_POLICY };

/** For a page the Worker writes itself: no scripts at all. */
export const plainPagePolicy = (images: string) => `default-src 'none'; img-src 'self' ${images}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

/** Every Worker reply. Data must never run as a page, even if someone opens it directly. */
export function secure(response: Response): Response {
  const out = new Response(response.body, response);
  for (const [name, value] of Object.entries({ ...COMMON, 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox" })) {
    if (!out.headers.has(name)) out.headers.set(name, value);
  }
  return out;
}

/**
 * The `_headers` file for the site's own files.
 * A file that isn't there is answered with the home page, also for a moment after a release while the new files
 * spread. So browsers ask each time whether a file is still right; one that has not changed is not sent again.
 */
export const headersFile = () => ['/*', ...Object.entries(PAGE_HEADERS).map(([k, v]) => `  ${k}: ${v}`), '/assets/*', '  Cache-Control: public, max-age=0, must-revalidate', ''].join('\n');
