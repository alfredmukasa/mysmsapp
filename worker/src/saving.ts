/**
 * Where finished files go: this app's storage, the person's own device, or their Google Drive.
 * For Drive the app may only see files it made itself (the drive.file permission). File contents go
 * from the browser straight to Google; this Worker only opens the upload.
 */
import { currentUser, homeOrigin, type User } from './auth.ts';
import { MADE_BY, cleanName, kindOf } from './files.ts';
import { ApiError, countUse, json, log, readJson, secretOf, str } from './http.ts';
import { TIERS, tierOf } from './plan.ts';

export type SaveTo = 'app' | 'device' | 'drive';
type Row = { save_to: SaveTo; drive_email: string | null; drive_token: string | null; drive_folder: string | null };
const rowOf = (env: Env, userId: string) => env.DB.prepare('SELECT save_to, drive_email, drive_token, drive_folder FROM saving WHERE user_id = ?').bind(userId).first<Row>();

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const RETURN_PATH = '/api/connections/google-drive/callback';
const STATE_MS = 10 * 60_000;
export const driveReady = (env: Env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

export async function savingView(env: Env, userId: string) {
  const row = await rowOf(env, userId);
  return { to: row?.save_to ?? 'device', drive: { email: row?.drive_email ?? null } };
}

export async function setSaving(request: Request, env: Env, user: User): Promise<Response> {
  const to = str((await readJson(request)).to);
  if (!['app', 'device', 'drive'].includes(to)) throw new ApiError(400, 'Choose one of the places.', 'bad_place');
  if (to === 'drive' && !(await rowOf(env, user.id))?.drive_token) throw new ApiError(409, 'Connect Google Drive first.', 'drive_not_connected');
  await env.DB.prepare('INSERT INTO saving (user_id, save_to, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (user_id) DO UPDATE SET save_to = ?2, updated_at = ?3').bind(user.id, to, Date.now()).run();
  return json({ ok: true });
}

/* ---- keys: one for signing the round trip to Google, one for the stored token ---- */
const bytes = new TextEncoder();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
async function keyFor(env: Env, use: 'state' | 'token') {
  const secret = secretOf(env);
  if (!secret) throw new ApiError(503, 'Google Drive isn’t set up yet.', 'drive_unavailable');
  const raw = await crypto.subtle.digest('SHA-256', bytes.encode(`${secret}|google drive ${use}`));
  return use === 'state' ? crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
    : crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
/** `owner` is whom or what it belongs to: what was locked for one cannot be opened for another. */
export async function seal(env: Env, owner: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return `${b64(iv)}.${b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes.encode(owner) }, await keyFor(env, 'token'), bytes.encode(text)))}`;
}
export async function unseal(env: Env, owner: string, sealed: string): Promise<string> {
  const [iv, data] = sealed.split('.').map(unb64);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: bytes.encode(owner) }, await keyFor(env, 'token'), data));
}

/** A short note that goes to another site and back, signed so that nobody can change or make one. Good for ten minutes. */
export async function signNote(env: Env, text: string): Promise<string> {
  const note = `${text}.${Date.now() + STATE_MS}`;
  return `${note}.${b64(await crypto.subtle.sign('HMAC', await keyFor(env, 'state'), bytes.encode(note)))}`;
}
export async function readNote(env: Env, signed: string): Promise<string | null> {
  const [, text, until, mac] = /^(.+)\.(\d+)\.([\w-]+)$/.exec(signed) ?? [];
  if (!mac || Number(until) < Date.now() || !await crypto.subtle.verify('HMAC', await keyFor(env, 'state'), unb64(mac), bytes.encode(`${text}.${until}`))) return null;
  return text;
}

/* ---- connecting ---- */

/** The person is sent to Google with a signed note of who asked, so nobody can attach their Drive to someone else's account. */
export async function startDrive(request: Request, env: Env, user: User): Promise<Response> {
  if (!driveReady(env)) throw new ApiError(503, 'Google Drive isn’t set up yet.', 'drive_unavailable');
  const state = await signNote(env, user.id);
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  // Asking for consent every time is the only way Google reliably gives a lasting token.
  url.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: homeOrigin(request, env) + RETURN_PATH, response_type: 'code', scope: `openid email ${SCOPE}`, access_type: 'offline', prompt: 'consent', state }).toString();
  return json({ url: url.href });
}

/** GET, opened by Google's redirect. Always ends on the account page, which explains what happened. */
export async function finishDrive(request: Request, env: Env): Promise<Response> {
  const origin = homeOrigin(request, env);
  const back = (result: string) => new Response(null, { status: 303, headers: { Location: `${origin}/account?drive=${result}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  const q = new URL(request.url).searchParams;
  const user = await currentUser(request, env);
  if (!user || !driveReady(env) || await readNote(env, str(q.get('state'))).catch(() => null) !== user.id) return back('failed');
  if (!q.get('code')) return back('cancelled');
  try {
    const reply = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams({ code: q.get('code')!, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: origin + RETURN_PATH, grant_type: 'authorization_code' }), signal: AbortSignal.timeout(15_000) });
    const got = await reply.json<{ refresh_token?: string; id_token?: string; scope?: string }>();
    // On Google's page each permission can be unticked.
    if (reply.ok && !str(got.scope).split(' ').includes(SCOPE)) return back('cancelled');
    if (!reply.ok || !got.refresh_token || !got.id_token) { log('drive.connect_failed', { status: reply.status }); return back('failed'); }
    // Read straight from Google's reply over TLS, so its signature needs no second check.
    const { email } = JSON.parse(new TextDecoder().decode(unb64(got.id_token.split('.')[1]))) as { email?: string };
    await env.DB.prepare(`INSERT INTO saving (user_id, save_to, drive_email, drive_token, updated_at) VALUES (?1, 'drive', ?2, ?3, ?4)
      ON CONFLICT (user_id) DO UPDATE SET save_to = 'drive', drive_email = ?2, drive_token = ?3, drive_folder = NULL, updated_at = ?4`)
      .bind(user.id, str(email) || 'Google Drive', await seal(env, user.id, got.refresh_token), Date.now()).run();
    return back('connected');
  } catch (e) { log('drive.connect_failed', { name: e instanceof Error ? e.name : 'unknown' }); return back('failed'); }
}

const forget = (env: Env, userId: string) => env.DB.prepare(`UPDATE saving SET save_to = CASE save_to WHEN 'drive' THEN 'device' ELSE save_to END, drive_email = NULL, drive_token = NULL, drive_folder = NULL, updated_at = ?2 WHERE user_id = ?1`).bind(userId, Date.now()).run();

/** Also tells Google to end the permission. If Google cannot be reached it is still forgotten here. */
export async function dropDrive(env: Env, userId: string): Promise<void> {
  const row = await rowOf(env, userId);
  if (!row?.drive_token) return;
  try {
    const token = await unseal(env, userId, row.drive_token);
    await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token }), signal: AbortSignal.timeout(8000) });
  } catch { log('drive.revoke_failed'); }
  await forget(env, userId);
}
export async function disconnectDrive(env: Env, user: User): Promise<Response> { await dropDrive(env, user.id); return json({ ok: true }); }

/* ---- sending a file ---- */

const GONE = () => new ApiError(409, 'Google Drive is no longer connected. Connect it again on your account page.', 'drive_not_connected');
const BUSY = () => new ApiError(502, 'Google Drive did not answer. Try again in a moment.', 'drive_failed');

async function accessToken(env: Env, userId: string, sealed: string): Promise<string> {
  let token: string;
  try { token = await unseal(env, userId, sealed); } catch { await forget(env, userId); throw GONE(); }
  const r = await fetch(TOKEN_URL, { method: 'POST', body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: token, grant_type: 'refresh_token' }), signal: AbortSignal.timeout(15_000) }).catch(() => { throw BUSY(); });
  const got = await r.json<{ access_token?: string; error?: string }>().catch(() => ({} as { access_token?: string; error?: string }));
  if (got.error === 'invalid_grant') { await forget(env, userId); throw GONE(); } // access was withdrawn at Google
  if (!r.ok || !got.access_token) { log('drive.token_failed', { status: r.status }); throw BUSY(); }
  return got.access_token;
}

const FOLDER_TYPE = 'application/vnd.google-apps.folder';
type DriveItem = { id: string; name: string; size?: string; mimeType: string; parents?: string[]; appProperties?: { by?: string } };
/**
 * What this app has put in the person's Drive. Google shows the app only files it made or was handed,
 * and those that were handed to it to work on are left out: they are not in a folder of ours.
 */
export async function driveFiles(env: Env, user: User): Promise<Response> {
  const row = await rowOf(env, user.id);
  if (!row?.drive_token) return json({ files: [], more: false });
  const url = new URL('https://www.googleapis.com/drive/v3/files');
  url.search = new URLSearchParams({ q: 'trashed = false', orderBy: 'folder,createdTime desc', pageSize: '1000', fields: 'nextPageToken,files(id,name,size,mimeType,parents,appProperties)' }).toString();
  const r = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken(env, user.id, row.drive_token)}` }, signal: AbortSignal.timeout(15_000) }).catch(() => { throw BUSY(); });
  if (!r.ok) { log('drive.list_failed', { status: r.status }); throw BUSY(); }
  const { files = [], nextPageToken } = await r.json<{ files?: DriveItem[]; nextPageToken?: string }>();
  const ours = new Set(files.filter((f) => f.mimeType === FOLDER_TYPE).map((f) => f.id));
  return json({
    files: files.filter((f) => f.mimeType !== FOLDER_TYPE && f.parents?.some((p) => ours.has(p))).map((f) => ({ id: f.id, name: f.name, size: Number(f.size) || 0, by: f.appProperties?.by ?? null })),
    more: Boolean(nextPageToken),
  });
}

/** Opens an upload in the person's Drive and gives back its one-file address, which the browser sends the file to. */
export async function driveUpload(request: Request, env: Env, user: User): Promise<Response> {
  const input = await readJson(request);
  const name = cleanName(input.name);
  const size = Number(input.size);
  const by = MADE_BY.includes(str(input.by)) ? { appProperties: { by: str(input.by) } } : {}; // the tool, which only this app can read there
  if (!Number.isSafeInteger(size) || size <= 0 || !kindOf(name)) throw new ApiError(400, 'That file cannot be saved.', 'bad_file');
  if (size > TIERS[await tierOf(env, user)].fileBytes) throw new ApiError(413, 'That file is larger than your plan allows.', 'too_large');
  const row = await rowOf(env, user.id);
  if (!row?.drive_token) throw GONE();
  await countUse(env, user.id, 'keep', 500, 'You have saved a lot of files today. Try again tomorrow.');
  const auth = { Authorization: `Bearer ${await accessToken(env, user.id, row.drive_token)}` };
  const ask = (url: string, body: object, headers: Record<string, string> = {}) =>
    fetch(url, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json; charset=UTF-8', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) }).catch(() => { throw BUSY(); });
  const makeFolder = async () => {
    const r = await ask('https://www.googleapis.com/drive/v3/files?fields=id', { name: 'Stationarry', mimeType: FOLDER_TYPE });
    const { id } = r.ok ? await r.json<{ id?: string }>() : {};
    if (!id) { log('drive.folder_failed', { status: r.status }); throw BUSY(); }
    await env.DB.prepare('UPDATE saving SET drive_folder = ? WHERE user_id = ?').bind(id, user.id).run();
    return id;
  };
  // Naming our address here is what lets the browser send the file there itself.
  const open = (folder: string) => ask('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', { name, parents: [folder], ...by }, { Origin: homeOrigin(request, env), 'X-Upload-Content-Length': String(size) });
  let r = await open(row.drive_folder ?? await makeFolder());
  if (r.status === 404 && row.drive_folder) r = await open(await makeFolder()); // the folder was deleted
  const url = r.headers.get('location');
  if (!r.ok || !url) {
    log('drive.upload_failed', { status: r.status });
    throw r.status === 403 ? new ApiError(507, 'Google Drive refused the file. Your Drive may be full.', 'drive_full') : BUSY();
  }
  return json({ url });
}
