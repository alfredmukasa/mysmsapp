/**
 * Sends files that will be shared with a link. They become one ZIP, made while it is being sent, so nothing
 * has to fit on the device first. It carries on when another page of the app is opened.
 *
 * After a break the ZIP is made again from the start, but the server remembers what was in each piece, so
 * only the pieces that are missing or different are sent.
 */
import { useSyncExternalStore } from 'react';
import { ApiProblem, api, isAbort, onSignedOut, retry, store } from '../api/client';
import * as kept from './kept';
import { asIs, shrink } from './shrink';

export type Shared = { id: string; name: string; size: number; was: number; status: string; expires: number; link?: string; code?: string };
export type Sending =
  | { step: 'start' }
  | { step: 'sending'; files: File[]; name: string; total: number; part: number; /** Seconds to go, once that can be told. */ left?: number; waiting?: boolean }
  | { step: 'failed'; message: string; code: string };
type Dropped = File & { path?: string };
type Upload = { id: string; partSize: number; /** What the server has of each piece. */ have: Map<number, string> };

const now = store<Sending>({ step: 'start' });
export const useSending = () => useSyncExternalStore(now.subscribe, now.get);
/** The finished file that shows its link. It has nothing to do with an upload that may be running beside it. */
const opened = store<{ file: Shared; /** It has just arrived. */ isNew?: boolean } | null>(null);
export const useOpened = () => useSyncExternalStore(opened.subscribe, opened.get);
export const show = (file: Shared | null) => opened.set(file && { file });
onSignedOut(() => { if (opened.get()) opened.set(null); });
let stop: AbortController | null = null;

export type Rules = { days: number; code: boolean };
/** What was chosen and not sent yet. It stays while another page of the app is open. */
const picked = store<{ files: Dropped[]; rules: Rules }>({ files: [], rules: { days: 7, code: true } });
export const usePicked = () => useSyncExternalStore(picked.subscribe, picked.get);
const JUNK = /^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i;
/** What went wrong may not be true any more after a change. */
const change = (next: { files: Dropped[]; rules: Rules }) => { if (now.get().step === 'failed') now.set({ step: 'start' }); picked.set(next); };
const markOf = (f: Dropped) => `${pathOf(f)}\n${f.size}\n${f.lastModified}`;
/** Adds to what was chosen. The same file twice counts once. During an upload these wait for their turn. */
export function pick(more: File[]) {
  const { files, rules } = picked.get(); const have = new Set(files.map(markOf));
  const fresh = (more as Dropped[]).filter((f) => !JUNK.test(f.name) && !have.has(markOf(f)) && have.add(markOf(f)));
  if (fresh.length) change({ files: [...files, ...fresh], rules });
}
export const unpick = (file: File) => change({ ...picked.get(), files: picked.get().files.filter((f) => f !== file) });
export const setRules = (rules: Partial<Rules>) => change({ ...picked.get(), rules: { ...picked.get().rules, ...rules } });
/** Signing in can leave the page. What was chosen waits in this browser until then. */
export const keepPicked = () => { void kept.keep(picked.get().files, picked.get().rules); };
export async function bringBack(): Promise<void> {
  if (picked.get().files.length) { await kept.forget(); return; }
  const back = await kept.take();
  if (back && !picked.get().files.length) picked.set(back);
}

const AT_ONCE = 3;
const PART_MS = 10 * 60_000;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
const digest = async (data: BufferSource) => hex(await crypto.subtle.digest('SHA-256', data)).slice(0, 32);
const remember = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* carrying on later is a bonus */ } },
  drop: (k: string) => { try { localStorage.removeItem(k); } catch { /* storage is off */ } },
};
const pathOf = (f: Dropped) => f.path || f.webkitRelativePath || f.name;

/** Dropped files, and everything inside dropped folders. */
export async function dropped(data: DataTransfer): Promise<File[]> {
  const all: Dropped[] = [];
  const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
    if (entry.isFile) {
      const f: Dropped = await new Promise<File>((ok, no) => { (entry as FileSystemFileEntry).file(ok, no); });
      f.path = path + f.name;
      all.push(f);
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) { // a folder is given a hundred files at a time
      const some = await new Promise<FileSystemEntry[]>((ok, no) => { reader.readEntries(ok, no); });
      if (!some.length) return;
      for (const e of some) await walk(e, `${path}${entry.name}/`);
    }
  };
  const tops = [...data.items].map((i) => i.webkitGetAsEntry?.()).filter((e) => e !== null && e !== undefined);
  if (!tops.length) return [...data.files];
  for (const top of tops) await walk(top, '');
  return all;
}

const nameFor = (files: Dropped[]) => {
  if (files.length === 1) return /\.zip$/i.test(files[0].name) ? files[0].name : `${files[0].name.replace(/(.)\.[^.]+$/, '$1')}.zip`;
  const top = pathOf(files[0]).includes('/') && pathOf(files[0]).split('/')[0];
  return `${top && files.every((f) => pathOf(f).startsWith(`${top}/`)) ? top : `${files.length} files`}.zip`;
};

/** Without internet it waits for as long as that takes; a clear "no" from the server ends it. */
async function patient<T>(work: (signal: AbortSignal) => Promise<T>, signal: AbortSignal, waiting: (on: boolean) => void): Promise<T> {
  for (let n = 0; ; n += 1) {
    signal.throwIfAborted();
    try {
      const out = await work('any' in AbortSignal ? AbortSignal.any([signal, AbortSignal.timeout(PART_MS)]) : signal);
      if (n) waiting(false);
      return out;
    } catch (e) {
      signal.throwIfAborted();
      const answered = e instanceof ApiProblem;
      if (answered && (e.status < 500 || n >= 7)) throw e;
      if (!answered) waiting(true);
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); window.removeEventListener('online', done); signal.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, Math.min(10_000, 500 * 2 ** n));
        window.addEventListener('online', done); signal.addEventListener('abort', done);
      });
    }
  }
}

/** Something went wrong while one file was made smaller, after part of it was already in the ZIP. */
class Unshrinkable extends Error { constructor(readonly file: File) { super('unshrinkable'); } }

async function work(files: Dropped[], name: string, total: number, signal: AbortSignal): Promise<Shared> {
  const packed = !(files.length === 1 && /\.zip$/i.test(files[0].name));
  const key = `mysms.share.${await digest(new TextEncoder().encode(JSON.stringify([packed, files.map((f) => [pathOf(f), f.size, f.lastModified])])))}`;
  let waiting = false;
  let most = 0;
  let from = { at: performance.now(), part: 0 }; // what was sent before does not count for the time it takes
  const say = () => {
    const spent = (performance.now() - from.at) / 1000;
    const did = most - from.part;
    now.set({ step: 'sending', files, name, total, part: most, waiting, ...(spent > 2 && did > 0.01 ? { left: (spent / did) * (1 - most) } : {}) });
  };
  const tell = (part: number) => { if (signal.aborted || part <= most) return; most = Math.min(part, 0.99); say(); };
  const wait = (on: boolean) => { if (waiting === on || signal.aborted) return; waiting = on; if (!on) from = { at: performance.now(), part: most }; say(); };

  let up: Upload | null = null;
  const earlier = remember.get(key);
  if (earlier) {
    try {
      const got = await api<Shared & { partSize?: number; parts?: Array<[number, string]> }>(`/transfers/${earlier}`, { signal });
      if (got.status !== 'open') { remember.drop(key); return got; } // it had arrived; only the answer was lost
      up = { id: earlier, partSize: got.partSize!, have: new Map(got.parts) };
    } catch (e) { if (!(e instanceof ApiProblem) || e.status !== 404) throw e; remember.drop(key); }
  }
  if (!up) {
    const made = await retry(() => api<{ id: string; partSize: number }>('/transfers', { quiet: true, method: 'POST', json: { name, size: total, packed }, signal }, 'The upload could not start.'), signal);
    up = { ...made, have: new Map() };
    remember.set(key, up.id);
  }
  const { id, partSize, have } = up;

  const put = async (n: number, blob: Blob) => {
    const mark = await digest(await blob.arrayBuffer());
    if (have.get(n) === mark) { from = { at: performance.now(), part: most }; return; }
    await patient((s) => api(`/transfers/${id}/parts/${n}`, { method: 'PUT', body: blob, headers: { 'X-Part-Digest': mark }, signal: s }, 'Part of the file did not upload.'), signal, wait);
    have.set(n, mark);
  };
  const finish = (json: object) => patient((s) => api<Shared>(`/transfers/${id}/complete`, { method: 'POST', json, signal: s }, 'The upload could not finish.'), signal, wait);

  try {
    let out: Shared;
    if (packed) {
      const keep = new Set<File>();
      for (;;) {
        try { out = await finish(await pack(files, { total, partSize, put, tell, signal, keep })); break; } catch (e) {
          if (!(e instanceof Unshrinkable)) throw e;
          keep.add(e.file); // again, with that one as it is; what was sent before it still counts
        }
      }
    } else {
      const [file] = files;
      const count = Math.ceil(file.size / partSize);
      let next = 1; let done = 0;
      await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        while (next <= count) { const n = next; next += 1; await put(n, file.slice((n - 1) * partSize, n * partSize)); done += 1; tell(done / count); }
      }));
      out = await finish({});
    }
    remember.drop(key);
    return out;
  } catch (e) {
    if (signal.aborted) { remember.drop(key); void api(`/transfers/${id}`, { method: 'DELETE' }).catch(() => undefined); }
    if (e instanceof ApiProblem && (e.code === 'mismatch' || e.status === 404)) remember.drop(key); // it starts over
    throw e;
  }
}

type Job = { total: number; partSize: number; put: (n: number, blob: Blob) => Promise<void>; tell: (part: number) => void; signal: AbortSignal; /** Files that must go as they are. */ keep: Set<File> };
/** Makes the ZIP and sends it in pieces of one size at the same time. Gives how many pieces and bytes it became. */
async function pack(files: Dropped[], { total, partSize, put, tell, signal, keep }: Job): Promise<{ parts: number; size: number }> {
  const { BlobReader, ZipWriter } = await import('@zip.js/zip.js');
  const busy = new Set<Promise<void>>();
  let [bits, held, parts, size] = [[] as Blob[], 0, 0, 0];
  let over = false;
  let broke: unknown = null;
  const post = async (blob: Blob) => {
    if (over) throw new Error('over');
    parts += 1; size += blob.size;
    const job: Promise<void> = put(parts, blob).catch((e) => { broke ??= e; }).finally(() => busy.delete(job));
    busy.add(job);
    if (busy.size >= AT_ONCE) await Promise.race(busy);
    if (broke) throw broke;
  };
  const out = new WritableStream<Uint8Array>({
    async write(c) {
      bits.push(new Blob([c as BlobPart])); held += c.byteLength;
      while (held >= partSize) {
        const all = new Blob(bits);
        bits = [all.slice(partSize)]; held -= partSize;
        await post(all.slice(0, partSize));
      }
    },
    async close() { if (held) await post(new Blob(bits)); await Promise.all(busy); if (broke) throw broke; },
  });
  try {
    const zip = new ZipWriter(out);
    const used = new Set<string>();
    let before = 0;
    for (const f of files) {
      const at = (part: number) => tell((before + f.size * Math.min(1, part)) / total);
      const small = keep.has(f) ? asIs(f) : await shrink(f, at, signal);
      let to = pathOf(f).replace(/[^/]*$/, '') + small.name;
      for (let n = 2; used.has(to.toLowerCase()); n += 1) to = to.replace(/( \(\d+\))?(\.[^./]+)?$/, ` (${n})$2`);
      used.add(to.toLowerCase());
      const added = zip.add(to, small.data instanceof Blob ? new BlobReader(small.data) : small.data, {
        level: small.level, lastModDate: new Date(f.lastModified), signal,
        onprogress: async (n: number) => { if (small.how === 'kept') at(n / f.size); },
      });
      await Promise.all([added, small.done?.catch(() => { signal.throwIfAborted(); throw broke ?? new Unshrinkable(f); })]);
      before += f.size;
      at(0);
    }
    await zip.close();
    return { parts, size };
  } catch (e) {
    over = true;
    await Promise.allSettled(busy); // a late piece of this try must not land on top of one from the next
    throw broke ?? e;
  }
}

/** Ask before the page is closed: what is being made here is lost with it. */
const hold = (e: BeforeUnloadEvent) => { e.preventDefault(); };
type Lock = { release: () => Promise<void> };

/** Sends what was chosen and makes its link. */
export async function send(): Promise<void> {
  const { files, rules } = picked.get();
  if (!files.length || now.get().step === 'sending') return;
  const name = nameFor(files);
  const total = files.reduce((n, f) => n + f.size, 0);
  const mine = new AbortController();
  stop = mine;
  now.set({ step: 'sending', files, name, total, part: 0 });
  window.addEventListener('beforeunload', hold);
  const awake = await (navigator as { wakeLock?: { request: (kind: 'screen') => Promise<Lock> } }).wakeLock?.request('screen').catch(() => null);
  try {
    const file = await work(files, name, total, mine.signal);
    // Should only the link fail, the file is there and the page offers to make the link again.
    const done = await patient((s) => api<Shared>(`/transfers/${file.id}/link`, { method: 'POST', json: rules, signal: s }), mine.signal, () => undefined).catch(() => file);
    if (mine.signal.aborted) { void api(`/transfers/${file.id}`, { method: 'DELETE' }).catch(() => undefined); return; }
    picked.set({ ...picked.get(), files: picked.get().files.filter((f) => !files.includes(f)) }); // some may have been added meanwhile
    now.set({ step: 'start' });
    opened.set({ file: done, isNew: true });
  } catch (e) {
    if (mine.signal.aborted || isAbort(e)) return;
    const said = e instanceof ApiProblem;
    now.set({ step: 'failed', message: said ? e.message : 'The upload stopped. Check your internet.', code: said ? e.code : '' });
  } finally {
    if (stop === mine) window.removeEventListener('beforeunload', hold);
    void awake?.release().catch(() => undefined);
  }
}
/** Stops the upload and throws it away. What was chosen stays. Also puts a refusal away. */
export function cancel() {
  stop?.abort(); stop = null;
  window.removeEventListener('beforeunload', hold);
  now.set({ step: 'start' });
}
