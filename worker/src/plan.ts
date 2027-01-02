/**
 * Who may use the tools that run on the server: people on the monthly plan, and everyone once for
 * free with a small file. The free try is claimed with a single conditional write, so clicking
 * twice, or in two windows, cannot use it twice. It is given back if the work failed.
 */
import type { User } from './auth.ts';
import { ApiError, countUse, int, network, secretOf, sha256, str } from './http.ts';

const MB = 1024 * 1024;
const GB = 1024 * MB;
export type Tier = 'free' | 'monthly' | 'max' | 'premium';
/** From the smallest plan to the largest. */
export const RANK: Record<Tier, number> = { free: 0, monthly: 1, max: 2, premium: 3 };
/**
 * What each plan costs and holds. `fileBytes` is the largest single file that can be kept. `shareBytes` is for
 * files shared with people by email, all of them together at the same time. Only Premium has it.
 */
export const TIERS: Record<Tier, { cents: number; storageBytes: number; keepHours: number; fileBytes: number; shareBytes: number }> = {
  free: { cents: 0, storageBytes: 50 * MB, keepHours: 24, fileBytes: 25 * MB, shareBytes: 0 },
  monthly: { cents: 600, storageBytes: 3 * GB, keepHours: 7 * 24, fileBytes: GB, shareBytes: 0 },
  max: { cents: 1500, storageBytes: 15 * GB, keepHours: 30 * 24, fileBytes: GB, shareBytes: 0 },
  premium: { cents: 2500, storageBytes: 15 * GB, keepHours: 30 * 24, fileBytes: GB, shareBytes: 100 * GB },
};
export const tierNamed = (name: unknown): Tier => (name === 'premium' || name === 'max' ? name : 'monthly');
/**
 * File sharing, and the Premium plan that is sold for it. Off unless SECURE_SHARING is exactly "on" when the site is
 * published, so a missing setting can never sell a plan for something that is not there. Not in the admin panel.
 * (The first version, where a link was enough, had another switch. It is gone, so nothing can turn that on again.)
 */
export const sharingOffered = (env: Env) => str(env.SECURE_SHARING) === 'on';
/** The plans this copy of the site has. */
export const tiersOffered = (env: Env): Tier[] => (sharingOffered(env) ? ['free', 'monthly', 'max', 'premium'] : ['free', 'monthly', 'max']);
export const PLAN = { cents: TIERS.monthly.cents, currency: 'usd' } as const;
const PRICE = `$${PLAN.cents / 100}`;
/** Failed work gives the try back, but not for ever: a file made to fail must not be a way to keep going. */
const MAX_RETURNS = 3;
/** Free tries started from one connection in a day. Offices and phone networks share one. */
const FREE_PER_NETWORK = 10;

export const freeLimits = (env: Env) => ({ bytes: int(env.FREE_MAX_MB, 25) * MB, seconds: int(env.FREE_MAX_SECONDS, 300) });

/** ann+shop@gmail.com, a.nn@gmail.com and ann@gmail.com are one mailbox, so they are one person. */
export function mailbox(email: string): string {
  const [name, domain] = email.trim().toLowerCase().split('@');
  const plain = name.split('+')[0];
  return ['gmail.com', 'googlemail.com'].includes(domain) ? `${plain.replaceAll('.', '')}@gmail.com` : `${plain}@${domain}`;
}
/** The keyed hash under which this person's free try is stored. Exported so the admin view can look it up. */
export const personOf = (env: Env, email: string) => sha256(`${secretOf(env)}|free try|${mailbox(email)}`);

export type Standing = { paid: boolean; freeLeft: boolean };
export async function standing(env: Env, user: User): Promise<Standing> {
  const row = await env.DB.prepare('SELECT (SELECT paid_until FROM subscriptions WHERE user_id = ?1) AS until, (SELECT use_id FROM free_tries WHERE person = ?2) AS used')
    .bind(user.id, await personOf(env, user.email)).first<{ until: number | null; used: string | null }>();
  return { paid: user.admin || (row?.until ?? 0) > Date.now(), freeLeft: !row?.used };
}

/** The plan somebody has right now. Administrators get everything. */
export async function tierOf(env: Env, user: User): Promise<Tier> {
  if (user.admin) return sharingOffered(env) ? 'premium' : 'max';
  const row = await env.DB.prepare('SELECT tier FROM subscriptions WHERE user_id = ? AND paid_until > ?').bind(user.id, Date.now()).first<{ tier: string }>();
  return row ? tierNamed(row.tier) : 'free';
}

const planNeeded = (message: string, code = 'plan_needed') => new ApiError(402, message, code);
const USED = `You have used your free try. The monthly plan is ${PRICE}.`;

/** Refuse early, before a file is uploaded, what `spend` would refuse later. */
export async function allow(env: Env, user: User, bytes = 0): Promise<Standing> {
  const now = await standing(env, user);
  if (now.paid) return now;
  if (!now.freeLeft) throw planNeeded(USED);
  if (bytes > freeLimits(env).bytes) throw planNeeded(`The free try is for files up to ${int(env.FREE_MAX_MB, 25)} MB. Larger files need the monthly plan (${PRICE}).`, 'plan_size');
  return now;
}

/** Start a piece of work named `useId`. True means it is this person's free try. */
export async function spend(request: Request, env: Env, user: User, useId: string, bytes = 0): Promise<boolean> {
  if ((await allow(env, user, bytes)).paid) return false;
  const mine = await env.DB.prepare(
    `INSERT INTO free_tries (person, use_id, used_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (person) DO UPDATE SET use_id = ?2, used_at = ?3 WHERE use_id IS NULL RETURNING person`,
  ).bind(await personOf(env, user.email), useId, Date.now()).first();
  if (!mine) throw planNeeded(USED);
  try {
    const from = await sha256(network(request.headers.get('cf-connecting-ip') ?? ''));
    await countUse(env, `ip:${from.slice(0, 32)}`, 'free', FREE_PER_NETWORK, 'Too many free tries from this connection today. Try again tomorrow, or start the monthly plan.');
    await countUse(env, 'everyone', 'free', int(env.FREE_SITE_DAILY, 200), 'Today’s free tries are all taken. Try again tomorrow, or start the monthly plan.');
  } catch (e) { await unclaim(env, useId); throw e; }
  return true;
}
/** Nothing ran, so this does not count as a return. */
const unclaim = (env: Env, useId: string) => env.DB.prepare('UPDATE free_tries SET use_id = NULL WHERE use_id = ?').bind(useId).run();

/** The work failed or never started. Does nothing for work that was not a free try. */
export async function giveBack(env: Env, useId: string): Promise<void> {
  await env.DB.prepare('UPDATE free_tries SET use_id = NULL, returns = returns + 1 WHERE use_id = ?1 AND returns < ?2').bind(useId, MAX_RETURNS).run();
}
