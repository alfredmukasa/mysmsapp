/** What a sender can do: start a transfer, upload, see how it is going, and end it. */
import type { User } from '../auth.ts';
import { requireFresh } from '../auth.ts';
import { ApiError, DAY_MS, countUse, json, log, readJson, str } from '../http.ts';
import { cleanName } from '../files.ts';
import { TIERS, sharingOffered, tierOf } from '../plan.ts';
import { event, eventIf } from './events.ts';
import { checkStatus, scannerState } from './health.ts';
import { askCode, refuses, sharingNow, tryCode } from './invites.ts';
import { addressHash, addressOf } from './keys.ts';
import { closeTransfer, waitingKey, writeNote } from './remove.ts';
import { CODE_TRIES, CODE_WAIT_MS, DOWNLOAD_LIMITS, GB, KINDS, LIFETIMES, LONGEST_DAYS, MB, OPEN_MS, REVOKED_MS, SHOWN_MS, UPLOAD_MS, USUAL_LIMIT, extOf, limitsOf, size as sized } from './rules.ts';
import { release } from './scan.ts';
import { kick, task, taskId, tasksFor } from './tasks.ts';

export type Transfer = {
  id: string; user_id: string; state: string; days: number; files: number; bytes: number; download_limit: number; notify: number; early: number; created_at: number; touched_at: number;
  finished_at: number; expires_at: number; held_by: string; closed_at: number; closed_why: string; purge_at: number; purged_at: number;
};
type Obj = { id: string; transfer_id: string; position: number; name: string; ext: string; size: number; part_size: number; upload_id: string; state: string; reason: string; checked_at: number; scans: number };
type Person = { id: string; transfer_id: string; email: string; state: string; invited_at: number; opened_at: number; started: number; done: number };

/* ---- who may send ---- */

/** Confirmed by email is not enough, because the site can be set up to skip that step. Google vouches for an address; otherwise a code does. */
export async function addressProven(env: Env, user: User): Promise<boolean> {
  return Boolean(await env.DB.prepare(
    `SELECT 1 FROM share_senders WHERE user_id = ?1 AND email = ?2 UNION SELECT 1 FROM account WHERE userId = ?1 AND providerId = 'google'`,
  ).bind(user.id, addressOf(user.email)).first());
}
/** Checked before a transfer is made, for every part of an upload, when it is finished and when somebody is invited. `release` checks it once more. */
async function maySend(env: Env, user: User): Promise<void> {
  if (!sharingNow(env)) throw new ApiError(503, 'Sharing files is switched off right now. Please check back soon.', 'service_off');
  if (await tierOf(env, user) !== 'premium') throw new ApiError(402, 'Sharing files is part of Premium.', 'premium_needed');
  if (!await addressProven(env, user)) throw new ApiError(403, 'Confirm your email address first.', 'confirm_address');
}

export async function askSenderCode(env: Env, ctx: ExecutionContext, user: User): Promise<Response> {
  if (!sharingOffered(env)) throw new ApiError(503, 'Sharing files is switched off right now. Please check back soon.', 'service_off');
  const made = await askCode(env, 'sender', user.id, user.id, 5, CODE_WAIT_MS);
  if (!made) throw new ApiError(429, 'A code was sent a short while ago. Look in your inbox, or wait before you ask for another one.', 'wait', { waitMs: CODE_WAIT_MS });
  ctx.waitUntil(kick(env, [taskId('code', made)]));
  return json({ ok: true, digits: 8, waitMs: CODE_WAIT_MS });
}
export async function proveSender(request: Request, env: Env, user: User): Promise<Response> {
  await countUse(env, user.id, 'share-wrong', 30, 'Too many wrong codes today. Try again tomorrow.');
  if (await tryCode(env, 'sender', user.id, user.id, str((await readJson(request)).code).replace(/\D/g, ''), CODE_TRIES) !== 'right') throw new ApiError(403, 'That code is not right, or it is no longer valid. Check it, or ask for a new one.', 'bad_code');
  await env.DB.batch([
    env.DB.prepare('INSERT INTO share_senders (user_id, email, proven_at) VALUES (?1, ?2, ?3) ON CONFLICT (user_id) DO UPDATE SET email = ?2, proven_at = ?3').bind(user.id, addressOf(user.email), Date.now()),
    event(env, 'address_proven', 'sender', '', user.id),
  ]);
  return json({ ok: true });
}

/* ---- what somebody prefers ---- */

const prefsOf = async (env: Env, userId: string) => (await env.DB.prepare('SELECT days, notify, early FROM share_prefs WHERE user_id = ?').bind(userId).first<{ days: number; notify: number; early: number }>()) ?? { days: LONGEST_DAYS, notify: 0, early: 0 };
/** The rules as they are. They are only ever told, never taken from a request. */
export function sharingRules(env: Env) {
  const limits = limitsOf(env);
  return { days: LIFETIMES, limits: DOWNLOAD_LIMITS, usualLimit: USUAL_LIMIT, fileBytes: limits.fileBytes, transferBytes: limits.transferBytes, files: limits.files, people: limits.people, kinds: KINDS, openMinutes: OPEN_MS / 60_000 };
}
/** With this person's choices, and what is left of the month. */
export async function sharingView(env: Env, user: User): Promise<Response> {
  const limits = limitsOf(env);
  const [tier, proven, prefs, check, scanner, used] = await Promise.all([tierOf(env, user), addressProven(env, user), prefsOf(env, user.id), checkStatus(env), scannerState(env),
    env.DB.prepare('SELECT bytes FROM share_usage WHERE who = ?1 AND period = ?2').bind(user.id, new Date().toISOString().slice(0, 7)).first<{ bytes: number }>()]);
  return json({
    on: sharingNow(env), premium: tier === 'premium', proven, email: user.email,
    rules: sharingRules(env),
    check: { status: check, signatures: scanner?.signatures ?? null },
    month: { used: used?.bytes ?? 0, limit: limits.monthBytes },
    prefs: { days: prefs.days, notify: Boolean(prefs.notify), early: Boolean(prefs.early) },
  });
}
export async function savePrefs(request: Request, env: Env, user: User): Promise<Response> {
  const input = await readJson(request);
  const days = Number(input.days);
  if (!LIFETIMES.includes(days)) throw new ApiError(400, 'Files can be shared for 1, 3 or 7 days.', 'bad_days');
  await env.DB.batch([
    env.DB.prepare('INSERT INTO share_prefs (user_id, days, notify, early, updated_at) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (user_id) DO UPDATE SET days = ?2, notify = ?3, early = ?4, updated_at = ?5').bind(user.id, days, input.notify === true ? 1 : 0, input.early === true ? 1 : 0, Date.now()),
    event(env, 'prefs', 'sender', '', user.id),
  ]);
  return sharingView(env, user);
}

/* ---- a new transfer ---- */

const EMAIL = /^[^\s@<>"',;:\\()[\]]{1,64}@[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+$/i;
function readPeople(value: unknown, most: number): string[] {
  const list = Array.isArray(value) ? [...new Set(value.map((x) => addressOf(str(x))).filter(Boolean))] : [];
  if (!list.length) throw new ApiError(400, 'Add the email address of the person who should get this.', 'no_people');
  if (list.length > most) throw new ApiError(400, `You can share with up to ${most} people at a time.`, 'too_many_people');
  const bad = list.find((x) => x.length > 254 || !EMAIL.test(x));
  if (bad) throw new ApiError(400, 'One of the email addresses does not look right.', 'bad_address', { address: bad.slice(0, 254) });
  return list;
}
/** Storage takes 10,000 parts, all of one size but the last. */
const partSize = (bytes: number) => (bytes > GB ? 16 * MB : 8 * MB);

export async function createTransfer(request: Request, env: Env, user: User): Promise<Response> {
  const input = await readJson(request, 64 * 1024);
  await maySend(env, user);
  const limits = limitsOf(env);
  const given = Array.isArray(input.files) ? input.files as Array<Record<string, unknown>> : [];
  if (!given.length) throw new ApiError(400, 'Choose a file first.', 'no_files');
  if (given.length > limits.files) throw new ApiError(400, `You can share up to ${limits.files} files at a time. Put more into one ZIP.`, 'too_many_files');
  const files = given.map((f) => {
    const name = cleanName(f?.name).trim();
    const bytes = Number(f?.size);
    const ext = extOf(name);
    if (!name || !ext) throw new ApiError(415, 'This kind of file cannot be shared. Documents, photos, sound, video and ZIP files can.', 'bad_type', { name });
    if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new ApiError(400, 'One of the files is empty.', 'bad_size', { name });
    if (bytes > limits.fileBytes) throw new ApiError(413, `A file can be up to ${sized(limits.fileBytes)}, which is the most we can check for malware.`, 'too_large', { name, limit: limits.fileBytes });
    return { id: crypto.randomUUID(), name, ext, bytes, part: partSize(bytes) };
  });
  const total = files.reduce((n, f) => n + f.bytes, 0);
  if (total > limits.transferBytes) throw new ApiError(413, `Together the files can be up to ${sized(limits.transferBytes)}.`, 'too_large');
  const people = readPeople(input.people, limits.people);
  const prefs = await prefsOf(env, user.id);
  const days = input.days === undefined ? prefs.days : Number(input.days);
  if (!LIFETIMES.includes(days)) throw new ApiError(400, 'Files can be shared for 1, 3 or 7 days.', 'bad_days');
  const limit = input.limit === undefined ? USUAL_LIMIT : Number(input.limit);
  if (!DOWNLOAD_LIMITS.includes(limit)) throw new ApiError(400, 'Choose how often each person may download.', 'bad_limit');
  if (input.agree !== true) throw new ApiError(400, 'Confirm that you may share these files.', 'agree');
  const flag = (value: unknown, usual: number) => (value === undefined ? usual : value === true ? 1 : 0);
  await countUse(env, user.id, 'transfer', 100, 'You have shared a lot today. Try again tomorrow.');

  const id = crypto.randomUUID();
  const now = Date.now();
  const at = new Date(now).toISOString();
  const [month, day] = [at.slice(0, 7), at.slice(0, 10)];
  const made = 'EXISTS (SELECT 1 FROM share_transfers WHERE id = ?1)';
  // Room, checks and the number of uploads are all taken in the step that looks whether there is any left.
  const usage = (who: string, period: string) => env.DB.prepare(`INSERT INTO share_usage (who, period, bytes) SELECT ?2, ?3, ?4 WHERE ${made} ON CONFLICT (who, period) DO UPDATE SET bytes = bytes + ?4`).bind(id, who, period, total);
  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO share_transfers (id, user_id, state, days, files, bytes, download_limit, notify, early, created_at, touched_at, expires_at)
       SELECT ?1, ?2, 'uploading', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?10
       WHERE (SELECT COALESCE(SUM(bytes), 0) FROM share_transfers WHERE user_id = ?2 AND purged_at = 0) + ?5 <= ?11
         AND (SELECT COUNT(*) FROM share_transfers WHERE user_id = ?2 AND state = 'uploading' AND closed_at = 0) < ?12
         AND (SELECT COUNT(*) FROM share_transfers WHERE user_id = ?2 AND closed_at = 0) < ?13
         AND COALESCE((SELECT bytes FROM share_usage WHERE who = ?2 AND period = ?14), 0) + ?5 <= ?15
         AND COALESCE((SELECT bytes FROM share_usage WHERE who = 'everyone' AND period = ?16), 0) + ?5 <= ?17`,
    ).bind(id, user.id, days, files.length, total, limit, flag(input.notify, prefs.notify), flag(input.early, prefs.early), now, now + UPLOAD_MS, TIERS.premium.shareBytes, limits.uploads, limits.transfers, month, limits.monthBytes, day, limits.siteDayBytes),
    ...files.map((f, i) => env.DB.prepare(`INSERT INTO share_objects (id, transfer_id, position, name, ext, size, part_size, state) SELECT ?2, ?1, ?3, ?4, ?5, ?6, ?7, 'uploading' WHERE ${made}`).bind(id, f.id, i, f.name, f.ext, f.bytes, f.part)),
    ...await Promise.all(people.map(async (email) => env.DB.prepare(`INSERT INTO share_recipients (id, transfer_id, email, address_hash, state) SELECT ?2, ?1, ?3, ?4, 'waiting' WHERE ${made}`).bind(id, crypto.randomUUID(), email, await addressHash(env, email)))),
    usage(user.id, month), usage('everyone', day),
    eventIf(env, 'EXISTS (SELECT 1 FROM share_transfers WHERE id = ?8)', [id], 'created', 'sender', id, user.id),
  ]);
  if (!results[0].meta.changes) throw await whyNot(env, user, total, month);

  try {
    const uploads = await Promise.all(files.map(async (f) => ({ id: f.id, upload: await env.QUARANTINE.createMultipartUpload(waitingKey(id, f.id), { httpMetadata: { contentType: 'application/octet-stream' } }) })));
    await env.DB.batch(uploads.map((u) => env.DB.prepare('UPDATE share_objects SET upload_id = ?2 WHERE id = ?1').bind(u.id, u.upload.uploadId)));
  } catch (e) { await closeTransfer(env, id, 'unfinished', 'system'); throw e; }
  return json({ id, files: files.map((f) => ({ id: f.id, partSize: f.part, parts: [] })) }, 201);
}
async function whyNot(env: Env, user: User, total: number, month: string): Promise<ApiError> {
  const limits = limitsOf(env);
  const n = async (sql: string, ...v: unknown[]) => (await env.DB.prepare(sql).bind(...v).first<{ n: number }>())?.n ?? 0;
  if (await n(`SELECT COUNT(*) AS n FROM share_transfers WHERE user_id = ? AND state = 'uploading' AND closed_at = 0`, user.id) >= limits.uploads) return new ApiError(429, 'Too many uploads at the same time. Let one finish, or delete it.', 'upload_quota');
  if (await n('SELECT COALESCE(SUM(bytes), 0) AS n FROM share_transfers WHERE user_id = ? AND purged_at = 0', user.id) + total > TIERS.premium.shareBytes) return new ApiError(413, `You can have ${sized(TIERS.premium.shareBytes)} shared at a time. Delete something first.`, 'share_full');
  if (await n('SELECT COALESCE(SUM(bytes), 0) AS n FROM share_usage WHERE who = ? AND period = ?', user.id, month) + total > limits.monthBytes) return new ApiError(429, `You can send ${sized(limits.monthBytes)} a month, and this would be more.`, 'month_full');
  return new ApiError(503, 'We can’t check any more files today. Try again tomorrow.', 'site_full');
}

async function mine(env: Env, user: User, id: string): Promise<Transfer> {
  const t = await env.DB.prepare('SELECT * FROM share_transfers WHERE id = ?1 AND user_id = ?2').bind(id, user.id).first<Transfer>();
  if (!t) throw new ApiError(404, 'This is no longer here.', 'not_found');
  return t;
}
function uploading(t: Transfer): void {
  if (t.closed_at || t.expires_at <= Date.now()) throw new ApiError(410, 'This upload has ended. Start again.', 'ended');
  if (t.state !== 'uploading') throw new ApiError(409, 'This upload is already finished.', 'bad_state');
}
const objectsOf = async (env: Env, ids: string[]) => (ids.length ? (await env.DB.prepare(`SELECT * FROM share_objects WHERE transfer_id IN (${ids.map(() => '?').join(',')}) ORDER BY position`).bind(...ids).all<Obj>()).results : []);

export async function putPart(request: Request, env: Env, user: User, id: string, fileId: string, n: number): Promise<Response> {
  const t = await mine(env, user, id);
  uploading(t);
  await maySend(env, user);
  const o = await env.DB.prepare(`SELECT * FROM share_objects WHERE id = ?1 AND transfer_id = ?2 AND state = 'uploading'`).bind(fileId, id).first<Obj>();
  if (!o) throw new ApiError(404, 'This is no longer here.', 'not_found');
  const count = Math.ceil(o.size / o.part_size);
  const length = n < count ? o.part_size : o.size - (count - 1) * o.part_size;
  const digest = request.headers.get('x-part-digest') ?? '';
  if (!Number.isInteger(n) || n < 1 || n > count) throw new ApiError(400, 'Unknown part.', 'bad_part');
  if (Number(request.headers.get('content-length') ?? NaN) !== length || !request.body || !/^[0-9a-f]{32}$/.test(digest)) throw new ApiError(400, 'That part has the wrong size.', 'bad_part_size');
  let part: R2UploadedPart;
  try {
    // FixedLengthStream makes a short or long body an error instead of a stored bad part.
    part = await env.QUARANTINE.resumeMultipartUpload(waitingKey(id, o.id), o.upload_id).uploadPart(n, request.body.pipeThrough(new FixedLengthStream(length)));
  } catch { throw new ApiError(502, 'That part did not arrive. Try it again.', 'part_failed'); }
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO share_parts (object_id, part, etag, bytes, digest) SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM share_objects WHERE id = ?1 AND state = 'uploading') ON CONFLICT (object_id, part) DO UPDATE SET etag = ?3, bytes = ?4, digest = ?5`).bind(o.id, n, part.etag, length, digest),
    env.DB.prepare('UPDATE share_transfers SET touched_at = ?2 WHERE id = ?1').bind(id, Date.now()),
  ]);
  return json({ ok: true });
}

/** Every file arrived. From now on its bytes cannot change, the clock runs, and the check is in line. All in one step. */
export async function completeTransfer(env: Env, ctx: ExecutionContext, user: User, id: string): Promise<Response> {
  const t = await mine(env, user, id);
  if (t.state !== 'uploading' && !t.closed_at) return showTransfer(env, user, id); // asked again, because the first answer was lost
  uploading(t);
  await maySend(env, user);
  const files = await objectsOf(env, [id]);
  const stored: Array<{ id: string; etag: string; version: string }> = [];
  for (const o of files) {
    const { results } = await env.DB.prepare('SELECT part, etag, bytes FROM share_parts WHERE object_id = ? ORDER BY part').bind(o.id).all<{ part: number; etag: string; bytes: number }>();
    const key = waitingKey(id, o.id);
    let object = await env.QUARANTINE.head(key);
    if (!object) {
      const count = Math.ceil(o.size / o.part_size);
      if (results.length !== count || !results.every((r, i) => r.part === i + 1) || results.reduce((n, r) => n + r.bytes, 0) !== o.size) throw new ApiError(409, 'Some parts are missing.', 'incomplete', { file: o.id });
      try { object = await env.QUARANTINE.resumeMultipartUpload(key, o.upload_id).complete(results.map((r) => ({ partNumber: r.part, etag: r.etag }))); } catch (e) {
        // The first "complete" may have worked with its reply lost; what is stored decides.
        object = await env.QUARANTINE.head(key);
        if (!object) throw e;
      }
    }
    if (object.size !== o.size) {
      await closeTransfer(env, id, 'unfinished', 'system', { also: [event(env, 'upload_refused', 'system', id, o.id, 'size')] });
      throw new ApiError(422, 'A file did not arrive whole. Send it again.', 'mismatch');
    }
    stored.push({ id: o.id, etag: object.etag, version: object.version });
  }
  const now = Date.now();
  const going = `EXISTS (SELECT 1 FROM share_transfers t WHERE t.id = share_objects.transfer_id AND t.state = 'uploading' AND t.closed_at = 0 AND t.expires_at > ?4)`;
  const results = await env.DB.batch([
    ...stored.map((s) => env.DB.prepare(`UPDATE share_objects SET state = 'pending', etag = ?2, version = ?3 WHERE id = ?1 AND state = 'uploading' AND ${going}`).bind(s.id, s.etag, s.version, now)),
    env.DB.prepare(`UPDATE share_transfers SET state = 'checking', finished_at = ?2, touched_at = ?2, expires_at = ?3 WHERE id = ?1 AND state = 'uploading' AND closed_at = 0 AND expires_at > ?2
      AND NOT EXISTS (SELECT 1 FROM share_objects o WHERE o.transfer_id = ?1 AND o.state != 'pending')`).bind(id, now, now + t.days * DAY_MS),
    tasksFor(env, 'scan', `SELECT o.id AS ref FROM share_objects o JOIN share_transfers t ON t.id = o.transfer_id WHERE t.id = ?4 AND t.state = 'checking' AND t.closed_at = 0 AND o.state = 'pending'`, id),
    env.DB.prepare('DELETE FROM share_parts WHERE object_id IN (SELECT id FROM share_objects WHERE transfer_id = ?1 AND state != \'uploading\')').bind(id),
    eventIf(env, `EXISTS (SELECT 1 FROM share_transfers WHERE id = ?8 AND finished_at = ?9)`, [id, now], 'uploaded', 'sender', id, user.id),
  ]);
  if (results[stored.length].meta.changes) {
    log('share.uploaded', { files: files.length, mb: Math.round(t.bytes / MB) });
    ctx.waitUntil(kick(env, stored.map((s) => taskId('scan', s.id))));
  }
  return showTransfer(env, user, id);
}

/* ---- looking at them ---- */

export type Status = 'uploading' | 'queued' | 'scanning' | 'ready' | 'blocked' | 'unavailable' | 'review' | 'expired' | 'revoked' | 'deleted' | 'ended';
function statusOf(t: Transfer, files: Obj[]): Status {
  if (t.closed_at) return BY_WHY[t.closed_why] ?? 'ended';
  if (t.expires_at <= Date.now()) return t.state === 'uploading' ? 'ended' : 'expired'; // whether or not the sweep has been here
  if (t.held_by) return 'review';
  if (t.state === 'unchecked') return 'unavailable';
  if (t.state === 'checking') return files.some((f) => f.state === 'scanning' || f.state === 'clean') ? 'scanning' : 'queued';
  return t.state === 'ready' ? 'ready' : 'uploading';
}
const BY_WHY: Record<string, Status> = { expired: 'expired', revoked: 'revoked', deleted: 'deleted', received: 'deleted', detected: 'blocked', unsupported: 'blocked', removed: 'blocked', unchecked: 'unavailable' };

async function views(env: Env, all: Transfer[]) {
  if (!all.length) return [];
  const ids = all.map((t) => t.id);
  const marks = ids.map(() => '?').join(',');
  const [files, { results: people }, { results: cases }] = await Promise.all([
    objectsOf(env, ids),
    env.DB.prepare(`SELECT r.id, r.transfer_id, r.email, r.state, r.invited_at, r.opened_at, (SELECT COUNT(*) FROM share_downloads d WHERE d.recipient_id = r.id) AS started, (SELECT COUNT(DISTINCT d.object_id) FROM share_downloads d WHERE d.recipient_id = r.id AND d.done_at != 0) AS done FROM share_recipients r WHERE r.transfer_id IN (${marks}) ORDER BY r.email`).bind(...ids).all<Person>(),
    env.DB.prepare(`SELECT number, transfer_id, state FROM abuse_cases WHERE (source = 'scanner' OR state IN ('held', 'removed', 'appealed')) AND transfer_id IN (${marks})`).bind(...ids).all<{ number: string; transfer_id: string; state: string }>(),
  ]);
  return all.map((t) => {
    const own = files.filter((f) => f.transfer_id === t.id);
    const status = statusOf(t, own);
    const about = ['blocked', 'review'].includes(status) ? cases.find((c) => c.transfer_id === t.id) : undefined;
    return {
      id: t.id, status, why: t.closed_why || undefined, bytes: t.bytes, count: t.files, days: t.days, limit: t.download_limit, notify: Boolean(t.notify), early: Boolean(t.early),
      created: t.created_at, finished: t.finished_at || undefined, expires: t.expires_at, ended: t.closed_at || undefined,
      // "Being deleted" and "deleted" are different things, and the second is only said once storage was found empty.
      removal: t.purged_at ? { state: 'done', at: t.purged_at } : t.closed_at ? { state: 'pending', at: t.purge_at } : undefined,
      files: own.map((f) => ({ id: f.id, name: f.name, size: f.size, state: f.state, reason: f.reason || undefined, checked: f.checked_at || undefined })),
      people: people.filter((p) => p.transfer_id === t.id).map((p) => ({ id: p.id, email: p.email, state: p.state, invited: p.invited_at || undefined, opened: p.opened_at || undefined, started: p.started, done: p.done })),
      ...(about ? { case: about.number, appealed: about.state === 'appealed' } : {}),
      canRetry: status === 'unavailable' && !t.closed_at,
    };
  });
}

export async function listTransfers(env: Env, user: User): Promise<Response> {
  const [{ results }, { results: old }] = await Promise.all([
    env.DB.prepare('SELECT * FROM share_transfers WHERE user_id = ?1 AND (purged_at = 0 OR purged_at > ?2) ORDER BY created_at DESC LIMIT 60').bind(user.id, Date.now() - SHOWN_MS).all<Transfer>(),
    env.DB.prepare(`SELECT id, name, size, expires_at FROM transfers WHERE user_id = ?1 AND expires_at > ?2 LIMIT 100`).bind(user.id, Date.now()).all<{ id: string; name: string; size: number; expires_at: number }>(),
  ]);
  const used = results.reduce((n, t) => n + (t.purged_at ? 0 : t.bytes), 0);
  return json({
    now: Date.now(), used, limit: await tierOf(env, user) === 'premium' ? TIERS.premium.shareBytes : 0, transfers: await views(env, results),
    // Links from before recipients were asked for. They open nothing any more, and can only be deleted.
    ...(old.length ? { old: old.map((o) => ({ id: o.id, name: o.name, size: o.size, expires: o.expires_at })) } : {}),
  });
}

export async function showTransfer(env: Env, user: User, id: string): Promise<Response> {
  const t = await mine(env, user, id);
  const [view] = await views(env, [t]);
  if (t.state !== 'uploading' || t.closed_at) return json(view);
  // What arrived so far, so an upload can be taken up again.
  const { results } = await env.DB.prepare('SELECT p.object_id, p.part, p.digest FROM share_parts p JOIN share_objects o ON o.id = p.object_id WHERE o.transfer_id = ? ORDER BY p.part').bind(id).all<{ object_id: string; part: number; digest: string }>();
  const { results: sizes } = await env.DB.prepare('SELECT id, part_size FROM share_objects WHERE transfer_id = ? ORDER BY position').bind(id).all<{ id: string; part_size: number }>();
  return json({ ...view, uploads: sizes.map((s) => ({ id: s.id, partSize: s.part_size, parts: results.filter((r) => r.object_id === s.id).map((r) => [r.part, r.digest]) })) });
}

const TOLD = ['uploaded', 'released', 'scan_detected', 'scan_declined', 'scan_failed', 'invited', 'invite_failed', 'code_sent', 'code_locked', 'verified', 'download_started', 'download_done', 'download_stopped', 'download_denied', 'person_removed', 'person_added', 'held', 'hold_ended', 'closed', 'purged'];
/** What happened to one transfer. Wrong codes and who looked at a report are not for the sender. */
export async function activity(env: Env, user: User, id: string): Promise<Response> {
  await mine(env, user, id);
  const { results } = await env.DB.prepare(
    `SELECT e.at, e.kind, e.code, r.email, o.name FROM security_events e LEFT JOIN share_recipients r ON r.id = e.actor AND r.transfer_id = ?1 LEFT JOIN share_objects o ON o.transfer_id = ?1 AND o.id = CASE WHEN e.kind LIKE 'download%' THEN e.code ELSE e.actor END
     WHERE e.subject = ?1 AND e.kind IN (${TOLD.map((k) => `'${k}'`).join(',')}) ORDER BY e.at DESC LIMIT 200`,
  ).bind(id).all<{ at: number; kind: string; code: string; email: string | null; name: string | null }>();
  return json({ rows: results.map((e) => ({ at: e.at, kind: e.kind, who: e.email || undefined, file: e.name || undefined, ...(e.kind === 'closed' ? { why: e.code } : {}) })) });
}

/* ---- ending and changing them ---- */

/** Nothing opens any more, at once. The files are deleted within a day, or as soon as the sender asks. */
export async function revoke(env: Env, user: User, id: string): Promise<Response> {
  const t = await mine(env, user, id);
  await closeTransfer(env, id, 'revoked', 'sender', { actor: user.id, purgeAt: Math.min(Math.max(t.expires_at, Date.now()), Date.now() + REVOKED_MS) });
  return showTransfer(env, user, id);
}

/** Delete now. Access ends first; the answer says "being deleted", and the list says "deleted" once it is so. */
export async function deleteNow(request: Request, env: Env, ctx: ExecutionContext, user: User, id: string): Promise<Response> {
  const t = await mine(env, user, id);
  // An upload that was never finished is only being cancelled. Anything else needs a recent sign-in.
  if (t.state !== 'uploading') await requireFresh(request, env);
  const now = Date.now();
  const closed = await closeTransfer(env, id, t.state === 'uploading' ? 'unfinished' : 'deleted', 'sender', { actor: user.id });
  if (!closed && !t.purged_at) {
    await env.DB.batch([env.DB.prepare('UPDATE share_transfers SET purge_at = MIN(purge_at, ?2) WHERE id = ?1 AND purged_at = 0').bind(id, now), task(env, 'purge', id, now)]);
    ctx.waitUntil(kick(env, [taskId('purge', id)]));
  }
  return showTransfer(env, user, id);
}

/** Try the check again, after it could not be finished. */
export async function checkAgain(env: Env, ctx: ExecutionContext, user: User, id: string): Promise<Response> {
  const t = await mine(env, user, id);
  if (t.closed_at || t.state !== 'unchecked' || t.expires_at <= Date.now()) throw new ApiError(409, 'There is nothing to check again.', 'bad_state');
  await maySend(env, user);
  await countUse(env, user.id, 'share-recheck', 10, 'You have tried this many times today. Try again tomorrow.');
  await env.DB.batch([
    env.DB.prepare(`UPDATE share_transfers SET state = 'checking' WHERE id = ?1 AND state = 'unchecked' AND closed_at = 0 AND held_by = ''`).bind(id),
    env.DB.prepare(`UPDATE share_objects SET state = 'pending', reason = '', scan_id = '' WHERE transfer_id = ?1 AND state IN ('failed', 'timeout') AND EXISTS (SELECT 1 FROM share_transfers WHERE id = ?1 AND state = 'checking' AND closed_at = 0)`).bind(id),
    tasksFor(env, 'scan', `SELECT o.id AS ref FROM share_objects o JOIN share_transfers t ON t.id = o.transfer_id WHERE t.id = ?4 AND t.state = 'checking' AND t.closed_at = 0 AND o.state = 'pending'`, id),
  ]);
  const { results } = await env.DB.prepare(`SELECT id FROM share_objects WHERE transfer_id = ? AND state = 'pending'`).bind(id).all<{ id: string }>();
  ctx.waitUntil(kick(env, results.map((o) => taskId('scan', o.id))));
  if (!results.length) await release(env, id);
  return showTransfer(env, user, id);
}

/** One person loses access: their link, their code and their downloads, also one that is running. Nobody else does. */
export async function removePerson(env: Env, user: User, id: string, personId: string): Promise<Response> {
  await mine(env, user, id);
  const [gone] = await env.DB.batch([
    env.DB.prepare(`UPDATE share_recipients SET state = 'removed', turn = turn + 1 WHERE id = ?1 AND transfer_id = ?2 AND state != 'removed'`).bind(personId, id),
    env.DB.prepare(`UPDATE share_sessions SET state = 'ended' WHERE recipient_id = ?1 AND transfer_id = ?2`).bind(personId, id),
    env.DB.prepare(`UPDATE share_codes SET state = 'void', mac = '' WHERE subject = ?1 AND state IN ('asked', 'sent') AND EXISTS (SELECT 1 FROM share_recipients WHERE id = ?1 AND transfer_id = ?2)`).bind(personId, id),
  ]);
  if (gone.meta.changes) { await writeNote(env, id, personId); await event(env, 'person_removed', 'sender', id, personId).run(); }
  return showTransfer(env, user, id);
}

const usable = (t: Transfer) => { if (t.closed_at || t.expires_at <= Date.now()) throw new ApiError(410, 'This has ended, so nobody can be invited any more.', 'ended'); };
export async function addPerson(request: Request, env: Env, ctx: ExecutionContext, user: User, id: string): Promise<Response> {
  const t = await mine(env, user, id);
  usable(t);
  await maySend(env, user);
  const [email] = readPeople([(await readJson(request)).email], 1);
  await countUse(env, user.id, 'share-invite', 100, 'You have invited many people today. Try again tomorrow.');
  const person = crypto.randomUUID();
  const hash = await addressHash(env, email);
  const [made] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO share_recipients (id, transfer_id, email, address_hash, state) SELECT ?1, ?2, ?3, ?4, 'waiting' WHERE (SELECT COUNT(*) FROM share_recipients WHERE transfer_id = ?2 AND state != 'removed') < ?5 AND (SELECT COUNT(*) FROM share_recipients WHERE transfer_id = ?2) < 50
      AND NOT EXISTS (SELECT 1 FROM share_recipients WHERE transfer_id = ?2 AND address_hash = ?4) AND EXISTS (SELECT 1 FROM share_transfers WHERE id = ?2 AND closed_at = 0)`).bind(person, id, email, hash, limitsOf(env).people),
    tasksFor(env, 'invite', `SELECT r.id AS ref FROM share_recipients r JOIN share_transfers t ON t.id = r.transfer_id WHERE r.id = ?4 AND t.state = 'ready' AND t.closed_at = 0`, person),
    eventIf(env, 'EXISTS (SELECT 1 FROM share_recipients WHERE id = ?8)', [person], 'person_added', 'sender', id, person),
  ]);
  if (!made.meta.changes) {
    // Somebody who was removed gets a new place and a new link, and nothing of the old one works again.
    const before = await env.DB.prepare('SELECT id, state FROM share_recipients WHERE transfer_id = ?1 AND address_hash = ?2').bind(id, hash).first<{ id: string; state: string }>();
    if (before && before.state !== 'removed') throw new ApiError(409, 'This person is already invited.', 'known');
    if (!before) throw new ApiError(400, `You can share with up to ${limitsOf(env).people} people at a time.`, 'too_many_people');
    await env.DB.batch([
      env.DB.prepare(`UPDATE share_recipients SET address_hash = 'was:' || id WHERE id = ?1 AND state = 'removed'`).bind(before.id),
      env.DB.prepare(`INSERT INTO share_recipients (id, transfer_id, email, address_hash, state) VALUES (?1, ?2, ?3, ?4, 'waiting')`).bind(person, id, email, hash),
      tasksFor(env, 'invite', `SELECT r.id AS ref FROM share_recipients r JOIN share_transfers t ON t.id = r.transfer_id WHERE r.id = ?4 AND t.state = 'ready' AND t.closed_at = 0`, person),
      event(env, 'person_added', 'sender', id, person),
    ]);
  }
  ctx.waitUntil(kick(env, [taskId('invite', person)]));
  return showTransfer(env, user, id);
}

/** A new link for somebody who lost theirs. The one from before stops working, and whoever had it open is out. */
export async function inviteAgain(env: Env, ctx: ExecutionContext, user: User, id: string, personId: string): Promise<Response> {
  const t = await mine(env, user, id);
  usable(t);
  await maySend(env, user);
  if (t.state !== 'ready' || t.held_by) throw new ApiError(409, 'The files are still being checked. Everybody is invited once that is done.', 'not_ready');
  const r = await env.DB.prepare(`SELECT address_hash, invited_at FROM share_recipients WHERE id = ?1 AND transfer_id = ?2 AND state != 'removed'`).bind(personId, id).first<{ address_hash: string; invited_at: number }>();
  if (!r) throw new ApiError(404, 'This is no longer here.', 'not_found');
  if (r.invited_at > Date.now() - CODE_WAIT_MS) throw new ApiError(429, 'The invitation was just sent. Wait a minute before you send it again.', 'wait');
  await countUse(env, `share:${personId}`, 'share-invite', 5, 'This person was invited many times today. Try again tomorrow.');
  if (await refuses(env, r.address_hash, user.id)) throw new ApiError(409, 'The invitation could not be delivered to this address.', 'undelivered');
  await task(env, 'invite', personId).run();
  ctx.waitUntil(kick(env, [taskId('invite', personId)]));
  return showTransfer(env, user, id);
}
