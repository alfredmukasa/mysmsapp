/** Puts finished files where the person chose on their account page: Cloud, or their Google Drive. */
import { useSyncExternalStore } from 'react';
import { ApiProblem, api, getConfig, retry, store, uploadFile } from './client';
import { keptChanged } from './kept';

export type Saving = { state: 'saving' | 'done' | 'failed'; text: string; full?: boolean } | null;
const now = store<Saving>(null);
export const useSaving = () => useSyncExternalStore(now.subscribe, now.get);
export const closeSaving = () => now.set(null);

const PLACE = { app: 'Cloud', drive: 'Google Drive' } as const;
let line: Promise<void> = Promise.resolve();
let waiting = 0;
let saved = 0;

async function send(to: keyof typeof PLACE, file: File, by: string) {
  if (to === 'app') { await uploadFile(file, 'keep', { by }); keptChanged(); return; }
  const { url } = await api<{ url: string }>('/connections/google-drive/upload', { method: 'POST', json: { name: file.name, size: file.size, by } });
  await retry(async () => { const r = await fetch(url, { method: 'PUT', body: file }); if (!r.ok) throw new ApiProblem('Google Drive did not accept the file. Try again.', r.status); });
}

/** Does nothing for people who are signed out, or who keep files on their device. `by` is the folder the files go into. */
export async function saveFinished(outputs: Array<{ name: string; blob: Blob }>, by: 'convert' | 'compress' | 'scan' | 'video' | 'transcript' | 'other'): Promise<void> {
  const to = (await getConfig())?.user?.saveTo;
  if (!to || to === 'device') return;
  const place = PLACE[to];
  if (!waiting) saved = 0;
  waiting += outputs.length;
  const say = () => now.set({ state: 'saving', text: waiting > 1 ? `Saving ${waiting} files to ${place}` : `Saving to ${place}` });
  say();
  for (const { name, blob } of outputs) {
    line = line.then(async () => {
      try {
        await send(to, new File([blob], name), by);
        saved += 1; waiting -= 1;
        if (waiting) say(); else if (now.get()?.state !== 'failed') now.set({ state: 'done', text: saved > 1 ? `${saved} files saved to ${place}` : `Saved to ${place}` });
      } catch (e) {
        waiting -= 1;
        now.set({ state: 'failed', full: e instanceof ApiProblem && e.code === 'storage_full', text: `${name} was not saved to ${place}. ${e instanceof ApiProblem ? e.message : 'The connection was lost.'} You can still download it here.` });
      }
    });
  }
  await line;
}
