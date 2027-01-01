/** Send a file with a link. One thing at a time: choose, upload, share. */
import { ChevronDown, Clock, CloudUpload, FolderOpen, LockKeyhole, Share, Trash2, X, type LucideIcon } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useConfig } from '../api/client';
import { Bar, CopyLine, DropArea, FileRow, ZipIcon, secondsLeft, timeLeft } from '../share/parts';
import { again, reset, send, show, useSending, type Shared } from '../share/send';
import { say, withNext } from '../workspace/account';
import { size } from '../workspace/plan';
import { usePageTitle } from '../workspace/usePageTitle';
import '../Styles/share.css';

const Close = () => <button type="button" className="sh-ic" aria-label="Close" onClick={reset}><X size={20} strokeWidth={1.8} /></button>;

export default function SharePage() {
  usePageTitle('Share files', 'Send a file of any kind with a link that ends by itself.');
  const config = useConfig();
  const now = useSending();
  const [mine, setMine] = useState<Shared[] | null>(null); // null until we know
  const list = useRef<HTMLElement>(null);
  const signedIn = Boolean(config?.user);
  const load = useCallback(() => { if (signedIn) void api<{ files: Shared[] }>('/transfers').then((r) => setMine(r.files), () => undefined); }, [signedIn]);
  const shown = now.step === 'done' ? `${now.file.id} ${now.file.link ?? ''}` : now.step; // a new link changes the list too
  useEffect(load, [load, shown]);

  if (config === undefined) return <main className="ws sh" aria-busy="true" />;
  if (!config?.sharing) return <main className="ws sh"><div className="sh-stage sh-card sh-hi"><h1>Sharing files is off right now</h1><p>Please check back soon.</p></div></main>;
  return (
    <main className={`ws sh${signedIn ? ' has-list' : ''}`}>
      <h1 className="visually-hidden">Share files</h1>
      <div className="sh-stage">
        {now.step === 'start' && (signedIn
          ? <DropArea text="Click or drop any file here" tap="Tap to add any file" onFiles={(files) => { void send(files); }} />
          : <Link className="sh-drop" to={withNext('/signin', '/share')}><CloudUpload size={64} strokeWidth={1.3} aria-hidden="true" /><strong>Sign in to share files</strong></Link>)}

        {now.step === 'sending' && (
          <section className="sh-card">
            <FileRow icon={<ZipIcon />} name={now.name} small={size(now.total)}><Close /></FileRow>
            <div className="sh-going"><Bar part={now.part} label="Uploading" /><div className="sh-meta"><span>{Math.floor(now.part * 100)}%</span><span>{now.waiting ? 'Waiting for the internet' : now.left ? secondsLeft(now.left) : ''}</span></div></div>
          </section>
        )}
        {now.step === 'failed' && (
          <section className="sh-card">
            <FileRow icon={<ZipIcon />} name={now.name} small={size(now.total)}><Close /></FileRow>
            <p className="sh-err" role="alert">{now.message}</p>
            {now.code === 'plan_size' ? <Link className="sh-main" to="/pricing" onClick={reset}>See plans</Link>
              : now.code === 'share_full' ? <button type="button" className="sh-main" onClick={() => { reset(); list.current?.scrollIntoView({ block: 'nearest' }); list.current?.focus(); }}>Your files</button>
                : now.code !== 'too_large' && <button type="button" className="sh-main" onClick={() => { void again(); }}>Try again</button>}
          </section>
        )}
        {now.step === 'done' && <Done key={now.file.id} file={now.file} />}
      </div>
      {signedIn && (
        <section ref={list} className="sh-list" aria-labelledby="sh-list" tabIndex={-1}>
          <h2 id="sh-list">Your files</h2>
          {mine?.length === 0 && <p className="sh-none"><FolderOpen size={46} strokeWidth={1.2} aria-hidden="true" />Empty</p>}
          {mine && mine.length > 0 && <ul>{mine.map((f) => <Mine key={f.id} file={f} onOpen={() => show(f)} onGone={() => { if (now.step === 'done' && now.file.id === f.id) reset(); load(); }} />)}</ul>}
        </section>
      )}
    </main>
  );
}

/** One of their files. Deleting asks first: the link stops working for everybody at once. */
function Mine({ file, onOpen, onGone }: { file: Shared; onOpen: () => void; onGone: () => void }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!sure) return undefined;
    const timer = window.setTimeout(() => setSure(false), 5000);
    return () => window.clearTimeout(timer);
  }, [sure]);
  const remove = async () => {
    if (!sure) { setSure(true); return; }
    setBusy(true);
    try { await api(`/transfers/${file.id}`, { method: 'DELETE' }); onGone(); } catch { setBusy(false); setSure(false); }
  };
  return (
    <li className="sh-file">
      <button type="button" className="sh-open" disabled={file.status === 'stopped'} onClick={onOpen}>
        <ZipIcon width={34} />
        <span className="sh-about"><b>{file.name}</b><small>{size(file.size)} · {file.status === 'stopped' ? 'Stopped after a report' : file.link ? timeLeft(file.expires) : 'No link yet'}</small></span>
      </button>
      <button type="button" className={sure ? 'sh-sure' : 'sh-ic'} disabled={busy} aria-label={`Delete ${file.name}`} onClick={() => { void remove(); }}>{sure ? 'Delete' : <Trash2 size={18} strokeWidth={1.8} />}</button>
    </li>
  );
}

const Pick = ({ id, Icon, label, value, onChange, options }: { id: string; Icon: LucideIcon; label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]> }) => (
  <div className="sh-rule">
    <Icon size={18} strokeWidth={1.8} aria-hidden="true" /><label htmlFor={id}>{label}</label>
    <span className="sh-pick"><select id={id} value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select><ChevronDown size={15} strokeWidth={2.2} aria-hidden="true" /></span>
  </div>
);

/** The file is in. Share shows the two choices, and then the link. */
function Done({ file }: { file: Shared }) {
  const [asking, setAsking] = useState(false);
  const [days, setDays] = useState('7');
  const [code, setCode] = useState('yes');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { show(await api<Shared>(`/transfers/${file.id}/link`, { method: 'POST', json: { days: Number(days), code: code === 'yes' } })); setAsking(false); } catch (x) { setError(say(x)); }
    setBusy(false);
  };
  const smaller = file.size < file.was * 0.97;
  return (
    <section className="sh-card">
      <FileRow icon={<ZipIcon done />} name={file.name} small={smaller ? <>{size(file.was)} → <i>{size(file.size)}</i></> : size(file.size)}><Close /></FileRow>
      {asking ? (
        <form className="sh-in" onSubmit={(e) => { void create(e); }}>
          <div className="sh-rules">
            <Pick id="sh-days" Icon={Clock} label="Link ends after" value={days} onChange={setDays} options={[['1', '1 day'], ['7', '1 week'], ['30', '1 month']]} />
            <Pick id="sh-code" Icon={LockKeyhole} label="Ask for a code" value={code} onChange={setCode} options={[['yes', 'Yes'], ['no', 'No']]} />
          </div>
          <button className="sh-main" disabled={busy}>Create link</button>
          {error && <p className="sh-err" role="alert">{error}</p>}
        </form>
      ) : file.link ? (
        <div className="sh-in">
          <a className="sh-look" href={file.link} target="_blank" rel="noopener noreferrer">
            <img src="/share-preview.png" alt="" width={1200} height={630} />
            <div><b>{file.code ? 'A file for you' : file.name}</b><small>{timeLeft(file.expires)}</small></div>
          </a>
          <CopyLine text={file.link} what="link" />
          {file.code && <CopyLine text={file.code} what="code" code />}
          {'share' in navigator && <button type="button" className="sh-main" onClick={() => { void navigator.share({ title: 'A file for you', url: file.link }).catch(() => undefined); }}><Share size={18} strokeWidth={2.2} aria-hidden="true" />Send</button>}
        </div>
      ) : <button type="button" className="sh-main" onClick={() => setAsking(true)}><Share size={18} strokeWidth={2.2} aria-hidden="true" />Share</button>}
    </section>
  );
}
