/**
 * What somebody sees who was invited to files. They need no account. The link alone shows nothing: a code goes to the
 * address that was invited, and only when they ask for it.
 */
import { Download, LoaderCircle, MailX, ShieldCheck } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { API_BASE_URL } from '../apiConfig';
import { ApiProblem, api } from '../api/client';
import { exactly } from '../share/mine';
import { CodeStep } from '../share/parts';
import { Report } from '../share/ReportForm';
import { FileIcon } from '../workspace/fileVisuals';
import { size } from '../workspace/plan';
import { usePageTitle } from '../workspace/usePageTitle';
import '../Styles/share.css';
import '../Styles/transfers.css';

type Got = { id: string; name: string; size: number; checked: number; left: number; going: boolean };
type View = { state: 'open'; until: number; now: number; from: string; expires: number; limit: number; files: Got[] };
type State = { at: 'loading' | 'code' | 'ended' | 'down' } | { at: 'off'; say: string } | { at: 'open'; view: View; /** When the quarter of an hour is over, by this device's clock. */ shuts: number };

const KEY = 'mysms.open';
const saved = { get: () => { try { return sessionStorage.getItem(KEY) ?? ''; } catch { return ''; } }, set: (id: string) => { try { if (id) sessionStorage.setItem(KEY, id); else sessionStorage.removeItem(KEY); } catch { /* it lasts until the page is left */ } } };
const ended = (e: unknown) => e instanceof ApiProblem && (e.status === 410 || e.status === 404 || e.status === 400);

export default function OpenPage() {
  usePageTitle('Files for you');
  const { hash, pathname } = useLocation();
  const { old } = useParams(); // from when the secret was part of the address
  const navigate = useNavigate();
  const [now, setNow] = useState<State>({ at: 'loading' });
  const [id, setId] = useState('');
  /** Only for a report about a link that does not open any more. */
  const link = useRef('');
  const wrong = useCallback((e: unknown) => {
    if (ended(e)) { saved.set(''); setNow({ at: 'ended' }); } else if (e instanceof ApiProblem && (e.code === 'service_off' || e.status === 429)) setNow({ at: 'off', say: e.message }); else setNow({ at: 'down' });
  }, []);
  const see = useCallback((v: View | { state: 'code' }) => setNow(v.state === 'open' ? { at: 'open', view: v, shuts: Date.now() + v.until - v.now } : { at: 'code' }), []);
  const look = useCallback(async (which: string) => see(await api<View | { state: 'code' }>(`/open/${which}`)), [see]);
  const visits = useRef(0);
  useEffect(() => {
    const token = hash.slice(1);
    if (!token && link.current) return; // it was just taken out of the address, and the visit is under way
    visits.current += 1; const mine = visits.current;
    const last = () => mine === visits.current; // the same tab may be sent to another link meanwhile
    const failed = (e: unknown) => { if (last()) wrong(e); };
    if (token) {
      // The secret leaves the address bar and the history before anything else happens.
      link.current = token; navigate(pathname, { replace: true }); setNow({ at: 'loading' });
      api<{ id: string }>('/open', { method: 'POST', json: { token } }).then((made) => { saved.set(made.id); if (last()) { setId(made.id); setNow({ at: 'code' }); } }).catch(failed);
      return;
    }
    const before = old ? '' : saved.get();
    if (!before) { setNow({ at: 'ended' }); return; }
    setId(before); look(before).catch(failed);
  }, [hash, pathname, old, look, wrong, navigate]);
  // After a quarter of an hour a fresh code is needed. What is being downloaded goes on.
  const shuts = now.at === 'open' ? now.shuts : 0;
  useEffect(() => {
    if (!shuts) return undefined;
    const timer = window.setTimeout(() => setNow({ at: 'code' }), Math.max(0, shuts - Date.now()));
    return () => window.clearTimeout(timer);
  }, [shuts]);

  return (
    <main className="ws sh is-gift" aria-busy={now.at === 'loading'}>
      <div className="sh-stage is-small">
        {now.at === 'loading' && <div className="route-loading" role="status"><span className="route-spin" aria-hidden="true" />Loading…</div>}
        {now.at === 'code' && (
          <section className="sh-card sh-hi"><Parcel /><h1>Files for you</h1><p>To open them, get a code at the email address that was invited.</p>
            <CodeStep key={id} path={`/open/${id}/code`} yes="Open" onGone={(e) => { if (!ended(e)) return false; wrong(e); return true; }} check={async (code) => see(await api<View>(`/open/${id}/verify`, { method: 'POST', json: { code } }))} />
          </section>
        )}
        {now.at === 'open' && <Opened id={id} view={now.view} shuts={now.shuts} see={see} wrong={wrong} />}
        {now.at === 'ended' && <section className="sh-card sh-hi"><h1>These files are not available</h1><p>The link may have ended, or a newer one was sent. Ask the sender for a new link.</p></section>}
        {now.at === 'off' && <section className="sh-card sh-hi"><h1>Not right now</h1><p>{now.say}</p></section>}
        {now.at === 'down' && <section className="sh-card sh-hi"><h1>This page did not open</h1><p>Check your internet.</p><button type="button" className="sh-main" onClick={() => window.location.reload()}>Try again</button></section>}
        {now.at !== 'loading' && <Report key={now.at === 'ended' || now.at === 'off' || now.at === 'down' ? 'all' : id} {...(id && (now.at === 'code' || now.at === 'open') ? { path: `/open/${id}/report` } : { path: '/reports', link: link.current })} />}
        {id && (now.at === 'code' || now.at === 'open') && <Refuse id={id} />}
      </div>
    </main>
  );
}

const Parcel = () => <span className="op-mark"><ShieldCheck size={30} strokeWidth={1.6} aria-hidden="true" /></span>;

function Opened({ id, view, shuts, see, wrong }: { id: string; view: View; shuts: number; see: (v: View | { state: 'code' }) => void; wrong: (e: unknown) => void }) {
  const [busy, setBusy] = useState('');
  const [says, setSays] = useState<{ file: string; text: string; bad?: boolean } | null>(null);
  const get = async (f: Got) => {
    setBusy(f.id); setSays(null);
    try {
      // Looked at again first, so that a problem is said here and not in a file that is none.
      const v = await api<View | { state: 'code' }>(`/open/${id}`);
      see(v);
      const file = v.state === 'open' ? v.files.find((x) => x.id === f.id) : undefined;
      if (v.state === 'open' && file && (file.left || file.going)) {
        const a = document.createElement('a');
        a.href = `${API_BASE_URL}/open/${id}/files/${f.id}`; a.download = f.name; a.rel = 'noreferrer';
        document.body.append(a); a.click(); a.remove();
        setSays({ file: f.id, text: 'Your browser is downloading it.' });
        window.setTimeout(() => { api<View | { state: 'code' }>(`/open/${id}`).then(see, () => undefined); }, 2500);
      } else if (v.state === 'open') setSays({ file: f.id, text: 'You have no downloads left for this file. Ask the sender to share it again.', bad: true });
    } catch (e) { if (ended(e) || (e instanceof ApiProblem && e.code === 'service_off')) wrong(e); else setSays({ file: f.id, text: 'Check your internet and try again.', bad: true }); }
    setBusy('');
  };
  return (
    <section className="sh-card op">
      <h1>{view.files.length === 1 ? 'A file for you' : `${view.files.length} files for you`}</h1>
      <p>From <b>{view.from}</b></p>
      <ul>
        {view.files.map((f) => (
          <li key={f.id}>
            <div className="sh-file">
              <span className="sh-kind"><FileIcon name={f.name} size={22} /></span>
              <span className="sh-about"><b title={f.name}>{f.name}</b><small>{size(f.size)} · <span className="op-ok">No malware detected</span></small></span>
            </div>
            <button type="button" className="sh-main" disabled={busy === f.id || (!f.left && !f.going)} onClick={() => { void get(f); }}>{busy === f.id ? <LoaderCircle className="tw-spin" size={18} aria-hidden="true" /> : <Download size={18} strokeWidth={2.2} aria-hidden="true" />}Download<span className="visually-hidden"> {f.name}</span></button>
            <p className={`op-left${says?.file === f.id && says.bad ? ' is-bad' : ''}`} role={says?.file === f.id ? 'status' : undefined}>{says?.file === f.id ? says.text : f.left ? `${f.left} download${f.left === 1 ? '' : 's'} left` : f.going ? 'You can go on with the download you started' : 'No downloads left'}</p>
          </li>
        ))}
      </ul>
      <p className="op-foot">Available until {exactly(view.expires)}. This page asks for a new code after {new Date(shuts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}.</p>
      <p className="op-foot">We checked each file for known malware. Only open files from people you trust.</p>
    </section>
  );
}

/** Somebody who did not ask for these emails can stop them, without an account and without opening anything. */
function Refuse({ id }: { id: string }) {
  const [at, setAt] = useState<'shut' | 'open' | 'done'>('shut');
  const [error, setError] = useState('');
  const stop = async (who: 'sender' | 'everybody' | 'nobody') => {
    setError('');
    try { await api(`/open/${id}/refuse`, { method: 'POST', json: { who } }); setAt(who === 'nobody' ? 'shut' : 'done'); } catch (e) { setError(e instanceof ApiProblem ? e.message : 'Check your internet and try again.'); }
  };
  if (at === 'shut') return <button type="button" className="sh-report is-low" onClick={() => setAt('open')}><MailX size={14} strokeWidth={1.8} aria-hidden="true" />Stop these emails</button>;
  if (at === 'done') return <p className="sh-report is-low" role="status">You will get no more of these. <button type="button" className="sh-text" onClick={() => { void stop('nobody'); }}>Undo</button></p>;
  return (
    <section className="sh-card op-stop" aria-label="Stop these emails">
      <p>Stop invitations from</p>
      <div><button type="button" className="ws-ghost" onClick={() => { void stop('sender'); }}>This sender</button><button type="button" className="ws-ghost" onClick={() => { void stop('everybody'); }}>Everybody</button><button type="button" className="sh-text" onClick={() => setAt('shut')}>Cancel</button></div>
      {error && <p className="sh-err" role="alert">{error}</p>}
    </section>
  );
}
