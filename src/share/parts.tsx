/** The pieces that the pages for sending, opening and shrinking files have in common. */
import { Mail } from 'lucide-react';
import React, { useEffect, useId, useRef, useState } from 'react';
import { ApiProblem, api } from '../api/client';
import { dropped } from './send';

const FileBit = ({ icon, name, small, children }: { icon: React.ReactNode; name: string; small: React.ReactNode; children?: React.ReactNode }) => (
  <div className="sh-file">{icon}<div className="sh-about"><b title={name}>{name}</b><small>{small}</small></div>{children}</div>
);
export { FileBit as FileRow };

export const Bar = ({ part, label }: { part: number; label: string }) => (
  <div className="sh-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(part * 100)}><i style={{ width: `${part * 100}%` }} /></div>
);

/** Files can be dropped anywhere on the page. Tells whether something is being held over it. */
export function useDropped(onFiles: (files: File[]) => void): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(onFiles);
  useEffect(() => { latest.current = onFiles; }, [onFiles]);
  // A file that misses the area must not make the browser leave the page to show it.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const on = (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); setOver(true); } };
    const off = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e) || !e.dataTransfer) return;
      e.preventDefault(); setOver(false);
      void dropped(e.dataTransfer).then((files) => latest.current(files));
    };
    window.addEventListener('dragover', on); window.addEventListener('dragleave', off); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', on); window.removeEventListener('dragleave', off); window.removeEventListener('drop', drop); };
  }, []);
  return over;
}

/** Asks before something that cannot be undone. Escape and Cancel leave everything as it is. */
export function Ask({ title, yes, children, busy = false, problem, again, onYes, onNo }: { title: string; yes: string; children: React.ReactNode; busy?: boolean; problem?: string; /** Where to come back to, when they have to sign in again first. */ again?: string; onYes: () => void; onNo: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { const el = box.current; if (el && !el.open) el.showModal(); }, []);
  return (
    <dialog ref={box} className="sh-ask" aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onNo(); }} onClick={(e) => { if (e.target === e.currentTarget) onNo(); }}>
      <div>
        <h2 id={id}>{title}</h2>
        <div className="sh-ask-say">{children}</div>
        {problem && <p className="sh-err" role="alert">{problem}{again && <> <a href={`/signin?next=${encodeURIComponent(again)}`}>Sign in again</a></>}</p>}
        <div className="sh-ask-do">
          <button type="button" className="ws-btn ws-btn-line" autoFocus onClick={onNo}>Cancel</button>
          <button type="button" className="ws-btn is-danger" disabled={busy} onClick={onYes}>{yes}</button>
        </div>
      </div>
    </dialog>
  );
}

/** Seconds until a moment, counting down. */
function useLeft(until: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    if (until <= Date.now()) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [until]);
  return Math.max(0, Math.ceil((until - now) / 1000));
}

/**
 * A code by email. Nothing is sent until somebody asks for it. `ask` has the server send one to the address it already
 * knows, and `check` hands over what was typed.
 */
export function CodeStep({ path, check, yes, onGone }: { path: string; check: (code: string) => Promise<void>; yes: string; /** The place this was for is not there any more. */ onGone?: (e: ApiProblem) => boolean }) {
  const [asked, setAsked] = useState(false);
  const [until, setUntil] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [locked, setLocked] = useState(false);
  const [code, setCode] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const left = useLeft(until);
  const wrong = (e: unknown) => {
    if (e instanceof ApiProblem && onGone?.(e)) return;
    if (e instanceof ApiProblem && e.code === 'locked') setLocked(true);
    setError(e instanceof ApiProblem ? e.message : 'Check your internet and try again.');
  };
  const ask = async () => {
    setBusy(true); setError('');
    try { const r = await api<{ waitMs: number }>(path, { method: 'POST', json: {} }); setUntil(Date.now() + r.waitMs); setAsked(true); setCode(''); } catch (e) {
      if (e instanceof ApiProblem && e.code === 'wait') { setAsked(true); setUntil(Date.now() + Number(e.data.waitMs ?? 60_000)); }
      wrong(e);
    }
    setBusy(false);
    window.setTimeout(() => box.current?.focus());
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.replace(/\D/g, '').length !== 8) { setError('The code has 8 numbers.'); box.current?.focus(); return; }
    setBusy(true); setError('');
    try { await check(code); } catch (x) { wrong(x); box.current?.select(); }
    setBusy(false);
  };
  if (locked) return <p className="sh-err" role="alert">{error}</p>;
  if (!asked) return <><button type="button" className="sh-main" disabled={busy} onClick={() => { void ask(); }}><Mail size={19} strokeWidth={2} aria-hidden="true" />Email me a code</button>{error && <p className="sh-err" role="alert">{error}</p>}</>;
  return (
    <form className="sh-code" noValidate onSubmit={(e) => { void submit(e); }}>
      <p role="status">We sent a code to your email. It works for 10 minutes.</p>
      <input ref={box} className="sh-codebox" aria-label="Code from the email" placeholder="0000 0000" inputMode="numeric" autoComplete="one-time-code" maxLength={11} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 8).replace(/^(.{4})(?=.)/, '$1 '))} />
      <button className="sh-main" disabled={busy}>{yes}</button>
      {error && <p className="sh-err" role="alert">{error}</p>}
      <button type="button" className="sh-report" disabled={busy || left > 0} onClick={() => { void ask(); }}>{left ? `Send a new code in ${left} s` : 'Send a new code'}</button>
    </form>
  );
}

/** “6 days left” */
export function timeLeft(until: number): string {
  const hours = (until - Date.now()) / 3_600_000;
  const [n, unit] = hours >= 47 ? [Math.round(hours / 24), 'day'] : hours >= 1 ? [Math.round(hours), 'hour'] : [Math.max(1, Math.round(hours * 60)), 'minute'];
  return `${n} ${unit}${n > 1 ? 's' : ''} left`;
}
/** “12 min left” */
export const secondsLeft = (s: number) => (s > 5400 ? `${Number((s / 3600).toFixed(1))} h left` : s > 75 ? `${Math.round(s / 60)} min left` : `${Math.max(1, Math.round(s))} s left`);
