/**
 * Sends files that will be shared. They go up as they are, each in parts, into private storage where they wait for
 * their check; the server decides everything that follows. It carries on when another page of the app is opened, and
 * after a break the server tells which parts it has, so only what is missing is sent.
 */
import { useSyncExternalStore } from 'react';
import { ApiProblem, api, isAbort, onSignedOut, retry, store, type SharingRules } from '../api/client';
import { size } from '../workspace/plan';
import { putTransfer, type Transfer } from './mine';
import { shrink } from './shrink';

type Picked = File & { path?: string };
/** Only what was changed. The rest is what the person prefers in Settings. */
export type Rules = { people: string[]; days?: number; limit?: number; notify?: boolean; early?: boolean; smaller?: boolean; agree?: boolean };
export type Sending =
  | { step: 'start' }
  | { step: 'sending'; files: File[]; name: string; total: number; part: number; /** Before anything is sent. */ getting?: 'smaller' | 'zip'; /** Seconds to go, once that can be told. */ left?: number; waiting?: boolean }
  | { step: 'failed'; message: string; code: string };

const now = store<Sending>({ step: 'start' });
export const useSending = () => useSyncExternalStore(now.subscribe, now.get);
const picked = store<{ files: Picked[]; rules: Rules }>({ files: [], rules: { people: [] } });
/** What was chosen and not sent yet. It stays while another page of the app is open. */
export const usePicked = () => useSyncExternalStore(picked.subscribe, picked.get);
/** The transfer whose details are open. */
const opened = store<{ id: string; /** It has just arrived. */ isNew?: boolean } | null>(null);
export const useOpened = () => useSyncExternalStore(opened.subscribe, opened.get);
export const show = (id: string | null) => opened.set(id ? { id } : null);

let stop: AbortController | null = null;
const JUNK = /^(\.DS_Store|Thumbs\.db|desktop\.ini)$/i;
const pathOf = (f: Picked) => f.path || f.webkitRelativePath || f.name;
const markOf = (f: Picked) => `${pathOf(f)}\n${f.size}\n${f.lastModified}`;
/** What went wrong may not be true any more after a change. */
const change = (next: { files: Picked[]; rules: Rules }) => { if (now.get().step === 'failed') now.set({ step: 'start' }); picked.set(next); };
/** Adds to what was chosen. The same file twice counts once. During an upload these wait for their turn. */
export function pick(more: File[]) {
  const { files, rules } = picked.get(); const have = new Set(files.map(markOf));
  const fresh = (more as Picked[]).filter((f) => !JUNK.test(f.name) && !have.has(markOf(f)) && have.add(markOf(f)));
  if (fresh.length) change({ files: [...files, ...fresh], rules });
}
export const unpick = (file: File) => change({ ...picked.get(), files: picked.get().files.filter((f) => f !== file) });
export const setRules = (rules: Partial<Rules>) => change({ ...picked.get(), rules: { ...picked.get().rules, ...rules } });

/** Dropped files, and everything inside dropped folders. */
export async function dropped(data: DataTransfer): Promise<File[]> {
  const all: Picked[] = [];
  const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
    if (entry.isFile) {
      const f: Picked = await new Promise<File>((ok, no) => { (entry as FileSystemFileEntry).file(ok, no); });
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

const extOf = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase() ?? '';
/** More files than the server takes at once become one ZIP. */
export const becomesZip = (files: File[], rules: SharingRules) => files.length > rules.files;
/** Why these cannot be sent, said before anything is uploaded. The server and the scanner look again. */
export function problemWith(files: File[], rules: SharingRules): string {
  const allowed = new Set(Object.values(rules.kinds).flat());
  const odd = files.find((f) => !allowed.has(extOf(f.name)));
  if (odd) return `“${odd.name}” can’t be shared. Documents, photos, sound, video and ZIP files can.`;
  const empty = files.find((f) => !f.size);
  if (empty) return `“${empty.name}” is empty.`;
  const zip = becomesZip(files, rules);
  if (zip && files.some((f) => extOf(f.name) === 'zip')) return `More than ${rules.files} files become one ZIP, and a ZIP can’t be inside another. Share the ZIP by itself.`;
  const total = files.reduce((n, f) => n + f.size, 0);
  const large = zip ? total > rules.fileBytes : files.find((f) => f.size > rules.fileBytes);
  if (large) return `${large === true ? 'Together these become one ZIP, which' : `“${large.name}” is too large. A file`} can be up to ${size(rules.fileBytes)}. That is the most we can check for malware.`;
  return total > rules.transferBytes ? `Together the files can be up to ${size(rules.transferBytes)}.` : '';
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
      if (answered && (e.status < 500 || e.code === 'service_off' || n >= 7)) throw e;
      if (!answered) waiting(true);
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); window.removeEventListener('online', done); signal.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, Math.min(10_000, 500 * 2 ** n));
        window.addEventListener('online', done); signal.addEventListener('abort', done);
      });
    }
  }
}

/** Made smaller on this device, only when somebody asked for that. */
async function smaller(files: Picked[], tell: (part: number) => void, signal: AbortSignal): Promise<Picked[]> {
  const total = files.reduce((n, f) => n + f.size, 0);
  const out: Picked[] = []; let before = 0;
  for (const f of files) {
    const s = await shrink(f, (part) => tell((before + f.size * Math.min(1, part)) / total), signal);
    const [blob] = await Promise.all([s.data instanceof Blob ? s.data : new Response(s.data).blob(), s.done]).catch(() => { signal.throwIfAborted(); return [f]; });
    const made: Picked = blob === f ? f : Object.assign(new File([blob], s.name, { lastModified: f.lastModified }), { path: pathOf(f).replace(/[^/]*$/, '') + s.name });
    out.push(made); before += f.size; tell(before / total);
  }
  return out;
}
async function zipped(files: Picked[], tell: (part: number) => void, signal: AbortSignal): Promise<Picked> {
  const { BlobReader, BlobWriter, ZipWriter } = await import('@zip.js/zip.js');
  const zip = new ZipWriter(new BlobWriter('application/zip'));
  const total = files.reduce((n, f) => n + f.size, 0); const used = new Set<string>(); let before = 0;
  for (const f of files) {
    let to = pathOf(f);
    for (let n = 2; used.has(to.toLowerCase()); n += 1) to = to.replace(/( \(\d+\))?(\.[^./]+)?$/, ` (${n})$2`);
    used.add(to.toLowerCase());
    await zip.add(to, new BlobReader(f), { lastModDate: new Date(f.lastModified), signal, onprogress: async (n: number) => { tell((before + n) / total); } });
    before += f.size;
  }
  const top = pathOf(files[0]).includes('/') && pathOf(files[0]).split('/')[0];
  const name = `${top && files.every((f) => pathOf(f).startsWith(`${top}/`)) ? top : `${files.length} files`}.zip`;
  return new File([await zip.close()], name, { lastModified: Math.max(...files.map((f) => f.lastModified)) });
}

/** Cancelled. Had it arrived already, it is stopped instead, so that nobody is invited. */
const giveUp = (id: string) => api(`/transfers/${id}`, { method: 'DELETE' }).catch(() => api(`/transfers/${id}/stop`, { method: 'POST' })).catch(() => undefined);

type Upload = { id: string; partSize: number; parts: Array<[number, string]> };
async function work(chosen: Picked[], rules: Rules, limits: SharingRules, signal: AbortSignal): Promise<Transfer> {
  const name = nameFor(chosen);
  let state: Omit<Extract<Sending, { step: 'sending' }>, 'step'> = { files: chosen, name, total: chosen.reduce((n, f) => n + f.size, 0), part: 0 };
  const say = (more: Partial<typeof state>) => { if (signal.aborted) return; state = { ...state, ...more }; now.set({ step: 'sending', ...state }); };
  let files = chosen;
  if (rules.smaller) { say({ getting: 'smaller' }); files = await smaller(files, (part) => say({ part }), signal); }
  if (becomesZip(files, limits)) { say({ getting: 'zip', part: 0 }); files = [await zipped(files, (part) => say({ part }), signal)]; }
  const total = files.reduce((n, f) => n + f.size, 0);
  say({ total, part: 0, getting: undefined });

  const wishes = { people: rules.people, days: rules.days, limit: rules.limit, notify: rules.notify, early: rules.early, agree: rules.agree };
  // For somebody else, or with other rules, it is another transfer, and it starts anew.
  const key = `mysms.share.${await digest(new TextEncoder().encode(JSON.stringify([files.map((f) => [f.name, f.size, f.lastModified]), wishes])))}`;
  let id = remember.get(key) ?? '';
  let uploads: Upload[] = [];
  if (id) {
    try {
      const got = await api<Transfer & { uploads?: Upload[] }>(`/transfers/${id}`, { signal });
      if (got.uploads && !got.ended) uploads = got.uploads;
      else { remember.drop(key); if (!got.ended) return got; id = ''; } // it had arrived; only the answer was lost
    } catch (e) { if (!(e instanceof ApiProblem) || e.status !== 404) throw e; remember.drop(key); id = ''; }
  }
  if (!id) {
    const made = await retry(() => api<{ id: string; files: Upload[] }>('/transfers', { method: 'POST', json: { files: files.map((f) => ({ name: f.name, size: f.size })), ...wishes }, signal }, 'The upload could not start.'), signal, 3);
    id = made.id; uploads = made.files;
    remember.set(key, id);
  }

  // What was sent before does not count for the time it takes.
  let done = 0; let skipped = 0; const began = performance.now();
  const sent = (bytes: number, isNew: boolean) => {
    done += bytes; if (!isNew) skipped += bytes;
    const spent = (performance.now() - began) / 1000; const did = done - skipped;
    say({ part: Math.min(0.99, done / total), ...(spent > 2 && did ? { left: (spent / did) * (total - done) } : {}) });
  };
  const jobs = files.flatMap((file, i) => Array.from({ length: Math.ceil(file.size / uploads[i].partSize) }, (_, n) => ({ file, up: uploads[i], n: n + 1 })));
  let next = 0;
  const waiting = (on: boolean) => say({ waiting: on });
  const halt = new AbortController(); // one that fails for good stops the others
  const both = 'any' in AbortSignal ? AbortSignal.any([signal, halt.signal]) : signal;
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (next < jobs.length && !halt.signal.aborted) {
        const { file, up, n } = jobs[next]; next += 1;
        const blob = file.slice((n - 1) * up.partSize, n * up.partSize);
        const mark = await digest(await blob.arrayBuffer());
        const have = up.parts.some(([k, d]) => k === n && d === mark);
        if (!have) await patient((s) => api(`/transfers/${id}/files/${up.id}/parts/${n}`, { method: 'PUT', body: blob, headers: { 'X-Part-Digest': mark }, signal: s }, 'Part of the file did not upload.'), both, waiting);
        sent(blob.size, !have);
      }
    })).catch((e) => { halt.abort(); throw e; });
    const out = await patient((s) => api<Transfer>(`/transfers/${id}/complete`, { method: 'POST', signal: s }, 'The upload could not finish.'), signal, waiting);
    remember.drop(key);
    return out;
  } catch (e) {
    if (signal.aborted) { remember.drop(key); void giveUp(id); }
    if (e instanceof ApiProblem && ['mismatch', 'ended', 'not_found'].includes(e.code)) remember.drop(key); // it starts over
    throw e;
  }
}
const nameFor = (files: File[]) => (files.length === 1 ? files[0].name : `${files.length} files`);

/** Ask before the page is closed while something is being sent. */
const hold = (e: BeforeUnloadEvent) => { e.preventDefault(); };
type Lock = { release: () => Promise<void> };

/** Sends what was chosen. Who it is for is invited by the server, once every file was checked. */
export async function send(limits: SharingRules): Promise<void> {
  const { files, rules } = picked.get();
  if (!files.length || now.get().step === 'sending') return;
  const mine = new AbortController();
  stop = mine;
  now.set({ step: 'sending', files, name: nameFor(files), total: files.reduce((n, f) => n + f.size, 0), part: 0 });
  window.addEventListener('beforeunload', hold);
  const awake = await (navigator as { wakeLock?: { request: (kind: 'screen') => Promise<Lock> } }).wakeLock?.request('screen').catch(() => null);
  try {
    const done = await work(files, rules, limits, mine.signal);
    if (mine.signal.aborted) { void giveUp(done.id); return; }
    // Some files may have been added meanwhile. Who the next ones are for is asked again.
    picked.set({ files: picked.get().files.filter((f) => !files.includes(f)), rules: { people: [] } });
    now.set({ step: 'start' });
    putTransfer(done);
    opened.set({ id: done.id, isNew: true });
  } catch (e) {
    if (mine.signal.aborted || isAbort(e)) return;
    const said = e instanceof ApiProblem;
    const about = said && typeof e.data.name === 'string' ? `“${e.data.name}”: ` : '';
    now.set({ step: 'failed', message: said ? about + e.message : 'The upload stopped. Check your internet.', code: said ? e.code : '' });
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
// The next person on this device must not see whose files these were, or who they were for.
onSignedOut(() => { if (opened.get()) opened.set(null); if (now.get().step !== 'start') cancel(); if (picked.get().files.length || picked.get().rules.people.length) picked.set({ files: [], rules: { people: [] } }); });
