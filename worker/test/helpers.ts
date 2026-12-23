import { env as realEnv } from 'cloudflare:workers';
import { vi } from 'vitest';
import worker from '../src/index.ts';

export const ORIGIN = 'http://localhost';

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
  const env = { ...realEnv, ...overrides, JOBS: { send: async (m: { jobId: string }) => { queued.push(m.jobId); } } } as unknown as Env;
  const names: string[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => { pending.push(p); },
    passThroughOnException: () => undefined,
    exports: { MediaContainer: { getByName: (name: string) => { names.push(name); return runner; } } },
  } as unknown as ExecutionContext;
  const settle = async () => { while (pending.length) await pending.shift(); };

  const call = (path: string, init: RequestInit & { user?: string | null; origin?: string } = {}) => {
    const { user = 'ana@example.test', origin = ORIGIN, ...rest } = init;
    const headers = new Headers(rest.headers);
    if (user) headers.set('cookie', `mysms_local_user=${encodeURIComponent(user)}`);
    if (!headers.has('origin') && rest.method && rest.method !== 'GET') headers.set('origin', origin);
    return worker.fetch!(new Request(origin + path, { ...rest, headers }) as Parameters<NonNullable<typeof worker.fetch>>[0], env, ctx) as Promise<Response>;
  };
  const post = (path: string, body: unknown, init: Parameters<typeof call>[1] = {}) =>
    call(path, { method: 'POST', body: JSON.stringify(body), ...init, headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string>) } });
  return { env, ctx, call, post, runner, queued, names, settle };
}

export const body = async <T = Record<string, any>>(r: Response | Promise<Response>) => (await (await r).json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Collect everything the Worker logs, to prove what is not in it. */
export function captureLogs() {
  const lines: string[] = [];
  for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...a) => { lines.push(a.map(String).join(' ')); });
  return lines;
}
