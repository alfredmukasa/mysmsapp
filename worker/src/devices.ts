/** Where somebody is signed in, and signing those places out. Tokens never leave the server: a place is named by its id. */
import { sessionId, type User } from './auth.ts';
import { ApiError, json, readJson, str } from './http.ts';

/** "Chrome on Mac" from what a browser says about itself. The phone app's own requests say little, so they are just "Phone app". */
export function deviceName(agent: string): string {
  if (!agent) return 'Unknown device';
  const on = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/i.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows' : /CrOS/.test(agent) ? 'Chromebook' : /Mac OS X|Macintosh/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : '';
  if (/okhttp|CFNetwork|Expo|Stationarry/i.test(agent)) return on ? `Phone app on ${on}` : 'Phone app';
  // Order matters: most browsers also claim to be Chrome, and Chrome claims to be Safari.
  const browser = /Edg(e|A|iOS)?\//.test(agent) ? 'Edge' : /OPR\/|Opera/.test(agent) ? 'Opera' : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /Firefox\/|FxiOS/.test(agent) ? 'Firefox' : /Chrome\/|CriOS/.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : '';
  return [browser || 'Browser', on].filter(Boolean).join(' on ');
}

type Row = { id: string; userAgent: string | null; createdAt: string; updatedAt: string };

export async function listDevices(request: Request, env: Env, user: User): Promise<Response> {
  const here = await sessionId(request, env);
  const { results } = await env.DB.prepare('SELECT id, userAgent, createdAt, updatedAt FROM session WHERE userId = ?1 AND expiresAt > ?2 ORDER BY updatedAt DESC LIMIT 100').bind(user.id, new Date().toISOString()).all<Row>();
  return json({
    devices: results.map((s) => ({ id: s.id, name: deviceName(s.userAgent ?? ''), here: s.id === here, since: Date.parse(s.createdAt), used: Date.parse(s.updatedAt) })).sort((a, b) => Number(b.here) - Number(a.here)),
  });
}

/** One place by its id, or everywhere but here. Says how many were really signed out. */
export async function signOutDevices(request: Request, env: Env, user: User): Promise<Response> {
  const input = await readJson(request);
  const here = await sessionId(request, env);
  const id = str(input.id);
  if (!id && input.others !== true) throw new ApiError(400, 'Say which device to sign out.', 'bad_device');
  if (id === here) throw new ApiError(400, 'That is this device. Use “Sign out” at the top.', 'this_device');
  const gone = id
    ? env.DB.prepare('DELETE FROM session WHERE userId = ?1 AND id = ?2 RETURNING expiresAt').bind(user.id, id)
    : env.DB.prepare('DELETE FROM session WHERE userId = ?1 AND id != ?2 RETURNING expiresAt').bind(user.id, here);
  const { results } = await gone.all<{ expiresAt: string }>();
  const now = new Date().toISOString();
  return json({ ok: true, count: results.filter((s) => s.expiresAt > now).length });
}
