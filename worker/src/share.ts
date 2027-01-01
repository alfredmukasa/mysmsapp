/**
 * Shared personalized messages. A visitor personalizes a message, the browser draws a card
 * image, and this stores the card in R2 + a small row in D1 under a random id. The link
 * `/s/:id` is public and self-contained: it carries Open Graph tags so WhatsApp, Facebook,
 * Instagram and the like can build a rich preview, and shows the same card to anyone who opens
 * it. Everything is temporary — the scheduled sweep deletes it once it expires. No sign-in:
 * senders and recipients (and crawlers) are anonymous, so this is hardened accordingly.
 */
import { plainPagePolicy } from './headers.ts';
import { ApiError, DAY_MS, countUse, int, json, log, network, sha256, str } from './http.ts';

const SHARE_TTL_MS = DAY_MS; // ~24 hours, then the sweep deletes it
const MAX_CARD_BYTES = 1_000_000; // the browser sends a small (~1200x630) JPEG
const MAX_TEXT = 1000;
const MAX_NAME = 60;
const SHARE_IP_DAILY = 50; // per home or server: this endpoint is public and unauthenticated

export type ShareRow = { id: string; name: string; text: string; card_key: string; created_at: number; expires_at: number };

/** 160 bits of randomness: unguessable, since the link is the only protection. */
function randomId(): string {
  const b = new Uint8Array(20);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Only accept real JPEG/PNG bytes, whatever the form claims. */
function imageType(bytes: Uint8Array): 'image/jpeg' | 'image/png' | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return null;
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Escape user content for HTML text and double-quoted attributes. */
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c]);

/** This app's own address. Prefer the configured origin; fall back to the request's. */
function originOf(request: Request, env: Env): string {
  const pub = str(env.PUBLIC_ORIGIN);
  if (/^https?:\/\//.test(pub)) return pub.replace(/\/+$/, '');
  const u = new URL(request.url);
  return `${u.protocol}//${u.host}`;
}

/** POST /api/share — store a personalized card. Public, same-origin only. */
export async function createShare(request: Request, env: Env): Promise<Response> {
  // Written by the app page, never by another site or a crawler.
  if (request.headers.get('origin') !== new URL(request.url).origin) throw new ApiError(403, 'This request came from another site.', 'cross_site');
  if (!/^multipart\/form-data\b/i.test(request.headers.get('content-type') ?? '')) throw new ApiError(415, 'Send this as a form.', 'bad_type');
  // Early-out when the declared size is already over the cap (card.size is the real guard below).
  if (Number(request.headers.get('content-length')) > MAX_CARD_BYTES + 64 * 1024) throw new ApiError(413, 'That image is too large.', 'too_large');

  // The Origin check only stops other sites; it is no cap on volume. Two limits keep a script from
  // filling storage: one per visitor, one for everyone together (many visitors, or a botnet).
  const from = network(request.headers.get('cf-connecting-ip') ?? '');
  await countUse(env, `ip:${(await sha256(from)).slice(0, 32)}`, 'share', SHARE_IP_DAILY);
  await countUse(env, 'everyone', 'share', int(env.SHARE_SITE_DAILY, 2000), 'Sharing is very busy today. Try again tomorrow, or save the image instead.');

  const form = await request.formData();
  const name = str(form.get('name')).slice(0, MAX_NAME);
  const text = str(form.get('text')).slice(0, MAX_TEXT);
  const card = form.get('card');
  if (!text.trim()) throw new ApiError(400, 'The message is empty.', 'empty');
  if (!(card instanceof File)) throw new ApiError(400, 'The preview image is missing.', 'no_card');
  if (card.size > MAX_CARD_BYTES) throw new ApiError(413, 'That image is too large.', 'too_large');
  const bytes = new Uint8Array(await card.arrayBuffer());
  const type = imageType(bytes);
  if (!type) throw new ApiError(415, 'That image could not be read.', 'bad_image');

  const id = randomId();
  const now = Date.now();
  const key = `shares/${id}`;
  await env.FILES.put(key, bytes, { httpMetadata: { contentType: type, cacheControl: 'public, max-age=86400' } });
  try {
    await env.DB.prepare('INSERT INTO shares (id, name, text, card_key, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
      .bind(id, name, text, key, now, now + SHARE_TTL_MS).run();
  } catch (e) {
    await env.FILES.delete(key); // don't leave an orphan object if the row failed
    throw e;
  }
  log('share.created', { id });
  return json({ id, url: `${originOf(request, env)}/s/${id}` }, 201);
}

/** Read a live share, treating an expired one as gone (the sweep deletes the bytes). */
async function loadShare(env: Env, id: string): Promise<ShareRow | null> {
  if (!/^[0-9a-f]{40}$/.test(id)) return null;
  const row = await env.DB.prepare('SELECT * FROM shares WHERE id = ?').bind(id).first<ShareRow>();
  if (!row || row.expires_at < Date.now()) return null;
  return row;
}

/** GET /s/:id/card — the card image. */
export async function shareCard(_request: Request, env: Env, id: string): Promise<Response> {
  const row = await loadShare(env, id);
  const object = row && (await env.FILES.get(row.card_key));
  if (!object) return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const headers = new Headers({ 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
  const ct = object.httpMetadata?.contentType;
  if (ct) headers.set('Content-Type', ct);
  return new Response(object.body, { headers });
}

const htmlResponse = (body: string, status: number, origin: string): Response =>
  new Response(body, { status, headers: { 'Content-Security-Policy': plainPagePolicy(origin), 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': status === 200 ? 'public, max-age=600' : 'no-store', 'X-Content-Type-Options': 'nosniff' } });

/** GET /s/:id — the shareable page, with Open Graph tags for social previews. */
export async function sharePage(request: Request, env: Env, id: string): Promise<Response> {
  const origin = originOf(request, env);
  const row = await loadShare(env, id);
  if (!row) return htmlResponse(expiredHtml(origin), 410, origin);
  const name = row.name.trim();
  const title = name ? `A message from ${name}` : 'A little message for you';
  const desc = row.text.trim().slice(0, 200);
  return htmlResponse(pageHtml({ title, desc, origin, cardUrl: `${origin}/s/${id}/card`, pageUrl: `${origin}/s/${id}` }), 200, origin);
}

function pageHtml(o: { title: string; desc: string; origin: string; cardUrl: string; pageUrl: string }): string {
  const t = esc(o.title); const d = esc(o.desc); const card = esc(o.cardUrl); const page = esc(o.pageUrl); const home = esc(o.origin);
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t} · Stationarry</title>
<link rel="icon" type="image/svg+xml" href="${home}/favicon.svg">
<link rel="apple-touch-icon" href="${home}/apple-touch-icon.png">
<meta name="description" content="${d}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Stationarry">
<meta property="og:title" content="${t}">
<meta property="og:description" content="${d}">
<meta property="og:url" content="${page}">
<meta property="og:image" content="${card}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${t}">
<meta name="twitter:description" content="${d}">
<meta name="twitter:image" content="${card}">
<meta name="theme-color" content="#0b0b0d">
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:28px 18px;
 font-family:'Geist Variable',system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#f4f4f5;
 background:radial-gradient(120% 90% at 80% 10%,rgba(255,255,255,.12),transparent 55%),linear-gradient(180deg,#000,#0c0c0f 60%,#121216)}
.wrap{width:100%;max-width:560px;text-align:center}
.brand{display:inline-flex;align-items:center;gap:8px;text-decoration:none;color:#f4f4f5;font-weight:700;font-size:18px;margin-bottom:18px}
.card{width:100%;height:auto;border-radius:18px;box-shadow:0 24px 60px rgba(0,0,0,.5);display:block}
.cta{display:inline-block;margin-top:22px;padding:12px 22px;border-radius:999px;background:#f4f4f5;color:#000;
 text-decoration:none;font-weight:700;font-size:15px}
.cta:hover{background:#d4d4d8}
.foot{margin-top:16px;color:#a1a1aa;font-size:13px}
.foot a{color:#a1a1aa}
</style></head>
<body><main class="wrap">
<a class="brand" href="${home}/"><img src="${home}/logo.svg" alt="" width="34" height="28"> Stationarry</a>
<img class="card" src="${card}" alt="${d}" width="1200" height="630">
<a class="cta" href="${home}/messages">Create your own message →</a>
<p class="foot">Sent with <a href="${home}/">Stationarry</a> — messages to copy &amp; share. This link is temporary.</p>
</main></body></html>`;
}

function expiredHtml(origin: string): string {
  const home = esc(origin);
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>This message has expired · Stationarry</title>
<link rel="icon" type="image/svg+xml" href="${home}/favicon.svg">
<meta name="robots" content="noindex">
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:28px 18px;text-align:center;
 font-family:'Geist Variable',system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#f4f4f5;
 background:linear-gradient(180deg,#000,#0c0c0f 60%,#121216)}
.wrap{max-width:460px}
h1{font-size:22px;margin:0 0 10px}
p{color:#a1a1aa;margin:0 0 22px;line-height:1.5}
a{display:inline-block;padding:12px 22px;border-radius:999px;background:#f4f4f5;color:#000;text-decoration:none;font-weight:700}
</style></head>
<body><main class="wrap">
<h1>This message has expired</h1>
<p>Shared messages are temporary and this one is no longer available.</p>
<a href="${home}/messages">Create your own message →</a>
</main></body></html>`;
}
