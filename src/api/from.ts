/** Files from somewhere else than this device: a link, Google Drive, Dropbox or OneDrive. */
import { API_BASE_URL } from '../apiConfig';
import { api, problem } from './client';

export type Place = 'link' | 'google' | 'dropbox' | 'onedrive';
export type Entry = { id: string; name: string; size?: number };
export type Listing = { connected: boolean; folders: Entry[]; files: Entry[]; more?: string };

/** Fetches one file and tells how far it is, when that can be known. */
export async function fetchFile(path: string, init: RequestInit, tell: (part: number) => void, signal: AbortSignal, name = ''): Promise<File> {
  const r = await fetch(`${API_BASE_URL}${path}`, { ...init, signal });
  if (!r.ok || !r.body) throw await problem(r, 'The file did not come. Try again.');
  const all = Number(r.headers.get('content-length')) || 0;
  const parts: BlobPart[] = []; let got = 0;
  const reader = r.body.getReader();
  for (let p = await reader.read(); !p.done; p = await reader.read()) { parts.push(p.value); got += p.value.byteLength; if (all) tell(Math.min(1, got / all)); }
  return new File(parts, name || decodeURIComponent(r.headers.get('x-file-name') ?? '') || 'file');
}
export const fromLink = (url: string, tell: (part: number) => void, signal: AbortSignal) =>
  fetchFile('/from/link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) }, tell, signal);

export const listCloud = (place: Place, folder: string, more = '') => api<Listing>(`/from/${place}/files?${new URLSearchParams({ in: folder, more })}`);
export const pickedIn = (mark: string) => api<{ files: Entry[] | null }>(`/from/google/picked/${mark}`).then((r) => r.files);
export const pathOf = (place: Place, file: Entry, mark: string) => (place === 'google' ? `/from/google/picked/${mark}/${file.id}` : `/from/${place}/file?${new URLSearchParams({ id: file.id, name: file.name })}`);

/** The small window of the other site. It has to open during the press itself, or browsers block it. */
export function openWindow(place: Place, mark: string): void {
  const [w, h] = [Math.min(window.screen.availWidth, place === 'google' ? 980 : 620), Math.min(window.screen.availHeight, 720)];
  window.open(`${API_BASE_URL}/from/${place}/open?for=${mark}`, 'mysms-from', `popup,width=${w},height=${h},left=${Math.round((window.screen.availWidth - w) / 2)},top=${Math.round((window.screen.availHeight - h) / 3)}`);
}
/** Runs `done` when that window has finished, and `back` when somebody returns to this page without an answer. */
export function onWindow(mark: string, done: (ok: boolean) => void, back: () => void): () => void {
  const line = new BroadcastChannel('mysms.from');
  line.onmessage = (e: MessageEvent<{ mark?: string; ok?: boolean }>) => { if (e.data?.mark === mark) done(Boolean(e.data.ok)); };
  window.addEventListener('focus', back);
  return () => { line.close(); window.removeEventListener('focus', back); };
}
