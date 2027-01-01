/**
 * Files that were chosen before signing in. Signing in with Google leaves the page, which would lose them,
 * so they wait in this browser for the same tab to come back. Nothing is sent anywhere.
 */
import type { Rules } from './send';

type Kept = { tab: string; at: number; files: Array<{ file: File; path?: string }>; rules: Rules };
const MARK = 'mysms.share.kept';
const HOUR = 3_600_000;
/** A copy is made of each file, so very large ones are not kept. */
const MOST = 300 * 1024 ** 2;

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open('mysms-share', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kept'); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  try {
    return await new Promise<T>((ok, no) => {
      const t = db.transaction('kept', mode); const r = work(t.objectStore('kept'));
      t.oncomplete = () => ok(r.result); t.onerror = () => no(t.error); t.onabort = () => no(t.error);
    });
  } finally { db.close(); }
}

export async function keep(files: Array<File & { path?: string }>, rules: Rules): Promise<void> {
  if (!files.length || files.reduce((n, f) => n + f.size, 0) > MOST) return;
  const kept: Kept = { tab: crypto.randomUUID(), at: Date.now(), files: files.map((file) => ({ file, path: file.path })), rules };
  try { sessionStorage.setItem(MARK, kept.tab); localStorage.setItem(MARK, String(kept.at)); await run('readwrite', (s) => s.put(kept, 'now')); } catch { /* they can be chosen again */ }
}

export async function forget(): Promise<void> {
  try { if (!localStorage.getItem(MARK)) return; sessionStorage.removeItem(MARK); localStorage.removeItem(MARK); await run('readwrite', (s) => s.clear()); } catch { /* storage is off */ }
}

/** Gives them back once, and only to the tab they came from. */
export async function take(): Promise<{ files: Array<File & { path?: string }>; rules: Rules } | null> {
  try {
    const tab = sessionStorage.getItem(MARK); if (!tab) { await sweep(); return null; }
    const kept = await run<Kept | undefined>('readonly', (s) => s.get('now') as IDBRequest<Kept | undefined>);
    await forget();
    if (kept?.tab !== tab || Date.now() - kept.at > HOUR) return null;
    return { files: kept.files.map(({ file, path }) => (path ? Object.assign(file, { path }) : file)), rules: kept.rules };
  } catch { return null; }
}

/** Nobody came back for them. */
export async function sweep(): Promise<void> {
  try { const at = Number(localStorage.getItem(MARK)); if (at && Date.now() - at > HOUR) await forget(); } catch { /* storage is off */ }
}
