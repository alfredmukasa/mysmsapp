/** The finished files that are kept in somebody's account, for the folders beside each tool. */
import { useEffect, useSyncExternalStore } from 'react';
import { api, onSignedOut, store, useConfig } from './client';

export type KeptFile = { id: string; name: string; size: number; deletesAt: number; /** The tool that made it. */ by: string };
const kept = store<KeptFile[] | null>(null);
onSignedOut(() => kept.set(null));

let asked = 0;
export async function loadKept(): Promise<void> {
  asked += 1; const n = asked;
  try { const { files } = await api<{ files: KeptFile[] }>('/account/kept'); if (n === asked) kept.set(files); } catch { /* the folders stay as they were */ }
}
/** Only while a page shows the folders is there any need to ask again. */
let shown = 0;
export const keptChanged = () => { if (shown) void loadKept(); };

/** Null for people who are signed out, and until the answer is there. */
export function useKept(): KeptFile[] | null {
  const signedIn = Boolean(useConfig()?.user);
  useEffect(() => {
    if (!signedIn) return undefined;
    shown += 1; void loadKept();
    return () => { shown -= 1; };
  }, [signedIn]);
  const files = useSyncExternalStore(kept.subscribe, kept.get);
  return signedIn ? files : null;
}
