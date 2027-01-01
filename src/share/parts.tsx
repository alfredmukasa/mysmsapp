/** The pieces that the pages for sending, opening and shrinking files have in common. */
import { Check, CloudUpload, Copy } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { dropped } from './send';

export function ZipIcon({ width = 42, done = false }: { width?: number; done?: boolean }) {
  return (
    <span className="sh-zip" aria-hidden="true">
      <svg width={width} height={Math.round(width * 1.09)} viewBox="-2.5 0 44 48">
        <path d="M7 1h18l13 13v27a6 6 0 0 1-6 6H7a6 6 0 0 1-6-6V7a6 6 0 0 1 6-6Z" className="sh-paper" />
        <path d="M25 1l13 13h-9a4 4 0 0 1-4-4Z" fill="#c9cacf" />
        <path d="M13 3v2.6M16 7v2.6M13 11v2.6M16 15v2.6M13 19v2.6" stroke="#8b8c94" strokeWidth="3" strokeLinecap="round" />
        <rect x="-2" y="27" width="43" height="14" rx="3" fill="#019946" />
        <text x="19.9" y="37.7" textAnchor="middle" fontFamily="'Geist Variable',Arial,sans-serif" fontSize="10.5" fontWeight="700" letterSpacing=".8" fill="#fff">ZIP</text>
      </svg>
      {done && <span className="sh-tick"><Check size={12} strokeWidth={3.4} /></span>}
    </span>
  );
}

const FileBit = ({ icon, name, small, children }: { icon: React.ReactNode; name: string; small: React.ReactNode; children?: React.ReactNode }) => (
  <div className="sh-file">{icon}<div className="sh-about"><b title={name}>{name}</b><small>{small}</small></div>{children}</div>
);
export { FileBit as FileRow };

export const Bar = ({ part, label }: { part: number; label: string }) => (
  <div className="sh-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(part * 100)}><i style={{ width: `${part * 100}%` }} /></div>
);

/** The whole area is the button. */
export function DropArea({ text, tap, onFiles }: { text: string; /** What it says where there is nothing to drop with. */ tap: string; onFiles: (files: File[]) => void }) {
  const [over, setOver] = useState(false);
  const [touch] = useState(() => window.matchMedia?.('(pointer: coarse)').matches ?? false);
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
  return (
    <label className={`sh-drop${over ? ' is-over' : ''}`}>
      <input type="file" multiple onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) onFiles(files); }} />
      <CloudUpload size={64} strokeWidth={1.3} aria-hidden="true" />
      <strong>{touch ? tap : text}</strong>
    </label>
  );
}

/** A line of text with a button that copies it. */
export function CopyLine({ text, what, code = false }: { text: string; what: string; code?: boolean }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return undefined;
    const timer = window.setTimeout(() => setDone(false), 1400);
    return () => window.clearTimeout(timer);
  }, [done]);
  return (
    <div className="sh-out">
      <span className={code ? 'is-code' : undefined}>{text}</span>
      <button type="button" className={`sh-ic${done ? ' is-ok' : ''}`} aria-label={done ? 'Copied' : `Copy ${what}`} title={`Copy ${what}`} onClick={() => { void navigator.clipboard.writeText(text).then(() => setDone(true), () => undefined); }}>
        {done ? <Check size={18} strokeWidth={2.4} /> : <Copy size={18} strokeWidth={1.8} />}
      </button>
    </div>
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
