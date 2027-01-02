/** What the sections of the admin panel have in common. */
import { Loader2 } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { say } from '../workspace/account';

export function Loading() { return <div className="adm-load" role="status"><Loader2 className="adm-spin" size={18} aria-hidden /> Loading…</div>; }
/** A friendly message, with a nudge to sign in again when the server asks for a fresh session. */
export function Problem({ e, back = '/settings' }: { e: unknown; back?: string }) {
  const again = (e as { code?: string })?.code === 'reauth';
  return <p className="ws-notice" role="alert">{say(e)}{again && <> <a href={`/signin?next=${encodeURIComponent(back)}`}>Sign in again</a>.</>}</p>;
}

/** Loads a section's data and re-loads on demand. */
export function useLoad<T>(fetcher: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    fetcher().then((d) => { if (live) setData(d); }).catch((e) => { if (live) setError(e); });
    return () => { live = false; };
  }, [nonce, fetcher]);
  return { data, error, reload };
}
