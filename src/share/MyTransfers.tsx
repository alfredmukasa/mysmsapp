/** What somebody has shared: how the check went, who was invited and came, until when, and the ways to end it. */
import { Activity, Ban, Check, ChevronDown, Clock, Files, RotateCw, Send, ShieldAlert, ShieldCheck, Trash2, UserPlus, X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { ApiProblem, api } from '../api/client';
import { FileIcon } from '../workspace/fileVisuals';
import { size } from '../workspace/plan';
import { exactly, loadTransfers, nameOf, putTransfer, type Mine, type Old, type Person, type SharedFile, type Status, type Transfer } from './mine';
import { Ask, timeLeft } from './parts';
import { show, useOpened } from './send';

const SAYS: Record<Status, [text: string, tone: '' | 'good' | 'busy' | 'bad']> = {
  uploading: ['Upload not finished', ''], queued: ['Waiting for its check', 'busy'], scanning: ['Checking for malware', 'busy'], ready: ['Shared', 'good'], blocked: ['Not shared', 'bad'],
  unavailable: ['Check not finished', 'bad'], review: ['On hold for a review', 'bad'], expired: ['Expired', ''], revoked: ['Stopped', ''], deleted: ['Deleted', ''], ended: ['Not shared', ''],
};
const gone = (t: Transfer) => (t.removal?.state === 'done' ? 'files deleted' : 'files are being deleted');
const small = (t: Transfer) => (t.status === 'ready' ? timeLeft(t.expires) : t.removal && t.status !== 'deleted' ? gone(t) : t.status === 'deleted' && t.removal?.state === 'pending' ? 'being deleted' : size(t.bytes));

/** Why the check said no, in words that help. What exactly is looked at is in scanner/inspect.js. */
const WHY: Record<string, string> = {
  encrypted: 'It is locked with a password, so we can’t look inside.', macros: 'It has macros, which can run programs.', wrong_type: 'It is not the kind of file its name says.', type: 'This kind of file can’t be shared.',
  zip_type: 'The ZIP has a kind of file inside that can’t be shared.', zip_in_zip: 'The ZIP has another ZIP inside.', zip_link: 'The ZIP has links inside instead of files.', zip_names: 'The ZIP has file names that are not safe.',
  zip_broken: 'The ZIP is damaged.', zip_bomb: 'The ZIP becomes too large when it is opened.', zip_too_large: 'The ZIP becomes too large when it is opened.', zip_entries: 'The ZIP has too many files inside.',
};
const UNFINISHED = 'We couldn’t finish checking this file. It hasn’t been shared.';
const fileSays = (f: SharedFile, t: Transfer): [string, '' | 'good' | 'bad'] => {
  if (f.state === 'clean') return ['No malware detected', 'good'];
  if (f.state === 'detected') return ['Malware found. It was not shared.', 'bad'];
  if (f.state === 'unsupported' || f.state === 'skipped') return [WHY[f.reason ?? ''] ?? 'We can’t check this file completely, so it can’t be shared.', 'bad'];
  if (f.state === 'failed' || f.state === 'timeout') return [UNFINISHED, 'bad'];
  if (t.ended) return ['Not checked', ''];
  return [f.state === 'scanning' ? 'Being checked' : f.state === 'uploading' ? 'Not uploaded yet' : 'Waiting for its check', ''];
};
const ENDED: Record<string, string> = {
  plan: 'Premium ended before the check was done, so nothing was shared.', unfinished: 'The upload was not finished.', account: 'The account was closed.', received: 'Everybody had downloaded the files, so they were deleted early.', removed: 'It was removed after a review.',
  unchecked: 'The check could not be finished in time. Nothing was shared.',
};

export function MyTransfers({ mine, hide, canSend }: { mine: Mine; /** The one that is being sent is shown where it was started. */ hide?: string; canSend: boolean }) {
  const opened = useOpened();
  const list = mine.transfers.filter((t) => t.id !== hide);
  return (
    <section className="sh-side is-mine" aria-labelledby="my-transfers">
      <div className="sh-head"><h2 id="my-transfers">My transfers</h2>{mine.limit > 0 && <small>{size(mine.used)} of {size(mine.limit)}</small>}</div>
      {!list.length && !mine.old ? <p className="sh-none"><Files size={42} strokeWidth={1.2} aria-hidden="true" />Nothing shared yet</p> : (
        <ul>
          {list.map((t) => <One key={t.id} t={t} open={opened?.id === t.id} isNew={opened?.id === t.id && opened.isNew} canSend={canSend} />)}
          {mine.old?.map((o) => <OldLink key={o.id} file={o} />)}
        </ul>
      )}
    </section>
  );
}

type Act = { title: string; yes: string; say: React.ReactNode; run: () => Promise<unknown> };
function One({ t, open, isNew = false, canSend }: { t: Transfer; open: boolean; isNew?: boolean; canSend: boolean }) {
  const [text, tone] = SAYS[t.status];
  const row = useRef<HTMLLIElement>(null);
  const [ask, setAsk] = useState<Act | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ say: string; reauth: boolean } | null>(null);
  useEffect(() => { if (open) row.current?.scrollIntoView({ block: 'nearest' }); }, [open]);
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(true); setError(null);
    try { putTransfer(await work() as Transfer); return true; } catch (e) {
      setError({ say: e instanceof ApiProblem ? e.message : 'Check your internet and try again.', reauth: e instanceof ApiProblem && e.code === 'reauth' });
      return false;
    } finally { setBusy(false); }
  };
  const to = (path: string, method = 'POST', json?: object) => () => api<Transfer>(`/transfers/${t.id}${path}`, { method, ...(json ? { json } : {}) });
  const stop: Act = { title: 'Stop sharing?', yes: 'Stop sharing', say: <p>Nobody can open these files any more, from this moment. Copies that were already downloaded stay with the people who have them.</p>, run: to('/stop') };
  const remove: Act = { title: 'Delete now?', yes: 'Delete now', say: <p>Nobody can open these files any more, and all our copies are deleted. This cannot be undone. Copies that were already downloaded stay with the people who have them.</p>, run: to('', 'DELETE') };
  const live = ['queued', 'scanning', 'ready', 'review', 'unavailable'].includes(t.status);
  const deletable = t.removal?.state !== 'done' && t.status !== 'deleted' && !(t.removal && t.removal.at < Date.now() + 60_000);
  const people = t.people.filter((p) => p.state !== 'removed' && p.email);
  const files = t.files.filter((f) => f.name);
  return (
    <li ref={row} className={`${open ? 'is-open' : ''}${isNew ? ' is-new' : ''}`}>
      <div className="sh-file">
        <button type="button" className="sh-open" aria-expanded={open} onClick={() => show(open ? null : t.id)}>
          <span className="sh-kind">{t.files.length === 1 && t.files[0].name ? <FileIcon name={t.files[0].name} size={22} /> : <Files size={21} strokeWidth={1.7} aria-hidden="true" />}</span>
          <span className="sh-about"><b title={files.map((f) => f.name).join(', ')}>{nameOf(t)}</b><small><i className={`sh-state${tone ? ` is-${tone}` : ''}`}>{text}</i> · {small(t)}</small></span>
          <ChevronDown className="sh-turn" size={17} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      <span className="visually-hidden" role="status">{text}</span>
      {open && (
        <div className="sh-more-of sh-in">
          {t.status === 'unavailable' && <p className="sh-say is-bad"><ShieldAlert size={17} aria-hidden="true" />{UNFINISHED}</p>}
          {t.status === 'review' && <p className="sh-say is-bad"><ShieldAlert size={17} aria-hidden="true" />Nobody can open it while we look at a report.</p>}
          {t.ended !== undefined && ENDED[t.why ?? ''] && <p className="sh-say">{ENDED[t.why!]}</p>}
          <dl className="sh-facts">
            {t.finished && <div><dt>{t.ended ? 'Ended' : 'Ends'}</dt><dd>{exactly(t.ended ?? t.expires)}</dd></div>}
            <div><dt>Size</dt><dd>{size(t.bytes)}</dd></div>
            {live && <div><dt>Downloads</dt><dd>Up to {t.limit} each</dd></div>}
            {t.removal && <div><dt>Our copies</dt><dd>{t.removal.state === 'done' ? `Deleted ${exactly(t.removal.at)}` : t.removal.at > Date.now() + 60_000 ? `Deleted by ${exactly(t.removal.at)}` : 'Being deleted'}</dd></div>}
          </dl>
          {files.length > 0 && <ul className="sh-lines" aria-label="Files">{files.map((f) => { const [say, how] = fileSays(f, t); return <li key={f.id}><FileIcon name={f.name} size={17} /><span><b title={f.name}>{f.name}</b><small className={how ? `is-${how}` : ''}>{how === 'good' && <ShieldCheck size={13} aria-hidden="true" />}{say}</small></span></li>; })}</ul>}
          {people.length > 0 && (
            <ul className="sh-lines" aria-label="People">
              {people.map((p) => <Guest key={p.id} p={p} t={t} busy={busy} canSend={canSend} onAgain={() => { void run(to(`/people/${p.id}/again`)); }}
                onRemove={() => setAsk({ title: 'Remove this person?', yes: 'Remove', say: <p><b>{p.email}</b> can no longer open the files. Nothing changes for the others.</p>, run: to(`/people/${p.id}`, 'DELETE') })} />)}
            </ul>
          )}
          {canSend && ['queued', 'scanning', 'ready'].includes(t.status) && <AddPerson onAdd={(email) => run(to('/people', 'POST', { email }))} />}
          {error && !ask && <p className="sh-err" role="alert">{error.say}{error.reauth && <> <a href="/signin?next=%2Fshare">Sign in again</a></>}</p>}
          <div className="sh-acts">
            {t.canRetry && canSend && <button type="button" className="ws-ghost" disabled={busy} onClick={() => { void run(to('/check')); }}><RotateCw size={15} aria-hidden="true" />Check again</button>}
            {live && <button type="button" className="ws-ghost" disabled={busy} onClick={() => setAsk(stop)}><Ban size={15} aria-hidden="true" />Stop sharing</button>}
            {deletable && <button type="button" className="ws-ghost is-danger" disabled={busy} onClick={() => setAsk(remove)}><Trash2 size={15} aria-hidden="true" />{t.status === 'uploading' ? 'Delete' : 'Delete now'}</button>}
          </div>
          {t.case && <Review t={t} onSent={() => { void loadTransfers(); }} />}
          <Happened id={t.id} version={`${t.status} ${t.people.map((p) => `${p.state}${p.started}${p.done}`).join()} ${t.removal?.state}`} />
        </div>
      )}
      {ask && <Ask title={ask.title} yes={ask.yes} busy={busy} problem={error?.say} again={error?.reauth ? '/share' : undefined} onNo={() => { setAsk(null); setError(null); }} onYes={() => { void run(ask.run).then((ok) => { if (ok) setAsk(null); }); }}>{ask.say}</Ask>}
    </li>
  );
}

const guestSays = (p: Person, t: Transfer) => (p.state === 'undelivered' ? 'The invitation could not be delivered'
  : p.done >= t.count ? 'Downloaded' : p.done ? `Downloaded ${p.done} of ${t.count} files` : p.started ? 'Started a download' : p.opened ? `Opened ${exactly(p.opened)}` : p.invited ? 'Invited' : t.ended ? 'Not invited' : 'Invited after the check');
function Guest({ p, t, busy, canSend, onAgain, onRemove }: { p: Person; t: Transfer; busy: boolean; canSend: boolean; onAgain: () => void; onRemove: () => void }) {
  const usable = !t.ended && ['queued', 'scanning', 'ready', 'review', 'unavailable'].includes(t.status);
  return (
    <li>
      <span><b title={p.email}>{p.email}</b><small className={p.state === 'undelivered' ? 'is-bad' : p.done >= t.count ? 'is-good' : ''}>{guestSays(p, t)}</small></span>
      {usable && canSend && t.status === 'ready' && p.state !== 'waiting' && <button type="button" className="sh-ic" disabled={busy} aria-label={`Send a new link to ${p.email}`} title="Send a new link" onClick={onAgain}><Send size={16} strokeWidth={1.8} /></button>}
      {usable && <button type="button" className="sh-ic" disabled={busy} aria-label={`Remove ${p.email}`} title="Remove" onClick={onRemove}><X size={17} strokeWidth={1.9} /></button>}
    </li>
  );
}

function AddPerson({ onAdd }: { onAdd: (email: string) => Promise<boolean> }) {
  const [email, setEmail] = useState('');
  const submit = async (e: React.FormEvent) => { e.preventDefault(); if (email.trim() && await onAdd(email.trim())) setEmail(''); };
  return <form className="sh-add" noValidate onSubmit={(e) => { void submit(e); }}><input type="email" aria-label="Email of another person" placeholder="Add another person" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} /><button className="sh-ic" aria-label="Invite" title="Invite"><UserPlus size={17} strokeWidth={1.8} /></button></form>;
}

/** The sender thinks a decision is wrong. A person looks at it again; a blocked file needs a new, clean check. */
function Review({ t, onSent }: { t: Transfer; onSent: () => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  if (t.appealed) return <p className="sh-say"><Check size={16} aria-hidden="true" />We are looking at it again. Case {t.case}</p>;
  if (!open) return <button type="button" className="sh-text" onClick={() => setOpen(true)}>Think this is wrong? Ask for a review</button>;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    try { await api(`/transfers/${t.id}/appeal`, { method: 'POST', json: { text } }); onSent(); } catch (x) { setError(x instanceof ApiProblem ? x.message : 'Check your internet and try again.'); }
  };
  return (
    <form className="sh-why" onSubmit={(e) => { void submit(e); }}>
      <label htmlFor={`why-${t.id}`}>Why do you think this is wrong? <small>Case {t.case}</small></label>
      <textarea id={`why-${t.id}`} rows={3} maxLength={2000} required value={text} onChange={(e) => setText(e.target.value)} />
      <button className="ws-ghost">Ask for a review</button>
      {error && <p className="sh-err" role="alert">{error}</p>}
    </form>
  );
}

const DID: Record<string, string> = {
  uploaded: 'Uploaded', released: 'Every file was checked. No malware detected', scan_detected: 'Malware found', scan_declined: 'A file could not be checked completely', scan_failed: 'The check did not finish',
  invited: 'was invited', invite_failed: 'could not be reached', code_sent: 'asked for a code', code_locked: 'typed too many wrong codes', verified: 'opened the files', download_started: 'started a download', download_done: 'downloaded',
  download_stopped: 'had a download that broke off', download_denied: 'reached the download limit', person_removed: 'was removed', person_added: 'was added', held: 'Put on hold', hold_ended: 'The hold ended', purged: 'All our copies were deleted',
};
const BY_SOMEBODY = new Set(['invited', 'invite_failed', 'code_sent', 'code_locked', 'verified', 'download_started', 'download_done', 'download_stopped', 'download_denied', 'person_removed', 'person_added']);
const CLOSED: Record<string, string> = { expired: 'Expired', revoked: 'You stopped sharing', deleted: 'You deleted it', received: 'Everybody has the files', detected: 'Stopped by the malware check', unsupported: 'Stopped by the check', removed: 'Removed after a review' };
type Row = { at: number; kind: string; who?: string; file?: string; why?: string };
function Happened({ id, version }: { id: string; version: string }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    api<{ rows: Row[] }>(`/transfers/${id}/activity`).then((r) => { if (live) setRows(r.rows); }, () => { if (live) setRows([]); });
    return () => { live = false; };
  }, [open, id, version]);
  return (
    <div className="sh-log">
      <button type="button" className="sh-text" aria-expanded={open} onClick={() => setOpen(!open)}><Activity size={15} aria-hidden="true" />Activity</button>
      {open && (!rows ? <p role="status">Loading…</p> : !rows.length ? <p>Nothing yet.</p> : (
        <ol>{rows.map((r, i) => <li key={i}><span>{(r.who || BY_SOMEBODY.has(r.kind)) && <b>{r.who || 'Somebody'} </b>}{r.kind === 'closed' ? CLOSED[r.why ?? ''] ?? 'Ended' : DID[r.kind] ?? r.kind}{r.file && <> {r.file}</>}</span><time dateTime={new Date(r.at).toISOString()}>{exactly(r.at)}</time></li>)}</ol>
      ))}
    </div>
  );
}

/** From when a link was enough. It opens nothing any more, and can only be deleted. */
function OldLink({ file }: { file: Old }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => { setBusy(true); try { await api(`/transfers/${file.id}`, { method: 'DELETE' }); await loadTransfers(); } finally { setBusy(false); setSure(false); } };
  return (
    <li>
      <div className="sh-file">
        <div className="sh-open"><span className="sh-kind"><Clock size={20} strokeWidth={1.7} aria-hidden="true" /></span><span className="sh-about"><b title={file.name}>{file.name}</b><small>Old link, switched off · {size(file.size)}</small></span></div>
        <button type="button" className="sh-ic" aria-label={`Delete ${file.name}`} onClick={() => setSure(true)}><Trash2 size={18} strokeWidth={1.8} /></button>
      </div>
      {sure && <Ask title="Delete now?" yes="Delete now" busy={busy} onNo={() => setSure(false)} onYes={() => { void remove(); }}><p>To share this file again, send it anew to the people who should have it.</p></Ask>}
    </li>
  );
}
