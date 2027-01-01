/** Talks to the API: who is signed in, what is available, large uploads and background jobs. */
import { useEffect, useSyncExternalStore } from 'react';
import { API_BASE_URL } from '../apiConfig';

/** Storage and size limits of one plan. Absent until the server supports kept files and the Max plan. */
export type PlanTier = { cents: number; storageBytes: number; keepHours: number; fileBytes: number; convertBytes: number; /** Files sent with a link. */ shareBytes?: number };
export type TierId = 'free' | 'monthly' | 'max' | 'premium';

export type AppConfig = {
  hosted: boolean;
  signIn?: boolean;
  providers?: { google: boolean; apple: boolean; facebook: boolean };
  user: { email: string; name?: string; admin: boolean; paid?: boolean; freeLeft?: boolean; tier?: TierId; saveTo?: 'app' | 'device' | 'drive' } | null;
  plan?: { cents: number; onSale: boolean; freeBytes: number; freeSeconds: number; /** Premium is only there where file sharing is on. */ tiers?: Record<'free' | 'monthly' | 'max', PlanTier> & { premium?: PlanTier } };
  uploads: { sessions: boolean; directMaxBytes?: number; maxTranscribeBytes: number; maxConvertBytes: number };
  supportEmail?: string;
  /** Sending files with a link. Absent where it is switched off. */
  sharing?: boolean;
  /** Where files can be added from, besides the device and a link. Only what this copy is set up for. */
  places?: string[];
};

/** A value that components can follow. */
export function store<T>(value: T) {
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => { value = next; listeners.forEach((l) => l()); },
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
  };
}

/** Set when a tool was refused because it needs an account or the plan. Shown by AccountPrompt. */
const need = store<{ code: string; message: string } | null>(null);
const NEEDS_ACCOUNT = new Set(['signin', 'plan_needed', 'plan_size']);
export const useNeed = () => useSyncExternalStore(need.subscribe, need.get);
export const clearNeed = () => need.set(null);
export const askToSignIn = () => need.set({ code: 'signin', message: 'Sign in to add files from other places.' });
/** The prompt already says it, so a page need not repeat it. */
export const needsAccount = (e: unknown) => e instanceof ApiProblem && NEEDS_ACCOUNT.has(e.code);

export class ApiProblem extends Error {
  constructor(message: string, readonly status: number, readonly code = '', readonly data: Record<string, unknown> = {}) { super(message); }
}

/** Turn a failed reply into an error carrying the server's own explanation. */
export async function problem(res: Response, fallback: string, quiet = false): Promise<ApiProblem> {
  const data = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
  if (data.code && NEEDS_ACCOUNT.has(data.code) && !(quiet && data.code !== 'signin')) { need.set({ code: data.code, message: data.message || fallback }); void refreshConfig(); }
  return new ApiProblem(data.message || fallback, res.status, data.code, data);
}

/** `quiet`: the page says by itself that the plan is too small, so the prompt stays away. */
export async function api<T>(path: string, init: RequestInit & { json?: unknown; quiet?: boolean } = {}, fallback = 'Something went wrong. Try again.'): Promise<T> {
  const { json, quiet, ...rest } = init;
  const before = departures;
  const res = await fetch(`${API_BASE_URL}${path}`, json === undefined ? rest : { ...rest, body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } });
  // Asked while signed in, refused because they have signed out since: nobody has to be told to sign in.
  if (res.status === 401 && (leaving || before !== departures)) throw new ApiProblem(fallback, 401, 'signin');
  if (!res.ok) throw await problem(res, fallback, quiet);
  return (await res.json()) as T;
}

const money = (cents: number) => `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`;
export const priceOf = (config: AppConfig | null | undefined) => money(config?.plan?.cents ?? 600);

/** True when the API is served same-origin by the Cloudflare Worker — shared links work then.
 *  In the plain `npm run dev` web build the API base is an absolute URL to the old backend. */
export const canShareLink = API_BASE_URL.startsWith('/');

/** Store a personalized card image + message and get back its public shareable link. */
export async function createShare(form: FormData): Promise<{ id: string; url: string }> {
  return api<{ id: string; url: string }>('/share', { method: 'POST', body: form }, 'Could not create a share link.');
}

/* ---- configuration ---- */

let pending: Promise<AppConfig | null> | null = null;
const known = store<AppConfig | null | undefined>(undefined);
let wasIn = false;
/** What this deployment offers. Null when there is no API to ask. */
export const getConfig = (): Promise<AppConfig | null> => {
  if (!pending) {
    const asked = api<AppConfig>('/config').then((c) => (c?.uploads ? c : null)).catch(() => { if (pending === asked) pending = null; return null; })
      .then((c) => { if (pending === asked || !pending) known.set(c); return c; }); // a newer question gives the newer answer
    pending = asked;
  }
  return pending;
};
/** True once this device was signed out from somewhere else, until somebody signs in here again. */
const ousted = store(false);
let leaving = false;
/** How often somebody has signed out on purpose since the page was opened. */
let departures = 0;
export const useOusted = () => useSyncExternalStore(ousted.subscribe, ousted.get);
export const clearOusted = () => ousted.set(false);
/** Call before signing out here on purpose, so nobody is told that it happened to them. */
export const leavingNow = () => { leaving = true; departures += 1; };
known.subscribe(() => {
  const now = known.get();
  if (!now) return; // still asking, or no answer: that says nothing about being signed in
  if (now.user) { wasIn = true; leaving = false; if (ousted.get()) ousted.set(false); } else if (wasIn) { wasIn = false; if (!leaving) ousted.set(true); leaving = false; }
});

/** Runs when nobody is signed in any more, so that the next person does not see what was open. */
export const onSignedOut = (fn: () => void) => known.subscribe(() => { const now = known.get(); if (now && !now.user) fn(); });

/** Somebody may have signed this device out while the page was in the background, so look when they come back to it. */
export function watchSignIn(): () => void {
  let last = Date.now();
  const look = () => {
    if (document.visibilityState !== 'visible' || !known.get()?.user || Date.now() - last < 5000) return;
    last = Date.now();
    void refreshConfig();
  };
  document.addEventListener('visibilitychange', look);
  window.addEventListener('focus', look);
  return () => { document.removeEventListener('visibilitychange', look); window.removeEventListener('focus', look); };
}

/** Ask again after signing in or out, paying, or using the free try. */
export const refreshConfig = () => { pending = null; return getConfig(); };

/** `undefined` while loading. */
export function useConfig(): AppConfig | null | undefined {
  useEffect(() => { void getConfig(); }, []);
  return useSyncExternalStore(known.subscribe, known.get);
}

/* ---- waiting and retrying ---- */

const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return; }
  const onAbort = () => { clearTimeout(timer); reject(new DOMException('Cancelled', 'AbortError')); };
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});
export const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';
/** Dropped connections and server hiccups are worth another try; a clear "no" is not. */
export const temporary = (e: unknown) => !isAbort(e) && (!(e instanceof ApiProblem) || e.status >= 500);

export async function retry<T>(work: () => Promise<T>, signal?: AbortSignal, tries = 5): Promise<T> {
  for (let n = 1; ; n += 1) {
    try { return await work(); } catch (e) {
      if (!temporary(e) || n >= tries) throw e;
      await pause(Math.min(8000, 500 * 2 ** n), signal);
    }
  }
}

/** POST that waits its turn: when the server is busy or starting it says when to ask again. */
export async function postWhenFree(path: string, init: RequestInit): Promise<Response> {
  for (let n = 1; ; n += 1) {
    const res = await fetch(`${API_BASE_URL}${path}`, { method: 'POST', ...init });
    const wait = Number(res.headers.get('retry-after'));
    if (res.status !== 503 || !wait || n >= 6) return res;
    await pause(Math.min(wait, 20) * 1000, init.signal ?? undefined);
  }
}

/* ---- resumable uploads ---- */

type Session = { id: string; partSize: number; parts: number; received?: number[]; status?: string };
const PARALLEL = 3;
const resumeKey = (f: File, purpose: string) => `mysms.upload.${purpose}.${f.size}.${f.lastModified}.${f.name}`;
const remember = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* resume is optional */ } },
  drop: (k: string) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

/**
 * Upload in parts and return the upload id. If an earlier attempt with the same file was
 * interrupted, only the missing parts are sent. Aborting removes what was uploaded.
 */
export async function uploadFile(file: File, purpose: 'transcribe' | 'convert' | 'keep', opts: { signal?: AbortSignal; keepOnAbort?: () => boolean; onProgress?: (pct: number) => void; /** The tool that made a kept file. */ by?: string } = {}): Promise<string> {
  const { signal, onProgress, by } = opts;
  const key = resumeKey(file, purpose);
  let session: Session | null = null;
  const earlier = remember.get(key);
  if (earlier) {
    try { session = await api<Session>(`/uploads/${earlier}`, { signal }); } catch (e) { if (!(e instanceof ApiProblem)) throw e; remember.drop(key); }
  }
  session ??= await api<Session>('/uploads', { method: 'POST', json: { purpose, name: file.name, size: file.size, by }, signal }, 'The upload could not start.');
  const { id, partSize, parts } = session;
  remember.set(key, id);

  const done = new Set(session.received ?? []);
  const todo = Array.from({ length: parts }, (_, i) => i + 1).filter((n) => !done.has(n));
  const report = () => onProgress?.(Math.floor((done.size / parts) * 100));
  report();
  const stop = new AbortController(); // one failed part ends the others
  const abort = () => stop.abort();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    if (signal?.aborted) stop.abort();
    if (session.status !== 'ready') {
      await Promise.all(Array.from({ length: Math.min(PARALLEL, todo.length) }, async () => {
        for (let n = todo.shift(); n !== undefined; n = todo.shift()) {
          const part = n;
          const body = file.slice((part - 1) * partSize, part * partSize);
          await retry(() => api(`/uploads/${id}/parts/${part}`, { method: 'PUT', body, signal: stop.signal }, 'Part of the file did not upload.'), stop.signal);
          done.add(part);
          report();
        }
      }));
      await retry(() => api(`/uploads/${id}/complete`, { method: 'POST', json: {}, signal: stop.signal }, 'The upload could not finish.'), stop.signal);
    }
    remember.drop(key); // the caller uses it once; a new attempt starts fresh
    return id;
  } catch (e) {
    stop.abort();
    if (signal?.aborted && !opts.keepOnAbort?.()) { remember.drop(key); void api(`/uploads/${id}`, { method: 'DELETE' }).catch(() => undefined); }
    throw signal?.aborted ? new DOMException('Cancelled', 'AbortError') : e;
  } finally { signal?.removeEventListener('abort', abort); }
}

/* ---- transcription events ---- */

/** `done` of `total` counts the parts, up to 30 seconds each, that a recording is transcribed in. */
export type Progress = { phase: string; pct?: number; done?: number; total?: number };
/** `onPart` gets each finished part. After a reconnect the earlier ones are sent again. */
type Handlers<T> = { onJob?: (id: string) => void; onProgress: (p: Progress) => void; onPart?: (part: number, segments: unknown[]) => void; result?: T };

/** Read one event stream. Returns the result, or null if it ended without one. */
async function readEvents<T>(res: Response, on: Handlers<T>): Promise<T | null> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return null;
    buf += dec.decode(value, { stream: true });
    for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
      const raw = buf.slice(0, i); buf = buf.slice(i + 2);
      const event = /^event:\s*(.*)$/m.exec(raw)?.[1]?.trim();
      const line = /^data:\s?(.*)$/m.exec(raw)?.[1];
      if (!event || !line) continue; // keep-alive comment
      let data: unknown;
      try { data = JSON.parse(line); } catch { continue; }
      if (event === 'job') on.onJob?.((data as { id: string }).id);
      else if (event === 'progress') on.onProgress(data as Progress);
      else if (event === 'part') { const p = data as { part: number; segments: unknown[] }; on.onPart?.(p.part, p.segments); }
      else if (event === 'done') return data as T;
      else if (event === 'failed') throw new ApiProblem((data as { message?: string }).message || 'Transcription failed.', 422, 'failed');
    }
  }
}

/** Start from a request, and keep following the job if the connection drops. */
export async function transcribe<T>(start: { init: RequestInit } | { jobId: string }, on: Handlers<T>, signal: AbortSignal): Promise<T> {
  let jobId = 'jobId' in start ? start.jobId : '';
  const handlers = { ...on, onJob: (id: string) => { jobId = id; on.onJob?.(id); } };
  if ('init' in start) {
    const res = await fetch(`${API_BASE_URL}/media/transcribe`, { method: 'POST', ...start.init, signal });
    if (!res.ok || !res.body) throw await problem(res, 'Transcription service not available.');
    try {
      const result = await readEvents(res, handlers);
      if (result) return result;
    } catch (e) { if (!jobId || !temporary(e)) throw e; on.onProgress({ phase: 'reconnect' }); }
    if (!jobId) throw new Error('The connection was lost.');
  }
  for (let failures = 0; ;) {
    try {
      const res = await fetch(`${API_BASE_URL}/jobs/${jobId}/events`, { signal });
      if (!res.ok || !res.body) throw await problem(res, 'This transcription is no longer available.');
      const result = await readEvents(res, { ...handlers, onProgress: (p) => { failures = 0; on.onProgress(p); } });
      if (result) return result;
    } catch (e) {
      if (signal.aborted) throw e;
      failures += 1;
      if (!temporary(e) || failures > 8) throw e;
      on.onProgress({ phase: 'reconnect' });
    }
    await pause(Math.min(10_000, 1000 * 2 ** failures), signal);
  }
}
export const cancelJob = (id: string) => api(`/jobs/${id}`, { method: 'DELETE' });

/* ---- server conversion ---- */

/** Say what is missing before sending a whole file that would be refused. The server checks again. */
function refuseEarly(config: AppConfig | null, size: number) {
  if (!config?.signIn) return;
  const { user, plan } = config;
  const stop = (code: string, message: string) => { need.set({ code, message }); throw new ApiProblem(message, code === 'signin' ? 401 : 402, code); };
  if (!user) stop('signin', 'Sign in to convert this kind of file. Your first one is free.');
  else if (!user.paid && !user.freeLeft) stop('plan_needed', `You have used your free try. The monthly plan is ${priceOf(config)}.`);
  else if (!user.paid && plan && size > plan.freeBytes) stop('plan_size', `The free try is for files up to ${Math.round(plan.freeBytes / 1024 / 1024)} MB. Larger files need the monthly plan (${priceOf(config)}).`);
}

/* ---- admin panel ---- */

export type AdminOverview = { users: number; paying: number; comp: number; freeUsed: number; running: number; conversionsToday: number; priceCents: number; mrrCents: number; recent: { email: string; at: string }[]; signups: { day: string; n: number }[] };
export type AdminUser = { id: string; email: string; name: string; joined: string; suspended: boolean; admin: boolean; plan: 'paid' | 'comp' | 'free' | 'free-used' | 'suspended'; paidUntil: number; cancelAtEnd: boolean };
export type AdminUsage = { day: string; kinds: { kind: string; n: number }[]; topUsers: { email: string; n: number }[]; running: { id: string; email: string; status: string; progress: string; created_at: number }[] };
export type AdminPayments = { counts: { active: number; paying: number; comp: number; mrrCents: number }; stripeLive: boolean; rows: { email: string; status: string; paidUntil: number; comp: boolean; viaStripe: boolean; cancelAtEnd: boolean; updated: number }[] };
export type AdminServices = { maintenance: boolean; services: { convert: boolean; video: boolean; messages: boolean; /** Absent where sharing files is not offered at all. */ sharing?: boolean } };
/** A shared file that somebody reported. */
export type AdminReport = { id: string; name: string; size: number; stopped: boolean; expires: number; email: string; userId: string; reports: number; last: number; reasons: string[]; link: string };
export type AdminSecretKey = 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET' | 'APPLE_CLIENT_ID' | 'APPLE_CLIENT_SECRET' | 'FACEBOOK_CLIENT_ID' | 'FACEBOOK_CLIENT_SECRET' | 'STRIPE_SECRET_KEY' | 'STRIPE_WEBHOOK_SECRET';
export type AdminSecrets = { connected: boolean; error?: boolean; secrets: { key: AdminSecretKey; set: boolean }[]; providers: { google: boolean; apple: boolean; facebook: boolean }; paymentsReady: boolean; features: string };
export type AdminSetting = { key: string; kind: 'number' | 'flag' | 'text'; value: string; overridden: boolean };

export const adminOverview = () => api<AdminOverview>('/admin/overview', {}, 'Could not load the overview.');
export const adminUsers = (q = '', status = '', page = 0) => api<{ rows: AdminUser[]; page: number; more: boolean }>(`/admin/users?q=${encodeURIComponent(q)}&status=${status}&page=${page}`, {}, 'Could not load the people.');
export const adminUsage = () => api<AdminUsage>('/admin/usage', {}, 'Could not load usage.');
export const adminPayments = () => api<AdminPayments>('/admin/payments', {}, 'Could not load payments.');
export const adminServices = () => api<AdminServices>('/admin/services', {}, 'Could not load the services.');
export const adminSecrets = () => api<AdminSecrets>('/admin/secrets', {}, 'Could not load the secrets.');
export const adminSettings = () => api<{ settings: AdminSetting[] }>('/admin/settings', {}, 'Could not load the settings.');
export const adminReports = () => api<{ rows: AdminReport[] }>('/admin/reports', {}, 'Could not load the reports.');
export const adminSettleReport = (id: string, action: 'stop' | 'ignore') => api('/admin/reports', { method: 'POST', json: { id, action } }, 'That did not work.');
export const adminContainer = () => api<{ ok?: boolean; status?: string }>('/health/container', {}, 'The media service did not answer.');

export const adminGrant = (userId: string, days: number) => api('/admin/plan/grant', { method: 'POST', json: { userId, days } }, 'Could not grant the plan.');
export const adminRevoke = (userId: string) => api('/admin/plan/revoke', { method: 'POST', json: { userId } }, 'Could not end the plan.');
export const adminSuspend = (userId: string, suspended: boolean) => api('/admin/suspend', { method: 'POST', json: { userId, suspended } }, 'Could not change the account.');
export const adminDelete = (userId: string) => api('/admin/delete', { method: 'POST', json: { userId } }, 'Could not delete the account.');
export const adminPutSetting = (key: string, value: string) => api('/admin/settings', { method: 'POST', json: { key, value } }, 'Could not save the setting.');
export const adminSetSecret = (key: AdminSecretKey, value: string) => api('/admin/secrets', { method: 'POST', json: { key, value } }, 'Could not set the secret.');

export async function convertOnServer(file: File, options: { format: string; quality: string; width?: string }): Promise<Blob> {
  const config = await getConfig();
  const max = config?.uploads.maxConvertBytes;
  refuseEarly(config, file.size);
  if (max && file.size > max) throw new Error(`files can be up to ${Math.round(max / 1024 / 1024)} MB.`);
  let init: RequestInit;
  try {
    if (config?.uploads.sessions && file.size > (config.uploads.directMaxBytes ?? 0)) {
      const uploadId = await uploadFile(file, 'convert');
      init = { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uploadId, ...options }) };
    } else {
      const body = new FormData();
      body.append('file', file);
      for (const [k, v] of Object.entries(options)) if (v) body.append(k, v);
      init = { body };
    }
    const res = await postWhenFree('/convert-to-image', init);
    if (!res.ok) throw await problem(res, 'conversion failed.');
    return await res.blob();
  } catch (e) {
    if (e instanceof ApiProblem) throw e;
    throw new Error(import.meta.env.DEV && !config?.hosted ? 'the conversion server isn’t reachable. Start the backend (npm start in backend/).' : 'the conversion service isn’t reachable. Check your connection and try again.');
  }
}
