/** The folders on the right of each tool: what is kept in somebody's account, and for how much longer. */
import { AlignLeft, ChevronLeft, Clock, Download, FoldVertical, Link2, Play, RefreshCw, ScanLine, Trash2, Ellipsis, type LucideIcon } from 'lucide-react';
import React, { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { API_BASE_URL } from '../apiConfig';
import { api, refreshConfig, useConfig } from '../api/client';
import { loadKept, useKept, type KeptFile } from '../api/kept';
import { timeLeft } from '../share/parts';
import { say, withNext } from './account';
import { FileIcon } from './fileVisuals';
import { Info } from './Info';
import { LookAt, canLook } from './Preview';
import { keptFor, size } from './plan';
import '../Styles/share.css';
import '../Styles/folders.css';

type FolderId = 'convert' | 'compress' | 'scan' | 'video' | 'transcript' | 'share' | 'other';
const FOLDERS: Array<{ id: FolderId; name: string; Icon: LucideIcon; color: string }> = [
  { id: 'convert', name: 'Converted', Icon: RefreshCw, color: '#3f86f2' },
  { id: 'compress', name: 'Compressed', Icon: FoldVertical, color: '#ee8a2c' },
  { id: 'scan', name: 'Scans', Icon: ScanLine, color: '#8e6cf0' },
  { id: 'video', name: 'Videos', Icon: Play, color: '#e4567f' },
  { id: 'transcript', name: 'Transcripts', Icon: AlignLeft, color: '#159aa8' },
  { id: 'share', name: 'Shared', Icon: Link2, color: '#1f9d66' },
  { id: 'other', name: 'Other', Icon: Ellipsis, color: '#7c8494' },
];

/** With sheets of paper in it while there is something inside. */
const FolderArt = ({ color, Icon, full }: { color: string; Icon: LucideIcon; full: boolean }) => (
  <span className={`yf-art${full ? '' : ' is-empty'}`} style={{ '--tone': color } as React.CSSProperties} aria-hidden="true">
    <svg viewBox="0 0 76 62">
      <path d="M4 14a5 5 0 0 1 5-5h18a5 5 0 0 1 3.6 1.5L35 15h32a5 5 0 0 1 5 5v32a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5Z" className="yf-back" />
      {full && <><rect x="15" y="9" width="40" height="34" rx="3" className="yf-paper" transform="rotate(-4 35 26)" /><rect x="20" y="12" width="40" height="34" rx="3" className="yf-paper" transform="rotate(3 40 29)" /></>}
      <path d="M4 26a5 5 0 0 1 5-5h58a5 5 0 0 1 5 5v27a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5Z" className="yf-front" />
      <path d="M9 24.2h58" className="yf-edge" />
    </svg>
    <Icon size={19} strokeWidth={2.3} />
  </span>
);

type Sent = { id: string; expires: number; link?: string };
const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;

/** `first` is the folder of this page. `only` shows no others, and `without` leaves one out that the page already shows. */
export function YourFiles({ first, only, without }: { first?: FolderId; only?: FolderId[]; without?: FolderId }) {
  const config = useConfig();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const kept = useKept();
  const [sent, setSent] = useState<Sent[]>([]);
  const [open, setOpen] = useState<FolderId | null>(null);
  const box = useRef<HTMLElement>(null);
  const [high, setHigh] = useState(0); // an open folder is as high as all of them were, so nothing below it moves
  const [problem, setProblem] = useState('');
  const [, setMinute] = useState(0);
  const user = config?.user;
  const sharing = Boolean(config?.sharing) && without !== 'share' && !only;
  const signedIn = Boolean(user);
  useEffect(() => {
    if (!sharing || !signedIn) { setSent([]); return undefined; }
    let gone = false;
    api<{ files: Sent[] }>('/transfers').then((r) => { if (!gone) setSent(r.files); }, () => undefined);
    return () => { gone = true; };
  }, [sharing, signedIn]);
  // The time that is left goes on, and what has run out goes away.
  useEffect(() => { const timer = window.setInterval(() => setMinute((n) => n + 1), 60_000); return () => window.clearInterval(timer); }, []);

  const now = Date.now();
  const inside = (id: FolderId) => (kept ?? []).filter((f) => f.deletesAt > now && (FOLDERS.some((x) => x.id === f.by) ? f.by : 'other') === id);
  const ends = (id: FolderId) => (id === 'share' ? sent.filter((s) => s.expires > now).map((s) => s.expires) : inside(id).map((f) => f.deletesAt));
  // These two are only there while they hold something, except on a page of their own.
  const quiet = (id: FolderId) => (id === 'other' || id === 'transcript') && !inside(id).length;
  const list = FOLDERS.filter((f) => (only ? only.includes(f.id) : f.id !== without && (f.id !== 'share' || sharing) && !quiet(f.id)))
    .sort((a, b) => Number(b.id === first) - Number(a.id === first));
  const any = list.some((f) => ends(f.id).length > 0);
  const shownFolder = open && FOLDERS.find((f) => f.id === open);
  const hours = config?.plan?.tiers?.[user?.tier ?? 'free']?.keepHours ?? 24;

  const keep = async (on: boolean) => {
    setProblem('');
    try { await api('/account/saving', { method: 'POST', json: { to: on ? 'app' : 'device' } }); await refreshConfig(); } catch (e) { setProblem(say(e)); }
  };
  return (
    <section ref={box} className={`sh-side yf${any || user ? '' : ' is-bare'}`} style={shownFolder ? { minHeight: high } : undefined} aria-label="Your files">
      <div className="sh-head">
        {shownFolder ? <button type="button" className="yf-up" onClick={() => setOpen(null)}><ChevronLeft size={19} aria-hidden="true" /><span>{shownFolder.name}</span></button> : <h2>Your files</h2>}
        <Info about="your files">A copy of each finished file can wait here for you, on every device you sign in on. After {keptFor(hours)} it is deleted.{hours < 720 && ' Larger plans keep files longer.'}</Info>
      </div>
      {shownFolder ? <Inside files={inside(shownFolder.id)} /> : (
        <ul className={`yf-grid${list.length > 4 ? ' is-three' : ''}`}>
          {list.map(({ id, name, Icon, color }) => {
            const until = ends(id);
            const body = <><FolderArt color={color} Icon={Icon} full={until.length > 0} /><b>{name}</b><small>{until.length ? files(until.length) : 'Empty'}</small>{until.length > 0 && <small className="yf-time"><Clock size={12} strokeWidth={2.2} aria-hidden="true" />{timeLeft(Math.min(...until))}</small>}</>;
            return <li key={id}>{until.length ? <button type="button" onClick={() => { if (id === 'share') navigate('/share'); else { setHigh(box.current?.offsetHeight ?? 0); setOpen(id); } }}>{body}</button> : <span>{body}</span>}</li>;
          })}
        </ul>
      )}
      {config?.signIn && !shownFolder && (
        <div className="yf-keep">
          {!user ? <p><Link to={withNext('/signin', pathname)}>Sign in</Link> to keep finished files here.</p>
            : user.saveTo === 'drive' ? <p>New files go to your Google Drive. <Link to="/account#saving">Change</Link></p>
              : <label><Clock size={17} strokeWidth={1.9} aria-hidden="true" /><span>Keep new files for {keptFor(hours)}</span><input type="checkbox" role="switch" checked={user.saveTo === 'app'} onChange={(e) => { void keep(e.target.checked); }} /></label>}
          {problem && <p className="sh-err" role="alert">{problem}</p>}
        </div>
      )}
    </section>
  );
}

/** What is in one folder. Pressing a name opens the file large, before anything is downloaded. */
function Inside({ files: list }: { files: KeptFile[] }) {
  const [look, setLook] = useState<KeptFile | null>(null);
  if (!list.length) return <p className="sh-none">Empty</p>;
  return (
    <>
      <ul className="yf-list">{list.map((f) => <One key={f.id} file={f} onLook={canLook(f.name, f.size) ? () => setLook(f) : undefined} />)}</ul>
      {look && <LookAt key={look.id} name={look.name} onHidden={() => setLook(null)} load={async () => {
        const r = await fetch(`${API_BASE_URL}/account/files/${look.id}`);
        if (!r.ok) throw new Error('gone');
        return new File([await r.blob()], look.name);
      }} />}
    </>
  );
}
function One({ file, onLook }: { file: KeptFile; onLook?: () => void }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!sure) return undefined;
    const timer = window.setTimeout(() => setSure(false), 5000);
    return () => window.clearTimeout(timer);
  }, [sure]);
  const remove = async () => {
    if (!sure) { setSure(true); return; }
    setBusy(true);
    try { await api(`/uploads/${file.id}`, { method: 'DELETE' }); await loadKept(); } catch { setBusy(false); setSure(false); }
  };
  const body = <><span className="sh-kind"><FileIcon name={file.name} size={24} /></span><span className="sh-about"><b id={id} title={file.name}>{file.name}</b><small>{size(file.size)} · {timeLeft(file.deletesAt)}</small></span></>;
  return (
    <li><div className="sh-file">
      {onLook ? <button type="button" className="sh-open" aria-label={`Look at ${file.name}`} onClick={onLook}>{body}</button> : <div className="sh-open">{body}</div>}
      {!sure && <a className="sh-ic" href={`${API_BASE_URL}/account/files/${file.id}`} download={file.name} aria-label={`Download ${file.name}`}><Download size={18} strokeWidth={1.8} /></a>}
      <button type="button" className={sure ? 'sh-sure' : 'sh-ic'} disabled={busy} aria-label={`Delete ${file.name}`} onClick={() => { void remove(); }}>{sure ? 'Delete' : <Trash2 size={18} strokeWidth={1.8} />}</button>
    </div></li>
  );
}
