/** The files somebody has shared, as the server tells them. One list for every page that shows it. */
import { useEffect, useSyncExternalStore } from 'react';
import { api, onSignedOut, store, type SharingRules } from '../api/client';

export type Status = 'uploading' | 'queued' | 'scanning' | 'ready' | 'blocked' | 'unavailable' | 'review' | 'expired' | 'revoked' | 'deleted' | 'ended';
export type SharedFile = { id: string; name: string; size: number; state: string; reason?: string; checked?: number };
export type Person = { id: string; email: string; state: 'waiting' | 'invited' | 'undelivered' | 'removed'; invited?: number; opened?: number; started: number; done: number };
export type Transfer = {
  id: string; status: Status; why?: string; bytes: number; count: number; days: number; limit: number; notify: boolean; early: boolean;
  created: number; finished?: number; expires: number; ended?: number; removal?: { state: 'pending' | 'done'; at: number };
  files: SharedFile[]; people: Person[]; case?: string; appealed?: boolean; canRetry: boolean;
};
export type Old = { id: string; name: string; size: number; expires: number };
export type Mine = { now: number; used: number; limit: number; transfers: Transfer[]; old?: Old[] };
/** What one person may do and prefers (GET /api/sharing). */
export type MySharing = {
  on: boolean; premium: boolean; proven: boolean; email: string; rules: SharingRules; check: { status: 'working' | 'asleep' | 'down'; signatures: number | null };
  month: { used: number; limit: number }; prefs: { days: number; notify: boolean; early: boolean };
};

const list = store<Mine | null>(null);
onSignedOut(() => { if (list.get()) list.set(null); });
let asked = 0;
/** An older answer that comes in later must not bring back what was changed since. */
export async function loadTransfers(): Promise<void> {
  asked += 1; const n = asked;
  try { const got = await api<Mine>('/transfers'); if (n === asked) list.set(got); } catch { /* what is known stays; the next look may work */ }
}
/** The server answered with the newest state of one of them. */
export function putTransfer(t: Transfer) {
  asked += 1; // a list that is on its way is older than this
  const all = list.get();
  if (all) list.set({ ...all, transfers: all.transfers.some((x) => x.id === t.id) ? all.transfers.map((x) => (x.id === t.id ? t : x)) : [t, ...all.transfers] });
  else void loadTransfers();
}

/** Still moving by itself: being checked, or being deleted. */
export const moving = (t: Transfer) => t.status === 'queued' || t.status === 'scanning' || (t.removal?.state === 'pending' && t.removal.at < Date.now() + 60_000) || (t.status === 'ready' && t.people.some((p) => p.state === 'waiting'));
/** Somebody can open it, or will be able to. */
export const going = (t: Transfer) => !t.ended && t.expires > Date.now() && ['queued', 'scanning', 'ready', 'review'].includes(t.status);

/** Looks again every few seconds while something is moving, and now and then otherwise. Never in a tab nobody sees. */
export function useTransfers(on: boolean): Mine | null {
  const all = useSyncExternalStore(list.subscribe, list.get);
  const quick = Boolean(all?.transfers.some(moving));
  useEffect(() => {
    if (!on) return undefined;
    void loadTransfers();
    const look = () => { if (document.visibilityState === 'visible') void loadTransfers(); };
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [on]);
  useEffect(() => {
    if (!on) return undefined;
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void loadTransfers(); }, quick ? 4000 : 60_000);
    return () => window.clearInterval(timer);
  }, [on, quick]);
  return on ? all : null;
}

/** Names are gone once the files are, except of one that was not shared. */
export const nameOf = (t: { files: Array<{ name: string }>; count: number }) => { const first = t.files.find((f) => f.name)?.name; return !first ? `${t.count} file${t.count === 1 ? '' : 's'}` : t.count > 1 ? `${first} and ${t.count - 1} more` : first; };
/** “Tue, 5 Jan, 14:30 GMT+1”: the time where this person is, and which time that is. */
export const exactly = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
