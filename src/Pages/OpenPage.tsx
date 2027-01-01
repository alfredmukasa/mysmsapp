/** What somebody sees who was given a link to a file. They need no account. */
import { Download, Flag } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { API_BASE_URL } from '../apiConfig';
import { ApiProblem, api } from '../api/client';
import { ZipIcon, timeLeft } from '../share/parts';
import { size } from '../workspace/plan';
import { usePageTitle } from '../workspace/usePageTitle';
import '../Styles/share.css';

type Got = { name: string; size: number; expires: number; url: string };
type State = { at: 'loading' } | { at: 'code'; expires: number } | { at: 'file'; file: Got } | { at: 'ended' } | { at: 'down' };
const why = (e: unknown): State => ({ at: e instanceof ApiProblem && (e.status === 410 || e.status === 404) ? 'ended' : 'down' });

export default function OpenPage() {
  const { id = '' } = useParams();
  usePageTitle('A file for you');
  const [now, setNow] = useState<State>({ at: 'loading' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const ask = (code: string) => api<Got>(`/open/${id}`, { method: 'POST', json: { code } });
  useEffect(() => {
    let gone = false;
    const set = (s: State) => { if (!gone) setNow(s); };
    (async () => {
      const info = await api<{ needsCode: boolean; expires: number }>(`/open/${id}`);
      set(info.needsCode ? { at: 'code', expires: info.expires } : { at: 'file', file: await api<Got>(`/open/${id}`, { method: 'POST', json: {} }) });
    })().catch((e) => set(why(e)));
    return () => { gone = true; };
  }, [id]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { setNow({ at: 'file', file: await ask(box.current!.value) }); } catch (x) {
      if (x instanceof ApiProblem && x.status === 410) setNow({ at: 'ended' });
      else { setError(x instanceof ApiProblem ? x.message : 'Check your internet and try again.'); box.current?.select(); }
    }
    setBusy(false);
  };
  return (
    <main className="ws sh is-gift" aria-busy={now.at === 'loading'}>
      <div className="sh-stage is-small">
        {now.at === 'code' && (
          <form className="sh-card sh-hi" onSubmit={(e) => { void submit(e); }}>
            <ZipIcon width={64} /><h1>A file for you</h1><p>{timeLeft(now.expires)}</p>
            <input ref={box} className="sh-codebox" aria-label="Code" placeholder="CODE" maxLength={12} autoComplete="off" autoCapitalize="characters" spellCheck={false} required autoFocus />
            <button className="sh-main" disabled={busy}>Open</button>
            {error && <p className="sh-err" role="alert">{error}</p>}
          </form>
        )}
        {now.at === 'file' && (
          <div className="sh-card sh-hi">
            <ZipIcon width={64} /><h1>{now.file.name}</h1><p>{size(now.file.size)} · {timeLeft(now.file.expires)}</p>
            <a className="sh-main" href={`${API_BASE_URL}${now.file.url.replace(/^\/api/, '')}`}><Download size={18} strokeWidth={2.2} aria-hidden="true" />Download</a>
          </div>
        )}
        {now.at === 'ended' && <div className="sh-card sh-hi"><h1>This link has ended</h1><p>Ask for a new one.</p></div>}
        {now.at === 'down' && <div className="sh-card sh-hi"><h1>This page did not open</h1><p>Try again in a moment.</p></div>}
        {(now.at === 'code' || now.at === 'file') && <Report id={id} />}
      </div>
    </main>
  );
}

function Report({ id }: { id: string }) {
  const [at, setAt] = useState<'shut' | 'open' | 'busy' | 'sent'>('shut');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAt('busy'); setError('');
    try { await api(`/open/${id}/report`, { method: 'POST', json: { reason } }); setAt('sent'); } catch (x) { setError(x instanceof ApiProblem ? x.message : 'Check your internet and try again.'); setAt('open'); }
  };
  if (at === 'sent') return <p className="sh-report" role="status">Thank you. We will look at it.</p>;
  if (at === 'shut') return <button type="button" className="sh-report" onClick={() => setAt('open')}><Flag size={14} strokeWidth={1.8} aria-hidden="true" />Report</button>;
  return (
    <form className="sh-card sh-why" onSubmit={(e) => { void submit(e); }}>
      <label htmlFor="sh-why">What is wrong with this file?</label>
      <textarea id="sh-why" rows={3} maxLength={300} required autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
      <button className="sh-main" disabled={at === 'busy'}>Send report</button>
      {error && <p className="sh-err" role="alert">{error}</p>}
    </form>
  );
}
