import { env as realEnv } from 'cloudflare:workers';
import { vi } from 'vitest';
import page from '../../index.html?raw';
import { secretOf } from '../src/http.ts';
import worker from '../src/index.ts';
import { settleScan, type Report, type Started, type Work } from '../src/sharing/scan.ts';

export const ORIGIN = 'http://localhost';

type Mail = { to: string; from: { email: string }; subject: string; text: string; html: string };
export type Person = { id: string; email: string; cookie: string };

/** A cookie value signed the way better-auth signs its own. */
export async function signCookieValue(value: string, secret: string): Promise<string> {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', bytes.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, bytes.encode(value));
  return encodeURIComponent(`${value}.${btoa(String.fromCharCode(...new Uint8Array(mac)))}`);
}

/** Somebody with a confirmed account who is signed in. On the monthly plan unless told otherwise. */
export async function person(env: Env, email: string, { plan = true, tier = 'monthly', confirmed = true, signedInAt = Date.now() } = {}): Promise<Person> {
  const now = new Date().toISOString();
  const known = await env.DB.prepare('SELECT id FROM user WHERE email = ?').bind(email).first<{ id: string }>();
  const id = known?.id ?? crypto.randomUUID();
  if (!known) await env.DB.prepare('INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, ?2, ?3, ?4, ?5, ?5)').bind(id, email.split('@')[0], email, confirmed ? 1 : 0, now).run();
  if (plan) await env.DB.prepare(`INSERT OR IGNORE INTO subscriptions (user_id, status, tier, paid_until, updated_at) VALUES (?1, 'active', ?4, ?2, ?3)`).bind(id, Date.now() + 30 * 86_400_000, Date.now(), tier).run();
  const token = crypto.randomUUID();
  const at = new Date(signedInAt).toISOString();
  await env.DB.prepare('INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?1, ?2, ?3, ?4, ?4, ?5)').bind(crypto.randomUUID(), new Date(Date.now() + 30 * 86_400_000).toISOString(), token, at, id).run();
  return { id, email, cookie: `mysms.session_token=${await signCookieValue(token, secretOf(env) || 'none')}` };
}

export type FakeRunner = { fetch: ReturnType<typeof vi.fn>; startJob: ReturnType<typeof vi.fn>; cancelJob: ReturnType<typeof vi.fn> };

/** One Worker with a recording queue and a fake container, around real local D1 and R2. */
export function setup(overrides: Partial<Record<keyof Env, string>> = {}) {
  const queued: string[] = [];
  const pending: Promise<unknown>[] = [];
  const runner: FakeRunner = {
    fetch: vi.fn(async () => Response.json({ ok: true })),
    startJob: vi.fn(async () => 'started'),
    cancelJob: vi.fn(async () => undefined),
  };
  const mails: Mail[] = [];
  const tasks: string[] = [];
  const scans: Work[] = [];
  /** Stands in for the malware scanner. It really reads what is stored; what it says about it is up to the test. The real one has tests of its own (scanner/). */
  const scanner = {
    answer: null as null | Started,
    report: {} as Partial<Report>,
    scan: vi.fn(async (work: Work): Promise<Started> => { if (scanner.answer) return scanner.answer; scans.push(work); return 'started'; }),
    /** What the real one would report about these bytes, changed as the test wants. */
    async look(work: Work): Promise<Report> {
      const object = await env[work.bucket].get(work.key);
      const bytes = object ? await object.arrayBuffer() : new ArrayBuffer(0);
      const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
      return { scan: work.scan, object: work.object, bytes: bytes.byteLength, sha256: hash, verdict: 'clean', reason: '', engine: 'test', signatures: Date.now() - 3_600_000, ms: 5, ...scanner.report };
    },
  };
  const env = { ...realEnv, ...overrides, EMAIL: { send: async (m: Mail) => { mails.push(m); } },
    // The built site is not there in these tests; its page is.
    ASSETS: { fetch: async () => new Response(page, { headers: { 'content-type': 'text/html' } }) }, JOBS: { send: async (m: { jobId?: string; task?: string }) => { if (m.task) tasks.push(m.task); else queued.push(m.jobId!); } } } as unknown as Env;
  const names: string[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => { pending.push(p); },
    passThroughOnException: () => undefined,
    exports: { MediaContainer: { getByName: (name: string) => { names.push(name); return runner; } }, Scanner: { getByName: () => scanner } },
  } as unknown as ExecutionContext;
  const settle = async () => { while (pending.length) await pending.shift(); };
  /** Deliver one queue message, the way Cloudflare does. */
  const deliver = async (message: { jobId?: string; task?: string }) => {
    await worker.queue!({ messages: [{ body: message, ack: () => undefined, retry: () => undefined }] } as unknown as Parameters<NonNullable<typeof worker.queue>>[0], env, ctx);
    await settle();
  };
  /** Do everything that waits in the background, and let the pretend scanner answer. Tasks whose time has not come stay. */
  const drain = async ({ scan = true } = {}) => {
    await settle();
    while (tasks.length || (scan && scans.length)) {
      if (tasks.length) await deliver({ task: tasks.shift()! });
      while (scan && scans.length) { const work = scans.shift()!; await settleScan(env, work, await scanner.look(work)); await settle(); }
    }
  };

  /** Signed-in people by address, made the first time a test mentions them. */
  const people = new Map<string, Promise<Person>>();
  const who = (email: string, options?: Parameters<typeof person>[2]) => {
    if (!people.has(email)) people.set(email, person(env, email, options));
    return people.get(email)!;
  };
  const call = async (path: string, init: RequestInit & { user?: string | null; origin?: string } = {}) => {
    const { user = 'ana@example.test', origin = ORIGIN, ...rest } = init;
    const headers = new Headers(rest.headers);
    if (user) headers.set('cookie', (await who(user)).cookie);
    if (!headers.has('origin') && rest.method && rest.method !== 'GET') headers.set('origin', origin);
    return worker.fetch!(new Request(origin + path, { ...rest, headers }) as Parameters<NonNullable<typeof worker.fetch>>[0], env, ctx) as Promise<Response>;
  };
  const post = (path: string, body: unknown, init: Parameters<typeof call>[1] = {}) =>
    call(path, { method: 'POST', body: JSON.stringify(body), ...init, headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) } });
  return { env, ctx, call, post, runner, queued, names, settle, who, mails, tasks, scans, scanner, deliver, drain };
}

export const body = async <T = Record<string, any>>(r: Response | Promise<Response>) => (await (await r).json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Collect everything the Worker logs, to prove what is not in it. */
export function captureLogs() {
  const lines: string[] = [];
  for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...a) => { lines.push(a.map(String).join(' ')); });
  return lines;
}
