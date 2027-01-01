/**
 * Adding files from somewhere else: a link, Google Drive, Dropbox or OneDrive. Only what somebody asks for is
 * fetched. It passes through here on its way to their own page, and nothing of it is kept or opened.
 */
import { currentUser, homeOrigin, type User } from './auth.ts';
import { allowedDestination, checkRemoteUrl, FIXTURE_HOST } from './egress.ts';
import { attachment, cleanName } from './files.ts';
import { plainPagePolicy } from './headers.ts';
import { ApiError, countUse, json, log, readJson, str } from './http.ts';
import { TIERS, tierOf } from './plan.ts';
import { driveReady, readNote, seal, signNote, unseal } from './saving.ts';

const MB = 1024 * 1024;
const BUSY = (who: string) => new ApiError(502, `${who} did not answer. Try again in a moment.`, 'from_failed');

/* ---- passing a file on ---- */

const most = async (env: Env, user: User) => TIERS[await tierOf(env, user)].fileBytes;
const tooLarge = (max: number) => new ApiError(413, `On your plan, a file can be up to ${max >= 1024 * MB ? `${max / 1024 / MB} GB` : `${max / MB} MB`}.`, 'too_large');

/** Always a download under the sandbox rules every reply has, so a page or a script in it never runs here. */
function passOn(from: Response, name: string, max: number): Response {
  const said = from.headers.get('content-encoding') ? NaN : Number(from.headers.get('content-length') ?? NaN);
  if (said > max) { void from.body?.cancel(); throw tooLarge(max); }
  let size = 0;
  // Not everybody says how large a file is, so it is also counted on the way.
  const body = Number.isFinite(said) ? from.body : from.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) { size += chunk.byteLength; if (size > max) out.error(new Error('too large')); else out.enqueue(chunk); },
  }));
  return new Response(body ?? '', { headers: {
    'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, no-store', 'X-File-Name': encodeURIComponent(name.replace(/\p{Surrogate}/gu, '_')),
    'Content-Disposition': attachment(name), ...(Number.isFinite(said) ? { 'Content-Length': String(said) } : {}),
  } });
}

/** Waits only so long for the answer to begin. The file itself may take its time. */
async function ask(who: string, url: string, init: RequestInit = {}): Promise<Response> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 20_000);
  try { return await fetch(url, { ...init, signal: stop.signal }); } catch { throw BUSY(who); } finally { clearTimeout(timer); }
}

/* ---- a link ---- */

/** The link people copy in Google Drive or Dropbox opens a page about the file. This is where the file itself is. */
export function direct(link: string): string {
  const url = new URL(link);
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'dropbox.com' && /^\/(s|scl|sh)\//.test(url.pathname)) { url.searchParams.set('dl', '1'); return url.href; }
  const [, kind, id] = /^\/(document|spreadsheets|presentation)\/d\/([\w-]+)/.exec(url.pathname) ?? [];
  if (host === 'docs.google.com' && id && id !== 'e') return `https://docs.google.com/${kind}/d/${id}/export?format=${{ document: 'docx', spreadsheets: 'xlsx', presentation: 'pptx' }[kind]}`;
  const file = host === 'drive.google.com' && (/^\/file\/d\/([\w-]+)/.exec(url.pathname)?.[1] ?? (/^\/(open|uc)$/.test(url.pathname) && url.searchParams.get('id')));
  return file ? `https://drive.usercontent.google.com/download?${new URLSearchParams({ id: file, export: 'download' })}` : url.href;
}

const EXT: Record<string, string> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/heic': 'heic', 'image/tiff': 'tiff',
  'text/plain': 'txt', 'text/csv': 'csv', 'application/zip': 'zip', 'application/rtf': 'rtf', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};
const decoded = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
function nameOf(r: Response, url: string): string {
  const said = r.headers.get('content-disposition') ?? '';
  const star = /filename\*\s*=\s*utf-8''([^;]+)/i.exec(said)?.[1];
  const name = cleanName((star ? decoded(star) : /filename\s*=\s*"?([^";]+)"?/i.exec(said)?.[1]) || decoded(new URL(url).pathname.split('/').pop() ?? '')).trim() || 'file';
  const ext = EXT[(r.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()];
  return /\.[a-z0-9]{1,5}$/i.test(name) || !ext ? name : `${name}.${ext}`;
}

export async function fromLink(request: Request, env: Env, user: User): Promise<Response> {
  const raw = str((await readJson(request)).url).trim();
  let url = direct(checkRemoteUrl(/^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : `https://${raw}`));
  const max = await most(env, user);
  const own = [new URL(request.url).hostname, env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).hostname : ''].filter(Boolean);
  await countUse(env, user.id, 'from', 300, 'You have added a lot of files from elsewhere today. Try again tomorrow.');
  for (let hop = 0; hop < 7; hop += 1) {
    const at = new URL(url);
    // Every address on the way is checked, not only the first: a harmless one can lead to one that is not allowed.
    if (!allowedDestination(at) || own.some((h) => at.hostname === h || at.hostname === `www.${h}`)) throw new ApiError(400, 'That address is not allowed.', 'blocked_url');
    const real = env.ENVIRONMENT === 'local' && env.EGRESS_FIXTURE_ORIGIN && at.hostname === FIXTURE_HOST ? env.EGRESS_FIXTURE_ORIGIN + at.pathname + at.search : at.href;
    const r = await ask('That site', real, { redirect: 'manual', headers: { Accept: '*/*', 'Accept-Encoding': 'identity' } });
    const next = [301, 302, 303, 307, 308].includes(r.status) && r.headers.get('location');
    if (next) { void r.body?.cancel(); if (!URL.canParse(next, url)) break; url = new URL(next, url).href; continue; }
    const page = /^text\/html/i.test(r.headers.get('content-type') ?? '') && !/\.html?$/i.test(at.pathname) && !r.headers.get('content-disposition');
    if (!r.ok || page) {
      void r.body?.cancel();
      throw page && r.ok ? new ApiError(415, 'That link opens a page, not a file.', 'not_a_file')
        : new ApiError(422, r.status === 401 ? 'That file is private. Ask for a link that everyone can open.' : r.status === 403 ? 'That site does not let us take the file. Download it, then add it from your device.' : [404, 410].includes(r.status) ? 'There is no file at that link.' : 'That site did not give the file.', 'no_file');
    }
    return passOn(r, nameOf(r, url), max);
  }
  throw new ApiError(422, 'That site did not give the file.', 'no_file');
}

/* ---- Dropbox and OneDrive: connected once, and then listed here ---- */

type Entry = { id: string; name: string; size?: number };
type Listing = { folders: Entry[]; files: Entry[]; more?: string };
type Cloud = {
  name: string; keys: (env: Env) => [string, string]; login: string; token: string; ask: Record<string, string>;
  list: (auth: HeadersInit, folder: string, more: string) => Promise<Response>; read: (data: unknown) => Listing;
  file: (auth: Record<string, string>, id: string) => Promise<Response>; end?: (auth: HeadersInit) => Promise<unknown>; id: RegExp;
};
type DropboxList = { entries: Array<{ '.tag': string; id: string; name: string; size?: number }>; cursor: string; has_more: boolean };
type GraphList = { value: Array<{ id: string; name: string; size?: number; folder?: object; file?: object }>; '@odata.nextLink'?: string };
const GRAPH = 'https://graph.microsoft.com/v1.0';
const DROPBOX = 'https://api.dropboxapi.com/2';

const CLOUDS: Record<string, Cloud> = {
  dropbox: {
    name: 'Dropbox', keys: (env) => [env.DROPBOX_KEY, env.DROPBOX_SECRET], id: /^id:[\w-]{1,200}$/,
    login: 'https://www.dropbox.com/oauth2/authorize', token: 'https://api.dropboxapi.com/oauth2/token',
    ask: { token_access_type: 'offline', scope: 'files.metadata.read files.content.read' },
    list: (auth, folder, more) => ask('Dropbox', `${DROPBOX}/files/list_folder${more ? '/continue' : ''}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(more ? { cursor: more } : { path: folder, limit: 200, include_non_downloadable_files: false }) }),
    read: (data) => {
      const { entries, cursor, has_more: more } = data as DropboxList;
      const of = (tag: string) => entries.filter((e) => e['.tag'] === tag).map(({ id, name, size }) => ({ id, name, size }));
      return { folders: of('folder'), files: of('file'), ...(more ? { more: cursor } : {}) };
    },
    file: (auth, id) => ask('Dropbox', 'https://content.dropboxapi.com/2/files/download', { method: 'POST', headers: { ...auth, 'Dropbox-API-Arg': JSON.stringify({ path: id }) } }),
    end: (auth) => ask('Dropbox', `${DROPBOX}/auth/token/revoke`, { method: 'POST', headers: auth }),
  },
  onedrive: {
    name: 'OneDrive', keys: (env) => [env.MICROSOFT_ID, env.MICROSOFT_SECRET], id: /^[\w!.-]{1,200}$/,
    login: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize', token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    ask: { response_mode: 'query', scope: 'offline_access Files.Read' },
    list: (auth, folder, more) => {
      if (more && !more.startsWith(`${GRAPH}/`)) throw new ApiError(400, 'That folder cannot be opened.', 'bad_folder'); // the person's key goes along with it
      return ask('OneDrive', more || `${GRAPH}/me/drive/${folder ? `items/${encodeURIComponent(folder)}` : 'root'}/children?$select=id,name,size,file,folder&$top=200`, { headers: auth });
    },
    read: (data) => {
      const { value, '@odata.nextLink': more } = data as GraphList;
      const of = (kind: 'folder' | 'file') => value.filter((e) => e[kind]).map(({ id, name, size }) => ({ id, name, size }));
      return { folders: of('folder'), files: of('file'), ...(more ? { more } : {}) };
    },
    file: async (auth, id) => {
      const r = await ask('OneDrive', `${GRAPH}/me/drive/items/${encodeURIComponent(id)}/content`, { headers: auth, redirect: 'manual' });
      const to = r.headers.get('location');
      return r.status === 302 && to?.startsWith('https://') ? ask('OneDrive', to) : r; // that address needs no key, so it gets none
    },
  },
};
const ready = (env: Env, id: string) => Boolean(Object.hasOwn(CLOUDS, id) && CLOUDS[id].keys(env).every(Boolean));
const pickerReady = (env: Env) => str(env.GOOGLE_PICKER) === 'on' && driveReady(env);
/** The places this copy of the site is set up for. The page offers no others. */
export const places = (env: Env) => [...(pickerReady(env) ? ['google'] : []), ...Object.keys(CLOUDS).filter((id) => ready(env, id))];
function cloudOf(env: Env, id: string): Cloud {
  if (!ready(env, id)) throw new ApiError(503, 'That isn’t set up yet.', 'from_unavailable');
  return CLOUDS[id];
}

const backTo = (request: Request, env: Env, id: string) => `${homeOrigin(request, env)}/api/from/${id}/callback`;
const GOOGLE_BACK = '/api/connections/google-drive/callback'; // the address Google already knows
const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
const UUID = /^[0-9a-f-]{36}$/;

/** Opened in a small window of its own. Leads on to the sign-in or file window of the place itself. */
export async function openPlace(request: Request, env: Env, user: User, id: string): Promise<Response> {
  const mark = str(new URL(request.url).searchParams.get('for'));
  if (!UUID.test(mark)) throw new ApiError(400, 'Start from the page again.', 'bad_request');
  const state = await signNote(env, `${user.id}.${id}.${mark}`);
  let url: URL;
  if (id === 'google') {
    if (!pickerReady(env)) throw new ApiError(503, 'That isn’t set up yet.', 'from_unavailable');
    url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    // Google's own file window: this app gets to see the chosen files and no others.
    url.search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: homeOrigin(request, env) + GOOGLE_BACK, response_type: 'code', scope: DRIVE_FILE, access_type: 'online', prompt: 'consent', trigger_onepick: 'true', allow_multiple: 'true', state }).toString();
  } else {
    const c = cloudOf(env, id);
    url = new URL(c.login);
    url.search = new URLSearchParams({ client_id: c.keys(env)[0], redirect_uri: backTo(request, env, id), response_type: 'code', ...c.ask, state }).toString();
  }
  return new Response(null, { status: 303, headers: { Location: url.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

/** The last page in that small window. It tells the page it came from, and closes itself. */
function donePage(mark: string, ok: boolean): Response {
  const say = ok ? 'Done. You can close this window.' : 'That did not work. Close this window and try again.';
  return new Response(`<!doctype html><html lang="en" data-mark="${mark}" data-ok="${ok ? 1 : 0}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Stationarry</title><style>body{display:grid;place-items:center;min-height:90vh;margin:0;padding:20px;background:#101113;color:#f4f4f5;font:16px system-ui;text-align:center}</style><p>${say}</p><script src="/done.js"></script></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': `${plainPagePolicy('')}; script-src 'self'` } });
}

/** GET, opened by a redirect from the other site, so it checks by itself who is signed in. */
export async function placeDone(request: Request, env: Env, id: string): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const user = await currentUser(request, env);
  const [who, place, mark] = (await readNote(env, str(q.get('state'))).catch(() => null))?.split('.') ?? [];
  if (!user || who !== user.id || place !== id || !UUID.test(mark ?? '')) return donePage('', false);
  const code = str(q.get('code'));
  if (!code) return donePage(mark, false);
  try {
    if (id === 'google') { await picked(request, env, user, mark, code, str(q.get('picked_file_ids'))); return donePage(mark, true); }
    const c = cloudOf(env, id);
    const got = await tokens(env, c, { grant_type: 'authorization_code', code, redirect_uri: backTo(request, env, id) });
    if (!got.refresh_token) throw new Error('no lasting key');
    await env.DB.prepare('INSERT INTO clouds (user_id, cloud, token, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (user_id, cloud) DO UPDATE SET token = ?3, updated_at = ?4').bind(user.id, id, await seal(env, `${user.id} ${id}`, got.refresh_token), Date.now()).run();
    return donePage(mark, true);
  } catch (e) { log('from.connect_failed', { place: id, name: e instanceof Error ? e.name : 'unknown' }); return donePage(mark, false); }
}

type Tokens = { access_token?: string; refresh_token?: string; scope?: string; error?: string };
async function tokens(env: Env, c: Cloud, fields: Record<string, string>): Promise<Tokens> {
  const [client_id, client_secret] = c.keys(env);
  const r = await ask(c.name, c.token, { method: 'POST', body: new URLSearchParams({ client_id, client_secret, ...fields }) });
  const got = await r.json<Tokens>().catch((): Tokens => ({}));
  if (got.error === 'invalid_grant') return { error: got.error };
  if (!r.ok || !got.access_token) { log('from.token_failed', { place: c.name, status: r.status }); throw BUSY(c.name); }
  return got;
}
const forget = (env: Env, userId: string, id: string) => env.DB.prepare('DELETE FROM clouds WHERE user_id = ?1 AND cloud = ?2').bind(userId, id).run();
/** Null when it is not connected, or was disconnected over there. */
async function keyTo(env: Env, userId: string, id: string): Promise<Record<string, string> | null> {
  const row = await env.DB.prepare('SELECT token FROM clouds WHERE user_id = ?1 AND cloud = ?2').bind(userId, id).first<{ token: string }>();
  if (!row) return null;
  const old = await unseal(env, `${userId} ${id}`, row.token).catch(() => '');
  const got: Tokens = old ? await tokens(env, CLOUDS[id], { grant_type: 'refresh_token', refresh_token: old }) : { error: 'invalid_grant' };
  if (got.error) { await forget(env, userId, id); return null; }
  // Microsoft gives a new lasting key each time and asks that the old one be thrown away.
  if (got.refresh_token && got.refresh_token !== old) await env.DB.prepare('UPDATE clouds SET token = ?3, updated_at = ?4 WHERE user_id = ?1 AND cloud = ?2').bind(userId, id, await seal(env, `${userId} ${id}`, got.refresh_token), Date.now()).run();
  return { Authorization: `Bearer ${got.access_token}` };
}

export async function listCloud(request: Request, env: Env, user: User, id: string): Promise<Response> {
  const c = cloudOf(env, id);
  const q = new URL(request.url).searchParams;
  const folder = str(q.get('in'));
  if (folder && !c.id.test(folder)) throw new ApiError(400, 'That folder cannot be opened.', 'bad_folder');
  const auth = await keyTo(env, user.id, id);
  if (!auth) return json({ connected: false });
  const r = await c.list(auth, folder, str(q.get('more')));
  if (r.status === 401) { await forget(env, user.id, id); return json({ connected: false }); }
  if (!r.ok) { log('from.list_failed', { place: id, status: r.status }); throw [404, 409].includes(r.status) ? new ApiError(404, 'That folder is gone.', 'not_found') : BUSY(c.name); }
  const { folders, files, more } = c.read(await r.json());
  return json({ connected: true, folders, files, ...(more ? { more } : {}) });
}

export async function cloudFile(request: Request, env: Env, user: User, id: string): Promise<Response> {
  const c = cloudOf(env, id);
  const q = new URL(request.url).searchParams;
  if (!c.id.test(str(q.get('id')))) throw new ApiError(400, 'That file cannot be opened.', 'bad_file');
  await countUse(env, user.id, 'from', 300, 'You have added a lot of files from elsewhere today. Try again tomorrow.');
  const auth = await keyTo(env, user.id, id);
  if (!auth) throw new ApiError(409, `Connect ${c.name} again.`, 'from_not_connected');
  const r = await c.file(auth, str(q.get('id')));
  if (!r.ok) { void r.body?.cancel(); log('from.file_failed', { place: id, status: r.status }); throw [404, 409].includes(r.status) ? new ApiError(404, 'That file is gone.', 'not_found') : BUSY(c.name); }
  return passOn(r, cleanName(q.get('name')) || 'file', await most(env, user));
}

export const cloudsOf = async (env: Env, userId: string) => {
  const { results } = await env.DB.prepare('SELECT cloud FROM clouds WHERE user_id = ?').bind(userId).all<{ cloud: string }>();
  return Object.keys(CLOUDS).filter((id) => ready(env, id)).map((id) => ({ id, name: CLOUDS[id].name, connected: results.some((r) => r.cloud === id) }));
};
/** Also ends the permission over there, where that can be done. If nobody answers it is still forgotten here. */
async function dropCloud(env: Env, userId: string, id: string): Promise<void> {
  const c = CLOUDS[id];
  try { const auth = c.end && ready(env, id) && await keyTo(env, userId, id); if (auth) await c.end!(auth); } catch { log('from.revoke_failed', { place: id }); }
  await forget(env, userId, id);
}
export async function disconnectCloud(env: Env, user: User, id: string): Promise<Response> { cloudOf(env, id); await dropCloud(env, user.id, id); return json({ ok: true }); }
/** When an account is deleted. */
export async function dropClouds(env: Env, userId: string): Promise<void> {
  const { results } = await env.DB.prepare('SELECT cloud FROM clouds WHERE user_id = ?').bind(userId).all<{ cloud: string }>();
  for (const { cloud } of results) if (Object.hasOwn(CLOUDS, cloud)) await dropCloud(env, userId, cloud);
  await env.DB.batch([env.DB.prepare('DELETE FROM clouds WHERE user_id = ?').bind(userId), env.DB.prepare('DELETE FROM picks WHERE user_id = ?').bind(userId)]);
}

/* ---- Google Drive: chosen in Google's own window ---- */

/** Google's own documents are no files. They come as what Office makes of them. */
const AS: Record<string, [string, string]> = {
  'application/vnd.google-apps.document': ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  'application/vnd.google-apps.spreadsheet': ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  'application/vnd.google-apps.presentation': ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  'application/vnd.google-apps.drawing': ['pdf', 'application/pdf'],
};
type Picked = { id: string; name: string; size?: number; as?: string };
const FILES = 'https://www.googleapis.com/drive/v3/files';

async function picked(request: Request, env: Env, user: User, mark: string, code: string, ids: string): Promise<void> {
  const r = await ask('Google Drive', 'https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: homeOrigin(request, env) + GOOGLE_BACK, grant_type: 'authorization_code' }) });
  const { access_token: token } = await r.json<Tokens>();
  if (!r.ok || !token) throw new Error('no key');
  const wanted = ids.split(',').filter((id) => /^[\w-]{5,200}$/.test(id)).slice(0, 50);
  const files = (await Promise.all(wanted.map(async (id): Promise<Picked | null> => {
    const one = await ask('Google Drive', `${FILES}/${id}?fields=name,size,mimeType&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` } });
    if (!one.ok) { void one.body?.cancel(); return null; }
    const f = await one.json<{ name?: string; size?: string; mimeType?: string }>();
    const as = AS[f.mimeType ?? ''];
    if (!as && f.mimeType?.startsWith('application/vnd.google-apps.')) return null; // a folder, a form, a map: nothing to take
    const name = cleanName(f.name) || 'file';
    return as ? { id, name: name.toLowerCase().endsWith(`.${as[0]}`) ? name : `${name}.${as[0]}`, as: as[1] } : { id, name, size: Number(f.size) || undefined };
  }))).filter((f): f is Picked => Boolean(f));
  await env.DB.prepare('INSERT INTO picks (id, user_id, token, files, expires_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (id) DO NOTHING').bind(mark, user.id, await seal(env, `${user.id} ${mark}`, token), JSON.stringify(files), Date.now() + 3_600_000).run();
}
const pickOf = (env: Env, user: User, mark: string) => env.DB.prepare('SELECT token, files FROM picks WHERE id = ?1 AND user_id = ?2 AND expires_at > ?3').bind(mark, user.id, Date.now()).first<{ token: string; files: string }>();

/** What was chosen, or that nothing has been chosen yet. */
export async function listPicked(env: Env, user: User, mark: string): Promise<Response> {
  const pick = await pickOf(env, user, mark);
  return json({ files: pick ? (JSON.parse(pick.files) as Picked[]).map(({ name, size }, n) => ({ id: String(n), name, size })) : null });
}
export async function pickedFile(env: Env, user: User, mark: string, n: number): Promise<Response> {
  const pick = await pickOf(env, user, mark);
  const file = pick && (JSON.parse(pick.files) as Picked[])[n];
  if (!file) throw new ApiError(404, 'Choose the file again.', 'not_found');
  await countUse(env, user.id, 'from', 300, 'You have added a lot of files from elsewhere today. Try again tomorrow.');
  const r = await ask('Google Drive', `${FILES}/${file.id}${file.as ? `/export?${new URLSearchParams({ mimeType: file.as })}` : '?alt=media&supportsAllDrives=true'}`, { headers: { Authorization: `Bearer ${await unseal(env, `${user.id} ${mark}`, pick.token)}` } });
  if (!r.ok) { void r.body?.cancel(); log('from.file_failed', { place: 'google', status: r.status }); throw r.status === 403 && file.as ? new ApiError(422, 'This document is too large for Google to hand over.', 'no_file') : BUSY('Google Drive'); }
  return passOn(r, file.name, await most(env, user));
}
