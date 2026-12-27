/**
 * What someone has done here while signed in, for their own dashboard. The tools work on the device,
 * so the server never hears of it: the list is kept in this browser, apart for each account, and is
 * not sent anywhere. Nothing is noted for people who are signed out.
 */
import { useEffect, useState } from 'react';
import { getConfig } from '../api/client';

export type Did = { at: number; /** A tool's id, or one of the pages in `PLACES`. */ tool: string; /** “Convert to Word” */ what: string; /** The file, or what was made. */ name: string; files: number; bytes: number };
export type Activity = { since: number; jobs: number; files: number; bytes: number; tools: Record<string, number>; /** Newest first. */ last: Did[] };

const KEEP = 60;
const EVENT = 'mysms:activity';
/** The address is not written into the browser's storage, only a short mark made from it. */
const keyFor = (email: string) => {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const c of email.trim().toLowerCase()) { const n = c.codePointAt(0)!; a = Math.imul(a ^ n, 2654435761); b = Math.imul(b ^ n, 1597334677); }
  return `mysms.activity.${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
};
/** The latest moment a date can hold. */
const LAST_DAY = 8.64e15;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** Anything can be in the browser's storage, so only what has the right shape is used. */
export function readActivity(email: string): Activity | null {
  try {
    const raw = JSON.parse(localStorage.getItem(keyFor(email)) ?? 'null') as Partial<Activity> | null;
    if (!raw || !Array.isArray(raw.last)) return null;
    const last = raw.last.filter((d): d is Did => Boolean(d) && typeof d.tool === 'string' && typeof d.what === 'string' && typeof d.name === 'string' && num(d.at) > 0 && d.at <= LAST_DAY).map((d) => ({ ...d, files: num(d.files), bytes: num(d.bytes) }));
    const tools = Object.fromEntries(Object.entries(raw.tools ?? {}).filter(([, n]) => num(n) > 0));
    return { since: num(raw.since), jobs: num(raw.jobs), files: num(raw.files), bytes: num(raw.bytes), tools, last };
  } catch { return null; }
}

/** Call when something is finished. It never gets in the way of the work itself. */
export async function noteDone(tool: string, what: string, name: string, made: Array<{ blob: Blob }> = []): Promise<void> {
  const email = (await getConfig().catch(() => null))?.user?.email;
  if (!email) return;
  const now = readActivity(email) ?? { since: Date.now(), jobs: 0, files: 0, bytes: 0, tools: {}, last: [] };
  const bytes = made.reduce((n, m) => n + m.blob.size, 0);
  const next: Activity = {
    ...now, jobs: now.jobs + 1, files: now.files + made.length, bytes: now.bytes + bytes,
    tools: { ...now.tools, [tool]: (now.tools[tool] ?? 0) + 1 },
    last: [{ at: Date.now(), tool, what, name: name.slice(0, 200), files: made.length, bytes }, ...now.last].slice(0, KEEP),
  };
  try { localStorage.setItem(keyFor(email), JSON.stringify(next)); window.dispatchEvent(new Event(EVENT)); } catch { /* no room, or storage is off */ }
}

export const clearActivity = (email: string) => { try { localStorage.removeItem(keyFor(email)); } catch { /* storage is off */ } window.dispatchEvent(new Event(EVENT)); };

/** Follows the list, also when another tab adds to it. */
export function useActivity(email: string): Activity | null {
  const [now, setNow] = useState(() => readActivity(email));
  useEffect(() => {
    const look = () => setNow(readActivity(email));
    look();
    window.addEventListener(EVENT, look); window.addEventListener('storage', look);
    return () => { window.removeEventListener(EVENT, look); window.removeEventListener('storage', look); };
  }, [email]);
  return now;
}
