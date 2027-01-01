/** The button that adds files. Behind its arrow are the other places that files can come from. */
import { ChevronDown, ChevronLeft, Cloud, Folder, HardDrive, Link as LinkIcon, Plus, Smartphone, X } from 'lucide-react';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FaDropbox, FaGoogleDrive } from 'react-icons/fa6';
import { askToSignIn, useConfig } from '../api/client';
import { fetchFile, fromLink, listCloud, onWindow, openWindow, pathOf, pickedIn, type Entry, type Listing, type Place } from '../api/from';
import { Bar } from '../share/parts';
import { say } from './account';
import { FileIcon } from './fileVisuals';
import { size } from './plan';
import { useTouch } from './useDrop';
import '../Styles/share.css';
import '../Styles/addfrom.css';

const PLACES: Record<Place, { name: string; icon: React.ReactNode }> = {
  link: { name: 'By URL', icon: <LinkIcon size={17} strokeWidth={1.9} /> },
  google: { name: 'Google Drive', icon: <FaGoogleDrive size={17} color="#2f9e5b" /> },
  dropbox: { name: 'Dropbox', icon: <FaDropbox size={17} color="#1a6dff" /> },
  onedrive: { name: 'OneDrive', icon: <Cloud size={18} color="#1683dd" fill="#1683dd" /> },
};
const CLOUDS: Place[] = ['google', 'dropbox', 'onedrive'];

type Props = { label?: string; /** Opens the files of the device. */ onPick: () => void; onFiles: (files: File[]) => void; /** Names that fit this page. */ only?: RegExp; /** Pages with a field for links of their own. */ noLink?: boolean; /** Smaller, and in the colour of the menu it opens. */ plain?: boolean };
export function AddFrom({ label = 'Add files', onPick, onFiles, only, noLink = false, plain = false }: Props) {
  const look = `ws-btn${plain ? ' is-plain' : ''}`;
  const config = useConfig();
  const touch = useTouch();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState<{ place: Place; mark: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    menu.current?.scrollIntoView({ block: 'nearest' });
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  const go = (place: Place) => {
    setOpen(false);
    if (!config?.user) { askToSignIn(); return; }
    const mark = crypto.randomUUID();
    if (place === 'google') openWindow(place, mark); // Google's own file window
    setFrom({ place, mark });
  };
  const set = (place: Place) => Boolean(config?.places?.includes(place));
  // The copy on the owner's own computer also shows what still has to be set up.
  const offered = CLOUDS.filter((c) => set(c) || (document.documentElement.dataset.copy === 'local' && config?.places));
  const main = <button type="button" className={look} onClick={onPick}><Plus size={18} strokeWidth={2} aria-hidden="true" /> {label}</button>;
  if (!config?.signIn) return main; // the other places need an account
  return (
    <div className="ws-split af-split" ref={box}>
      {main}
      <button type="button" className={`${look} ws-btn-caret`} aria-label="Add from" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={17} aria-hidden="true" /></button>
      {open && (
        <div className="ws-menu af-menu" role="menu" ref={menu}>
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onPick(); }}>{touch ? <Smartphone size={17} strokeWidth={1.9} /> : <HardDrive size={17} strokeWidth={1.9} />}{touch ? 'This device' : 'My computer'}</button>
          {[...(noLink ? [] : ['link' as const]), ...offered].map((p) => (
            <button key={p} type="button" role="menuitem" disabled={p !== 'link' && !set(p)} onClick={() => go(p)}>{PLACES[p].icon}{PLACES[p].name}{p !== 'link' && !set(p) && <small>Not set up</small>}</button>
          ))}
        </div>
      )}
      {from && <From key={from.mark} {...from} only={only} onFiles={onFiles} onHidden={() => setFrom(null)} />}
    </div>
  );
}

function From({ place, mark, only, onFiles, onHidden }: { place: Place; mark: string; only?: RegExp; onFiles: (files: File[]) => void; onHidden: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState<{ name: string; part: number } | null>(null);
  const [problem, setProblem] = useState('');
  const stop = useRef<AbortController | null>(null);
  const id = useId();
  const [url, setUrl] = useState('');
  // A window puts the cursor on its first button, which is Close. The address box is what people came for.
  useEffect(() => { const d = dialog.current!; if (!d.open) d.showModal(); d.querySelector<HTMLInputElement>('.af-link input')?.focus(); return () => { stop.current?.abort(); if (d.open) d.close(); }; }, []);
  const end = useRef({ onFiles, onHidden }); end.current = { onFiles, onHidden };
  /** What did arrive before something went wrong. It is added when this closes, so that the message stays until then. */
  const held = useRef<File[]>([]);
  const leave = () => { onHidden(); if (held.current.length) onFiles(held.current); };

  /** One after the other, so that the newest line always says what is happening now. */
  const take = useCallback(async (jobs: Array<{ name: string; get: (tell: (part: number) => void, signal: AbortSignal) => Promise<File> }>) => {
    const now = new AbortController(); stop.current = now;
    setProblem('');
    try {
      for (const job of jobs) { setBusy({ name: job.name, part: 0 }); held.current.push(await job.get((part) => { if (!now.signal.aborted) setBusy({ name: job.name, part }); }, now.signal)); }
    } catch (e) { if (!now.signal.aborted) { setProblem(say(e)); setBusy(null); } return; }
    if (now.signal.aborted) return;
    end.current.onHidden(); end.current.onFiles(held.current);
  }, []);
  const { name, icon } = PLACES[place];
  return createPortal(
    <dialog ref={dialog} className="af" aria-labelledby={id} onCancel={(e) => { e.preventDefault(); leave(); }} onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) leave(); }}>
      <div className="af-card">
        <header><span aria-hidden="true">{icon}</span><h2 id={id}>{place === 'link' ? 'Add by URL' : name}</h2><button type="button" className="sh-ic" aria-label="Close" onClick={leave}><X size={19} strokeWidth={1.9} /></button></header>
        {busy ? <div className="af-busy" role="status"><b title={busy.name}>{busy.name}</b><Bar part={busy.part} label={`Getting ${busy.name}`} /></div>
          : place === 'link' ? <ByLink url={url} onChange={setUrl} onUrl={(link) => { void take([{ name: link, get: (tell, signal) => fromLink(link, tell, signal) }]); }} />
            : place === 'google' ? <InGoogle mark={mark} onFiles={(files) => { void take(files.map((f) => ({ name: f.name, get: (tell, signal) => fetchFile(pathOf(place, f, mark), {}, tell, signal, f.name) }))); }} />
              : <InCloud place={place} mark={mark} only={only} onFiles={(files) => { void take(files.map((f) => ({ name: f.name, get: (tell, signal) => fetchFile(pathOf(place, f, mark), {}, tell, signal, f.name) }))); }} />}
        {problem && <p className="sh-err" role="alert">{problem}</p>}
      </div>
    </dialog>,
    document.body,
  );
}

/** The address is kept outside, so that it is still there to correct when the file could not be fetched. */
function ByLink({ url, onChange, onUrl }: { url: string; onChange: (url: string) => void; onUrl: (url: string) => void }) {
  return (
    <form className="af-link" onSubmit={(e) => { e.preventDefault(); if (url.trim()) onUrl(url.trim()); }}>
      <input type="text" inputMode="url" autoComplete="off" placeholder="https://…" aria-label="Link to a file" value={url} onChange={(e) => onChange(e.target.value)} autoFocus />
      <button type="submit" className="ws-btn" disabled={!url.trim()}>Add</button>
    </form>
  );
}

function InGoogle({ mark, onFiles }: { mark: string; onFiles: (files: Entry[]) => void }) {
  const [say_, setSay] = useState('Choose your files in the Google window.');
  const told = useRef(onFiles); told.current = onFiles;
  useEffect(() => {
    let over = false;
    const look = async (sure: boolean) => {
      const files = await pickedIn(mark).catch(() => null);
      if (over || (!files && !sure)) return;
      if (files?.length) { over = true; told.current(files); } else setSay('No file was chosen.');
    };
    const end = onWindow(mark, (ok) => { if (ok) void look(true); else setSay('No file was chosen.'); }, () => { void look(false); });
    return () => { over = true; end(); };
  }, [mark]);
  return <div className="af-wait"><p role="status">{say_}</p><button type="button" className="ws-btn" onClick={() => { setSay('Choose your files in the Google window.'); openWindow('google', mark); }}>Open Google Drive</button></div>;
}

/** Folders to walk through, and files to tick. Connected the first time, and then it stays. */
function InCloud({ place, mark, only, onFiles }: { place: Place; mark: string; only?: RegExp; onFiles: (files: Entry[]) => void }) {
  const [path, setPath] = useState<Entry[]>([]);
  const [list, setList] = useState<Listing | null>(null);
  const [problem, setProblem] = useState('');
  const [chosen, setChosen] = useState<Entry[]>([]);
  const [more, setMore] = useState(false);
  const here = path[path.length - 1];
  const folder = here?.id ?? '';
  const asked = useRef(0);
  const load = useCallback(async () => {
    asked.current += 1; const n = asked.current;
    setProblem('');
    try { const r = await listCloud(place, folder); if (n === asked.current) setList(r); } catch (e) { if (n === asked.current) setProblem(say(e)); }
  }, [place, folder]);
  useEffect(() => { setList(null); void load(); }, [load]);
  const connected = list?.connected;
  useEffect(() => {
    if (connected !== false) return undefined;
    return onWindow(mark, (ok) => { if (ok) { setList(null); void load(); } else setProblem(`${PLACES[place].name} was not connected.`); }, () => { void load(); });
  }, [connected, mark, place, load]);
  const further = async () => {
    setMore(true);
    try { const r = await listCloud(place, folder, list!.more); setList((old) => old && { ...r, folders: [...old.folders, ...r.folders], files: [...old.files, ...r.files] }); } catch (e) { setProblem(say(e)); }
    setMore(false);
  };
  const { name } = PLACES[place];
  if (connected === false) return <div className="af-wait"><p>Connect once. Then your files are always here.</p><button type="button" className="ws-btn" onClick={() => openWindow(place, mark)}>Connect {name}</button>{problem && <p className="sh-err" role="alert">{problem}</p>}</div>;
  const fits = (f: Entry) => !only || only.test(f.name);
  return (
    <>
      {path.length > 0 && <button type="button" className="yf-up af-up" onClick={() => setPath(path.slice(0, -1))}><ChevronLeft size={18} aria-hidden="true" /><span>{here.name}</span></button>}
      {problem ? <p className="sh-err" role="alert">{problem}</p> : !list ? <p className="af-none" role="status"><span className="route-spin" aria-hidden="true" />Opening…</p> : (
        <ul className="af-list">
          {list.folders.map((f) => <li key={f.id}><button type="button" onClick={() => setPath([...path, f])}><Folder size={22} strokeWidth={1.6} className="af-folder" aria-hidden="true" /><b>{f.name}</b></button></li>)}
          {list.files.map((f) => {
            const on = chosen.some((c) => c.id === f.id);
            return <li key={f.id}><label className={fits(f) ? undefined : 'is-off'}><FileIcon name={f.name} size={22} /><b title={f.name}>{f.name}</b>{f.size !== undefined && <small>{size(f.size)}</small>}<input type="checkbox" disabled={!fits(f)} checked={on} onChange={() => setChosen(on ? chosen.filter((c) => c.id !== f.id) : [...chosen, f])} /></label></li>;
          })}
          {list.more && <li><button type="button" className="af-more" disabled={more} onClick={() => { void further(); }}>Show more</button></li>}
          {!list.folders.length && !list.files.length && <li className="af-none">Empty</li>}
        </ul>
      )}
      <button type="button" className="ws-btn af-go" disabled={!chosen.length} onClick={() => onFiles(chosen)}>{chosen.length > 1 ? `Add ${chosen.length} files` : 'Add file'}</button>
    </>
  );
}
