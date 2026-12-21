/**
 * Lightweight session persistence for the workspace.
 *
 * Goal: when the user loads files / a video and clicks to another tab inside the
 * app, their work is still there when they come back — but if they stop using the
 * app for 30 minutes, everything is cleared and reset.
 *
 * - In-memory store: survives client-side navigation between pages (same tab).
 *   Holds live File / Blob objects, which cannot be serialised.
 * - localStorage mirror (serialisable data only): lets a full page reload restore
 *   what it can, within the same 30-minute window.
 * - A single idle timer resets everything after 30 minutes with no interaction.
 */

export const IDLE_MS = 30 * 60 * 1000; // 30 minutes

type ResetFn = () => void;

const mem: Record<string, unknown> = {};
const resetFns = new Set<ResetFn>();
let timer: ReturnType<typeof setTimeout> | undefined;

const LS_PREFIX = 'mysms.session.';

const hasState = () => Object.keys(mem).length > 0;

const clearAllLocal = () => {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(LS_PREFIX))
      .forEach((k) => localStorage.removeItem(k));
  } catch { /* storage unavailable */ }
};

/** Wipe everything and tell every mounted page to reset its UI. */
const fireReset = () => {
  for (const k of Object.keys(mem)) delete mem[k];
  clearAllLocal();
  resetFns.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
};

/** (Re)start the 30-minute countdown — only while there is something to expire. */
const arm = () => {
  if (timer) clearTimeout(timer);
  timer = undefined;
  if (!hasState()) return;
  timer = setTimeout(fireReset, IDLE_MS);
};

/* ---- in-memory (survives navigation) ---- */

export function saveSession(key: string, value: unknown) {
  mem[key] = value;
  arm();
}
export function loadSession<T>(key: string): T | undefined {
  return mem[key] as T | undefined;
}
export function clearSession(key: string) {
  delete mem[key];
  arm();
}

/* ---- localStorage mirror (survives reload, serialisable only) ---- */

export function saveLocal(key: string, value: unknown) {
  try { localStorage.setItem(LS_PREFIX + key, JSON.stringify({ at: Date.now(), v: value })); }
  catch { /* ignore quota / privacy mode */ }
}
export function loadLocal<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { at: number; v: T };
    if (Date.now() - parsed.at > IDLE_MS) { localStorage.removeItem(LS_PREFIX + key); return undefined; }
    return parsed.v;
  } catch { return undefined; }
}
export function clearLocal(key: string) {
  try { localStorage.removeItem(LS_PREFIX + key); } catch { /* ignore */ }
}

/* ---- reset subscription + activity ---- */

/** Mounted pages subscribe to reset their state when the session expires. */
export function onSessionReset(fn: ResetFn) {
  resetFns.add(fn);
  return () => { resetFns.delete(fn); };
}

/** Any interaction keeps the session alive (re-arms the idle timer). */
export function noteActivity() {
  if (hasState()) arm();
}

// Register global activity listeners once (module singleton).
if (typeof window !== 'undefined') {
  const act = () => noteActivity();
  window.addEventListener('pointerdown', act, { passive: true });
  window.addEventListener('keydown', act);
  window.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') noteActivity();
  });
}
