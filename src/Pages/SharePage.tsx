/** Send files with one link. What is being worked on is on the left, under the box. Finished files arrive on the right. */
import { ChevronDown, Clock, Link2, LockKeyhole, Share, SlidersHorizontal, Trash2, X } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useConfig } from '../api/client';
import { Bar, CopyLine, FileRow, ZipIcon, secondsLeft, timeLeft, useDropped } from '../share/parts';
import { Side } from '../workspace/Side';
import { YourFiles } from '../workspace/YourFiles';
import { bringBack, cancel, keepPicked, pick, send, setRules, show, unpick, useOpened, usePicked, useSending, type Rules, type Sending, type Shared } from '../share/send';
import { say, withNext } from '../workspace/account';
import { TapBox } from '../workspace/DropBox';
import { useTouch } from '../workspace/useDrop';
import { FileIcon } from '../workspace/fileVisuals';
import { size } from '../workspace/plan';
import { usePageTitle } from '../workspace/usePageTitle';
import '../Styles/share.css';

export default function SharePage() {
  usePageTitle('Share files', 'Create one link for all your files. It ends by itself.');
  const config = useConfig();
  const now = useSending();
  const { files, rules } = usePicked();
  const opened = useOpened();
  const touch = useTouch();
  const [mine, setMine] = useState<Shared[] | null>(null); // null until we know
  const list = useRef<HTMLElement>(null);
  const signedIn = Boolean(config?.user);
  const asked = useRef(0);
  const load = useCallback(() => { // an older answer that comes in later must not bring back what was deleted
    asked.current += 1; const n = asked.current;
    if (signedIn) void api<{ files: Shared[] }>('/transfers').then((r) => { if (n === asked.current) setMine(r.files); }, () => undefined);
  }, [signedIn]);
  useEffect(load, [load, opened?.file.id, opened?.file.link]); // a new link changes the list too
  useEffect(() => { void bringBack(); }, []);
  const over = useDropped((more) => { if (config?.sharing) pick(more); });
  const sent = now.step === 'sending' ? now.files : null;
  const left = useMemo(() => { const going = new Set(sent); return files.filter((f) => !going.has(f)); }, [files, sent]);

  if (config === undefined) return <main className="ws sh" aria-busy="true" />;
  if (!config?.sharing) return <main className="ws sh"><div className="sh-stage sh-card sh-hi"><h1>Sharing files is off right now</h1><p>Please check back soon.</p></div></main>;
  const open = signedIn ? opened?.file : undefined;
  const ready = !signedIn ? [] : !open ? mine : mine?.some((f) => f.id === open.id) ? mine.map((f) => (f.id === open.id ? open : f)) : [open, ...(mine ?? [])];
  const gone = (file: Shared) => { setMine((all) => all && all.filter((f) => f.id !== file.id)); if (opened?.file.id === file.id) show(null); if (now.step === 'failed') cancel(); load(); };
  return (
    <main className="ws sh is-page">
      <header className="sh-top"><h1>Share files</h1><p>Create one link for all your files.</p></header>
      <div className="sh-work">
        <TapBox art="share" small={Boolean(files.length || ready?.length)} over={over} onFiles={pick} title={touch ? 'Choose your files' : 'Drop files here'} hint={touch ? 'Any kind, from this device' : 'or choose from your device'} />
        {now.step === 'sending' && (
          <section className="sh-card" aria-label="Uploading">
            <FileRow icon={<ZipIcon />} name={now.name} small={size(now.total)}><button type="button" className="sh-ic" aria-label="Stop" title="Stop" onClick={cancel}><X size={20} strokeWidth={1.8} /></button></FileRow>
            <div className="sh-going"><Bar part={now.part} label="Uploading" /><div className="sh-meta"><span>{Math.floor(now.part * 100)}%</span><span>{now.waiting ? 'Waiting for the internet' : now.left ? secondsLeft(now.left) : ''}</span></div></div>
          </section>
        )}
        {left.length > 0 && <Chosen files={left} rules={rules} now={now} signedIn={signedIn} onList={() => { list.current?.scrollIntoView({ block: 'nearest' }); list.current?.focus(); }} />}
      </div>
      {!ready?.length ? <YourFiles without="share" /> : (
        <div className="sh-stack">
          <Side ref={list} title="Shared files" empty={false}>
            <ul>{ready.map((f) => <Mine key={f.id} file={f} open={f.id === open?.id} isNew={f.id === open?.id && opened?.isNew} onGone={() => gone(f)} />)}</ul>
          </Side>
          <YourFiles without="share" />
        </div>
      )}
    </main>
  );
}

/** More rows than this only make the page slow. All of them are sent. */
const MOST = 200;
/** What was chosen, and under it how to send it. During an upload these are the next ones. */
function Chosen({ files, rules, now, signedIn, onList }: { files: File[]; rules: Rules; now: Sending; signedIn: boolean; onList: () => void }) {
  const go = <><Link2 size={19} strokeWidth={2} aria-hidden="true" />{now.step === 'failed' ? 'Try again' : 'Create link'}</>;
  return (
    <div className="sh-in">
      <div className="sh-sum"><h2>{files.length === 1 ? '1 file' : `${files.length.toLocaleString('en')} files`}{now.step === 'sending' && ' next'}</h2><span>{size(files.reduce((n, f) => n + f.size, 0))} total</span></div>
      <ul className="sh-box sh-chosen">
        {files.slice(0, MOST).map((f: File & { path?: string }) => <One key={`${f.path ?? f.webkitRelativePath ?? ''}${f.name} ${f.size} ${f.lastModified}`} file={f} />)}
        {files.length > MOST && <li className="sh-more">and {(files.length - MOST).toLocaleString('en')} more</li>}
      </ul>
      {now.step !== 'sending' && (
        <>
          <Options rules={rules} set={setRules} />
          {now.step === 'failed' && <p className="sh-err" role="alert">{now.message}</p>}
          {!signedIn ? (
            <>
              <Link className="sh-main" to={withNext('/signin', '/share')} onClick={keepPicked}><Link2 size={19} strokeWidth={2} aria-hidden="true" />Sign in to create link</Link>
              <p className="sh-note">Your files stay on this device until you create the link.</p>
            </>
          ) : now.step === 'failed' && now.code === 'plan_size' ? <Link className="sh-main" to="/pricing">See plans</Link>
            : now.step === 'failed' && now.code === 'share_full' ? <button type="button" className="sh-main" onClick={onList}>Shared files</button>
              : !(now.step === 'failed' && now.code === 'too_large') && <button type="button" className="sh-main" onClick={() => { void send(); }}>{go}</button>}
        </>
      )}
    </div>
  );
}

/** One chosen file. A photo shows itself. */
function One({ file }: { file: File }) {
  const [look, setLook] = useState('');
  useEffect(() => {
    if (!/\.(jpe?g|png|gif|webp|avif|bmp|svg)$/i.test(file.name) || file.size > 25 * 1024 ** 2) return undefined;
    const url = URL.createObjectURL(file); setLook(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <li>
      <span className="sh-thumb">{look ? <img src={look} alt="" decoding="async" loading="lazy" onError={() => setLook('')} /> : <FileIcon name={file.name} size={27} />}</span>
      <b title={file.name}>{file.name}</b><span className="sh-size">{size(file.size)}</span>
      <button type="button" className="sh-ic" aria-label={`Remove ${file.name}`} onClick={() => unpick(file)}><X size={17} strokeWidth={1.9} /></button>
    </li>
  );
}

const DAYS: Array<[number, string]> = [[1, '1 day'], [7, '7 days'], [30, '30 days']];
/** How long the link lasts, and behind Link settings whether it asks for a code. */
function Options({ rules, set }: { rules: Rules; set: (change: Partial<Rules>) => void }) {
  const [open, setOpen] = useState(false);
  const id = React.useId();
  return (
    <div className="sh-box sh-opts">
      <div>
        <Clock size={19} strokeWidth={1.8} aria-hidden="true" /><label htmlFor={`${id}d`}>Link expires in</label>
        <span className="sh-pick"><select id={`${id}d`} value={rules.days} onChange={(e) => set({ days: Number(e.target.value) })}>{DAYS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select><ChevronDown size={15} strokeWidth={2.2} aria-hidden="true" /></span>
        <button type="button" className="sh-set" aria-expanded={open} aria-controls={`${id}c`} aria-label="Link settings" onClick={() => setOpen(!open)}><SlidersHorizontal size={18} strokeWidth={1.8} aria-hidden="true" /><span>Link settings</span></button>
      </div>
      <label id={`${id}c`} hidden={!open}><LockKeyhole size={19} strokeWidth={1.8} aria-hidden="true" />Ask for a code<input type="checkbox" role="switch" checked={rules.code} onChange={(e) => set({ code: e.target.checked })} /></label>
    </div>
  );
}

/** One of their files. Pressing it shows its link. Deleting asks first: the link stops working for everybody at once. */
function Mine({ file, open, isNew = false, onGone }: { file: Shared; open: boolean; isNew?: boolean; onGone: () => void }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!sure) return undefined;
    const timer = window.setTimeout(() => setSure(false), 5000);
    return () => window.clearTimeout(timer);
  }, [sure]);
  useEffect(() => { if (open) row.current?.scrollIntoView({ block: 'nearest' }); }, [open]);
  const remove = async () => {
    if (!sure) { setSure(true); return; }
    setBusy(true);
    try { await api(`/transfers/${file.id}`, { method: 'DELETE' }); onGone(); } catch { setBusy(false); setSure(false); }
  };
  const left = file.status === 'stopped' ? 'Stopped after a report' : file.link ? timeLeft(file.expires) : 'No link yet';
  return (
    <li ref={row} className={`${open ? 'is-open' : ''}${isNew ? ' is-new' : ''}`}>
      <div className="sh-file">
        <button type="button" className="sh-open" disabled={file.status === 'stopped'} aria-expanded={open} onClick={() => show(open ? null : file)}>
          <ZipIcon width={34} done={isNew} />
          <span className="sh-about"><b title={file.name}>{file.name}</b><small>{open && file.size < file.was * 0.97 ? <>{size(file.was)} → <i>{size(file.size)}</i></> : size(file.size)} · {left}</small></span>
        </button>
        <button type="button" className={sure ? 'sh-sure' : 'sh-ic'} disabled={busy} aria-label={`Delete ${file.name}`} onClick={() => { void remove(); }}>{sure ? 'Delete' : <Trash2 size={18} strokeWidth={1.8} />}</button>
      </div>
      {open && <LinkOf file={file} />}
    </li>
  );
}

/** The link of a finished file. One without a link gets it here. */
function LinkOf({ file }: { file: Shared }) {
  const [rules, set] = useState<Rules>({ days: 7, code: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const create = async () => {
    setBusy(true); setError('');
    try { show(await api<Shared>(`/transfers/${file.id}/link`, { method: 'POST', json: rules })); } catch (x) { setError(say(x)); }
    setBusy(false);
  };
  if (!file.link) {
    return (
      <div className="sh-link sh-in">
        <Options rules={rules} set={(change) => set({ ...rules, ...change })} />
        <button type="button" className="sh-main" disabled={busy} onClick={() => { void create(); }}><Link2 size={19} strokeWidth={2} aria-hidden="true" />Create link</button>
        {error && <p className="sh-err" role="alert">{error}</p>}
      </div>
    );
  }
  return (
    <div className="sh-link sh-in">
      <a className="sh-look" href={file.link} target="_blank" rel="noopener noreferrer">
        <img src="/share-preview.png" alt="" width={1200} height={630} />
        <div><b>{file.code ? 'A file for you' : file.name}</b><small>{timeLeft(file.expires)}</small></div>
      </a>
      <CopyLine text={file.link} what="link" />
      {file.code && <CopyLine text={file.code} what="code" code />}
      {'share' in navigator && <button type="button" className="sh-main" onClick={() => { void navigator.share({ title: 'A file for you', url: file.link }).catch(() => undefined); }}><Share size={18} strokeWidth={2.2} aria-hidden="true" />Send</button>}
    </div>
  );
}
