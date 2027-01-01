/**
 * The admin panel's data and actions. Everything here sits behind requireAdmin and is wired through
 * the main routes table, so it also inherits the signed-in and same-site checks. Destructive and
 * secret-setting actions additionally require a fresh session. Every change is written to admin_log.
 */
import { isAdmin, providers, requireFresh, type User } from './auth.ts';
import { removeUserData } from './account.ts';
import { endPlan, paymentsReady } from './billing.ts';
import { ApiError, int, json, readJson, str } from './http.ts';
import { PLAN, TIERS, personOf, sharingOffered, tierNamed } from './plan.ts';
import { isSettingKey, maintenanceOn, putSetting, serviceOn, settingKind, settingsView } from './settings.ts';
import { listReports, settleReport } from './transfers.ts';
import { cfSecretsStatus, cfSetSecret, isCfSecretKey } from './cloudflare.ts';

export const requireAdmin = (user: User) => {
  if (!user.admin) throw new ApiError(403, 'Only an administrator can use this.', 'admin_only');
};

const DAY = 24 * 60 * 60 * 1000;
const today = () => new Date().toISOString().slice(0, 10);
const n = (row: { n: number } | null) => row?.n ?? 0;

async function record(env: Env, actor: User, action: string, target: string | null, detail: string | null): Promise<void> {
  await env.DB.prepare('INSERT INTO admin_log (id, actor, action, target, detail, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
    .bind(crypto.randomUUID(), actor.email, action, target, detail, Date.now()).run();
}

// ---- Reads ----------------------------------------------------------------

async function overview(env: Env): Promise<Response> {
  const now = Date.now();
  const [users, paying, comp, freeUsed, running, conv, revenue] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS n FROM "user"').first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM subscriptions WHERE paid_until > ?1 AND customer_id IS NOT NULL AND status != 'comp'`).bind(now).first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM subscriptions WHERE paid_until > ?1 AND status = 'comp'`).bind(now).first<{ n: number }>(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM free_tries WHERE use_id IS NOT NULL').first<{ n: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued','running')`).first<{ n: number }>(),
    env.DB.prepare(`SELECT COALESCE(SUM(u.count),0) AS n FROM usage_daily u JOIN "user" US ON US.id = u.user_id WHERE u.day = ?1 AND u.kind IN ('convert','media','transcribe','share')`).bind(today()).first<{ n: number }>(),
    env.DB.prepare(`SELECT COALESCE(SUM(CASE tier WHEN 'premium' THEN ${TIERS.premium.cents} WHEN 'max' THEN ${TIERS.max.cents} ELSE ${TIERS.monthly.cents} END), 0) AS n FROM subscriptions WHERE paid_until > ?1 AND customer_id IS NOT NULL AND status != 'comp'`).bind(now).first<{ n: number }>(),
  ]);
  const { results: recent } = await env.DB.prepare('SELECT email, createdAt FROM "user" ORDER BY createdAt DESC LIMIT 8').all<{ email: string; createdAt: string }>();
  const since = new Date(now - 13 * DAY).toISOString();
  const { results: series } = await env.DB.prepare(`SELECT substr(createdAt,1,10) AS day, COUNT(*) AS n FROM "user" WHERE createdAt >= ?1 GROUP BY day ORDER BY day`).bind(since).all<{ day: string; n: number }>();
  return json({
    users: n(users), paying: n(paying), comp: n(comp), freeUsed: n(freeUsed), running: n(running), conversionsToday: n(conv),
    priceCents: PLAN.cents, mrrCents: n(revenue),
    recent: recent.map((r) => ({ email: r.email, at: r.createdAt })),
    signups: series,
  });
}

type UserRow = { id: string; email: string; name: string; createdAt: string; suspended: number; paid_until: number | null; sub: string | null; customer_id: string | null; cancel_at_end: number | null };

async function users(env: Env, request: Request): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const search = str(q.get('q')).trim().toLowerCase();
  const status = str(q.get('status'));
  const page = Math.max(0, int(q.get('page') ?? '0', 0));
  const SIZE = 25;
  const now = Date.now();
  const binds: Array<string | number> = [];
  let sql = `SELECT u.id, u.email, u.name, u.createdAt, u.suspended, s.paid_until, s.status AS sub, s.customer_id, s.cancel_at_end
             FROM "user" u LEFT JOIN subscriptions s ON s.user_id = u.id WHERE 1 = 1`;
  // Not LIKE: D1 refuses patterns over 50 bytes, which a long address is, and % and _ would match anything.
  if (search) { sql += ` AND (INSTR(LOWER(u.email), ?${binds.push(search)}) > 0 OR INSTR(LOWER(u.name), ?${binds.length}) > 0)`; }
  if (status === 'paid') { sql += ` AND COALESCE(s.paid_until, 0) > ?${binds.push(now)}`; }
  else if (status === 'free') { sql += ` AND COALESCE(s.paid_until, 0) <= ?${binds.push(now)} AND u.suspended = 0`; }
  else if (status === 'suspended') sql += ' AND u.suspended = 1';
  sql += ` ORDER BY u.createdAt DESC LIMIT ?${binds.push(SIZE + 1)} OFFSET ?${binds.push(page * SIZE)}`;
  const { results } = await env.DB.prepare(sql).bind(...binds).all<UserRow>();
  const more = results.length > SIZE;
  // Free tries are keyed by a hash of the address, so they cannot be joined in SQL: look them up in one batch.
  const people = await Promise.all(results.slice(0, SIZE).map(async (r) => ({ r, person: await personOf(env, r.email) })));
  const used = new Set<string>();
  if (people.length) {
    const ph = people.map((_, i) => `?${i + 1}`).join(',');
    const { results: fts } = await env.DB.prepare(`SELECT person FROM free_tries WHERE use_id IS NOT NULL AND person IN (${ph})`).bind(...people.map((p) => p.person)).all<{ person: string }>();
    for (const f of fts) used.add(f.person);
  }
  const rows = people.map(({ r, person }) => {
    const paid = (r.paid_until ?? 0) > now;
    const plan = r.suspended ? 'suspended' : paid ? (r.sub === 'comp' ? 'comp' : 'paid') : used.has(person) ? 'free-used' : 'free';
    return { id: r.id, email: r.email, name: r.name, joined: r.createdAt, suspended: Boolean(r.suspended), admin: isAdmin(env, r.email), plan, paidUntil: r.paid_until ?? 0, cancelAtEnd: Boolean(r.cancel_at_end) };
  });
  return json({ rows, page, more });
}

async function usage(env: Env): Promise<Response> {
  const day = today();
  // Only the real work kinds; usage_daily also holds per-link and per-network rows keyed by things
  // that are not a user id, and a `link:<hash>` kind stored under a free user's own id.
  const KINDS = `('convert','media','transcribe','share')`;
  const [{ results: kinds }, { results: top }, { results: running }] = await Promise.all([
    env.DB.prepare(`SELECT u.kind, SUM(u.count) AS n FROM usage_daily u JOIN "user" US ON US.id = u.user_id WHERE u.day = ?1 AND u.kind IN ${KINDS} GROUP BY u.kind ORDER BY n DESC`).bind(day).all<{ kind: string; n: number }>(),
    env.DB.prepare(`SELECT US.email, SUM(u.count) AS n FROM usage_daily u JOIN "user" US ON US.id = u.user_id WHERE u.day = ?1 AND u.kind IN ${KINDS} GROUP BY US.email ORDER BY n DESC LIMIT 10`).bind(day).all<{ email: string; n: number }>(),
    env.DB.prepare(`SELECT j.id, US.email, j.status, j.progress, j.created_at FROM jobs j JOIN "user" US ON US.id = j.user_id WHERE j.status IN ('queued','running') ORDER BY j.created_at DESC LIMIT 20`).all<{ id: string; email: string; status: string; progress: string; created_at: number }>(),
  ]);
  return json({ day, kinds, topUsers: top, running });
}

async function payments(env: Env): Promise<Response> {
  const now = Date.now();
  const { results: subs } = await env.DB.prepare(`SELECT US.email, s.status, s.paid_until, s.customer_id, s.cancel_at_end, s.updated_at, s.tier
     FROM subscriptions s JOIN "user" US ON US.id = s.user_id WHERE s.paid_until > 0 OR s.status != 'none' ORDER BY s.paid_until DESC LIMIT 100`)
    .all<{ email: string; status: string; paid_until: number; customer_id: string | null; cancel_at_end: number; updated_at: number; tier: string }>();
  const active = subs.filter((s) => s.paid_until > now);
  const paying = active.filter((s) => s.customer_id && s.status !== 'comp');
  return json({
    counts: { active: active.length, paying: paying.length, comp: active.length - paying.length, mrrCents: paying.reduce((sum, p) => sum + TIERS[tierNamed(p.tier)].cents, 0) },
    stripeLive: paymentsReady(env),
    rows: subs.map((s) => ({ email: s.email, status: s.status, paidUntil: s.paid_until, comp: s.status === 'comp', viaStripe: Boolean(s.customer_id), cancelAtEnd: Boolean(s.cancel_at_end), updated: s.updated_at })),
  });
}

async function services(env: Env): Promise<Response> {
  return json({
    maintenance: maintenanceOn(env),
    services: { convert: serviceOn(env, 'CONVERT'), video: serviceOn(env, 'VIDEO'), messages: serviceOn(env, 'MESSAGES'), ...(sharingOffered(env) ? { sharing: serviceOn(env, 'SHARING') } : {}) },
    // Health of the media container is fetched separately by the panel via /api/health/container.
  });
}

async function secrets(env: Env): Promise<Response> {
  // A bad Cloudflare token must not blank the whole page: fall back to env-based status and flag it.
  let status: Awaited<ReturnType<typeof cfSecretsStatus>> & { error?: boolean };
  try { status = await cfSecretsStatus(env); }
  catch { status = { connected: false, error: true, secrets: (await cfSecretsStatus({ ...env, CF_API_TOKEN: '' } as Env)).secrets }; }
  // Which sign-in/payment features were enabled at deploy time: a panel-set secret is cleared on the
  // next deploy unless its feature is on, so the panel can warn.
  return json({ ...status, providers: providers(env), paymentsReady: paymentsReady(env), features: str(env.FEATURES) });
}

async function settings(env: Env): Promise<Response> {
  return json({ settings: await settingsView(env) });
}

async function logs(env: Env): Promise<Response> {
  const { results } = await env.DB.prepare('SELECT actor, action, target, detail, at FROM admin_log ORDER BY at DESC LIMIT 50').all();
  return json({ rows: results });
}

// ---- Actions --------------------------------------------------------------

async function putSettingAction(env: Env, actor: User, request: Request): Promise<Response> {
  const body = await readJson(request);
  const key = str(body.key);
  if (!isSettingKey(key)) throw new ApiError(400, 'That setting cannot be changed here.', 'bad_key');
  const value = str(body.value).trim();
  // An empty value clears the override. Otherwise the value must match the setting's kind, or it
  // would be stored and silently ignored.
  if (value) {
    const kind = settingKind(key);
    if (kind === 'flag' && value !== 'on' && value !== 'off') throw new ApiError(400, 'Use "on" or "off".', 'bad_value');
    if (kind === 'number' && !/^\d{1,9}$/.test(value)) throw new ApiError(400, 'Use a whole number.', 'bad_value');
  }
  await putSetting(env, key, value);
  await record(env, actor, 'setting', key, value || '(default)');
  return json({ ok: true });
}

async function setSecretAction(env: Env, actor: User, request: Request): Promise<Response> {
  await requireFresh(request, env);
  const body = await readJson(request);
  const key = str(body.key);
  if (!isCfSecretKey(key)) throw new ApiError(400, 'That secret cannot be set here.', 'bad_key');
  await cfSetSecret(env, key, str(body.value));
  // The value is never logged.
  await record(env, actor, 'secret', key, 'set');
  return json({ ok: true });
}

async function grantPlan(env: Env, actor: User, request: Request): Promise<Response> {
  const body = await readJson(request);
  const id = str(body.userId);
  const days = Math.min(3650, Math.max(1, int(str(body.days) || '30', 30)));
  const target = await env.DB.prepare('SELECT email FROM "user" WHERE id = ?').bind(id).first<{ email: string }>();
  if (!target) throw new ApiError(404, 'No such person.', 'not_found');
  // A customer id is saved the moment checkout starts, so having one is not enough to block a comp —
  // only a live Stripe subscription is. The upsert keeps any existing customer id.
  const existing = await env.DB.prepare('SELECT customer_id, paid_until, status FROM subscriptions WHERE user_id = ?').bind(id).first<{ customer_id: string | null; paid_until: number; status: string }>();
  if (existing?.customer_id && existing.paid_until > Date.now() && existing.status !== 'comp') throw new ApiError(409, 'This person has an active Stripe subscription; manage it in Stripe.', 'has_stripe');
  const until = Date.now() + days * DAY;
  await env.DB.prepare(`INSERT INTO subscriptions (user_id, status, paid_until, updated_at) VALUES (?1, 'comp', ?2, ?3)
     ON CONFLICT (user_id) DO UPDATE SET status = 'comp', tier = 'monthly', paid_until = ?2, updated_at = ?3`).bind(id, until, Date.now()).run();
  await record(env, actor, 'grant_plan', id, `${days}d`);
  return json({ ok: true });
}

async function revokePlan(env: Env, actor: User, request: Request): Promise<Response> {
  const id = str((await readJson(request)).userId);
  const row = await env.DB.prepare('SELECT customer_id FROM subscriptions WHERE user_id = ?').bind(id).first<{ customer_id: string | null }>();
  if (!row) throw new ApiError(404, 'There is no plan to end.', 'no_plan');
  if (row.customer_id) {
    await endPlan(env, id); // cancels the subscription in Stripe
    await env.DB.prepare(`UPDATE subscriptions SET status = 'canceled', paid_until = 0, cancel_at_end = 0, updated_at = ?2 WHERE user_id = ?1`).bind(id, Date.now()).run();
  } else {
    await env.DB.prepare(`UPDATE subscriptions SET status = 'none', paid_until = 0, updated_at = ?2 WHERE user_id = ?1`).bind(id, Date.now()).run();
  }
  await record(env, actor, 'revoke_plan', id, row.customer_id ? 'stripe' : 'comp');
  return json({ ok: true });
}

/** The id is the link itself, so the log only says whose file it was. */
async function settle(env: Env, actor: User, request: Request): Promise<Response> {
  const body = await readJson(request);
  const id = str(body.id);
  const owner = await env.DB.prepare('SELECT user_id FROM transfers WHERE id = ?').bind(id).first<{ user_id: string }>();
  await settleReport(env, id, str(body.action));
  await record(env, actor, body.action === 'stop' ? 'stop_link' : 'ignore_reports', owner?.user_id ?? null, null);
  return json({ ok: true });
}

async function setSuspended(env: Env, actor: User, request: Request): Promise<Response> {
  const body = await readJson(request);
  const id = str(body.userId);
  const on = Boolean(body.suspended);
  const target = await env.DB.prepare('SELECT email FROM "user" WHERE id = ?').bind(id).first<{ email: string }>();
  if (!target) throw new ApiError(404, 'No such person.', 'not_found');
  if (id === actor.id) throw new ApiError(400, 'You cannot suspend your own account.', 'self');
  if (isAdmin(env, target.email)) throw new ApiError(400, 'Administrators cannot be suspended here. Remove the address from ADMIN_EMAILS first.', 'is_admin');
  await env.DB.prepare('UPDATE "user" SET suspended = ?2 WHERE id = ?1').bind(id, on ? 1 : 0).run();
  if (on) await env.DB.prepare('DELETE FROM session WHERE userId = ?').bind(id).run(); // sign them out everywhere at once
  await record(env, actor, on ? 'suspend' : 'unsuspend', id, null);
  return json({ ok: true });
}

async function deleteUser(env: Env, actor: User, request: Request): Promise<Response> {
  await requireFresh(request, env);
  const id = str((await readJson(request)).userId);
  const target = await env.DB.prepare('SELECT email FROM "user" WHERE id = ?').bind(id).first<{ email: string }>();
  if (!target) throw new ApiError(404, 'No such person.', 'not_found');
  if (id === actor.id) throw new ApiError(400, 'Delete your own account from your account page.', 'self');
  if (isAdmin(env, target.email)) throw new ApiError(400, 'Remove the address from ADMIN_EMAILS before deleting this account.', 'is_admin');
  await removeUserData(env, id); // ends the Stripe plan (keeps the account if it cannot) and clears jobs, uploads and usage
  await env.DB.prepare('DELETE FROM "user" WHERE id = ?').bind(id).run(); // cascades sessions, accounts and the subscription row
  await record(env, actor, 'delete_user', id, null);
  return json({ ok: true });
}

// ---- Routing --------------------------------------------------------------

type Ctx = { request: Request; env: Env; user: User };
type Route = [string, RegExp, (c: Ctx) => Promise<Response>];

/** Admin routes, spread into the main table so they inherit requireUser and same-site checks. */
export const adminRoutes: Route[] = [
  ['GET', /^\/api\/admin\/overview$/, ({ env }) => overview(env)],
  ['GET', /^\/api\/admin\/users$/, ({ env, request }) => users(env, request)],
  ['GET', /^\/api\/admin\/usage$/, ({ env }) => usage(env)],
  ['GET', /^\/api\/admin\/payments$/, ({ env }) => payments(env)],
  ['GET', /^\/api\/admin\/services$/, ({ env }) => services(env)],
  ['GET', /^\/api\/admin\/secrets$/, ({ env }) => secrets(env)],
  ['GET', /^\/api\/admin\/settings$/, ({ env }) => settings(env)],
  ['GET', /^\/api\/admin\/reports$/, ({ env, request }) => listReports(request, env)],
  ['POST', /^\/api\/admin\/reports$/, ({ env, user, request }) => settle(env, user, request)],
  ['GET', /^\/api\/admin\/logs$/, ({ env }) => logs(env)],
  ['POST', /^\/api\/admin\/settings$/, ({ env, user, request }) => putSettingAction(env, user, request)],
  ['POST', /^\/api\/admin\/secrets$/, ({ env, user, request }) => setSecretAction(env, user, request)],
  ['POST', /^\/api\/admin\/plan\/grant$/, ({ env, user, request }) => grantPlan(env, user, request)],
  ['POST', /^\/api\/admin\/plan\/revoke$/, ({ env, user, request }) => revokePlan(env, user, request)],
  ['POST', /^\/api\/admin\/suspend$/, ({ env, user, request }) => setSuspended(env, user, request)],
  ['POST', /^\/api\/admin\/delete$/, ({ env, user, request }) => deleteUser(env, user, request)],
];
