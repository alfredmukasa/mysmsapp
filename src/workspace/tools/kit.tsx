/** The parts every tool page is made of: picking files, choosing options, running and saving the result. */
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import { Archive, ArrowDown, ArrowUp, Check, Copy, Download, FileUp, type LucideIcon, Plus, RotateCcw, Trash2, UploadCloud } from 'lucide-react';
import { saveFinished } from '../../api/saving';
import { noteDone } from '../activity';
import { FileIcon, StatusMark } from '../fileVisuals';
import { clearSession, loadSession, onSessionReset, saveSession } from '../session';
import { takeOver } from '../handoff';
import { Preview } from '../Preview';
import { useDrop } from '../useDrop';
import { inGroup, toolById, type Tool } from './catalog';
import { MoreTools, ToolLink, useStage } from './Hero';

export type Made = { name: string; blob: Blob };
export type Done = { outputs: Made[]; message: string; /** Things worth knowing about the result. */ notes?: string[]; failures?: string[]; text?: string; /** Total size before, when the point is to get smaller. */ before?: number };
export type Picked = { id: string; file: File; pages?: number; dims?: { width: number; height: number }; problem?: string };
export type Progress = (pct: number) => void;

export const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
export const stem = (name: string) => name.replace(/\.[^.]+$/, '');
export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const newId = () => Math.random().toString(36).slice(2);

/* ---- option controls ---- */

type FieldProps = { label: string; wide?: boolean; /** The label beside the box instead of in it. For lists and colours. */ line?: boolean; children: React.ReactNode; hint?: string; Icon?: LucideIcon };
/**
 * A box with its label inside. When someone starts typing, the label moves up and sits in a gap in
 * the border, so it is never lost. The gap is as wide as the words, which is measured here.
 */
export function Field({ label, wide = true, line = false, children, hint, Icon }: FieldProps) {
  const words = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = words.current;
    if (!el) return undefined;
    const look = new ResizeObserver(() => el.parentElement!.style.setProperty('--words', `${el.offsetWidth}px`));
    look.observe(el);
    return () => look.disconnect();
  }, []);
  if (line) return <label className={`tw-field${wide ? ' is-wide' : ''} is-line`}><span>{label}</span>{children}{hint && <small className="tl-hint">{hint}</small>}</label>;
  return (
    <label className={`ff${wide ? ' is-wide' : ''}`}>
      <span className={`ff-box${Icon ? ' has-icon' : ''}`}>
        {children}
        {Icon && <Icon className="ff-icon" size={17} strokeWidth={1.8} aria-hidden="true" />}
        <span className="ff-label" ref={words}>{label}</span>
        <span className="ff-line" aria-hidden="true"><i /></span>
      </span>
      {hint && <small className="tl-hint">{hint}</small>}
    </label>
  );
}

/** A row of choices, of which one is on. */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <fieldset className="tl-choice is-wide">
      <legend>{label}</legend>
      <div>
        {options.map(([v, text]) => (
          <label key={v} className={v === value ? 'is-on' : ''}>
            <input type="radio" name={name} checked={v === value} onChange={() => onChange(v)} />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The placeholder is an example, shown once the label has moved out of its way. The space tells the styles that the box is empty. */
export const TextBox = ({ value, onChange, placeholder = ' ', ...rest }: { value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) => (
  <input className="form-control" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} {...rest} />
);
export const AreaBox = ({ value, onChange, placeholder = ' ' }: { value: string; onChange: (v: string) => void; placeholder?: string }) => (
  <textarea className="form-control tl-area" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
);
export const NumberBox = (props: React.ComponentProps<typeof TextBox>) => <TextBox type="number" inputMode="numeric" min={1} {...props} />;
export const Colour = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => (
  <Field label={label} line><input className="form-control form-control-color" type="color" value={value} onChange={(e) => onChange(e.target.value)} /></Field>
);
export const Slider = ({ label, value, min, max, step, onChange, show }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; show: string }) => (
  <label className="tw-field is-wide">
    <span>{label} <b>{show}</b></span>
    <input className="form-range" type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} />
  </label>
);
export const Tick = ({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) => (
  <label className="tl-tick is-wide"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>
);

/* ---- choosing files ---- */

/** The large box people drop files in, as on Convert. The other tools of the same kind are one click away. */
export function DropBox({ accept, multiple, label, ask, quick, onFiles, children }: { accept: string; multiple?: boolean; label: string; ask?: string; /** Tools to offer at the bottom, instead of the others of the same kind. */ quick?: Tool[]; onFiles: (files: File[]) => void; /** Goes beside the button. */ children?: React.ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const stage = useStage();
  const tool = stage?.tool;
  const pick = stage?.pick;
  useEffect(() => { if (!pick) return undefined; pick.current = () => input.current?.click(); return () => { pick.current = null; }; }, [pick]);
  const others = quick ?? (tool ? inGroup(tool.group).filter((t) => t.id !== tool.id) : []);
  return (
    <section className="ws-drop">
      <UploadCloud size={36} strokeWidth={1.4} className="ws-drop-icon" aria-hidden="true" />
      <h2>{ask ?? tool?.ask}</h2>
      <p>or drop {multiple ? 'them' : 'it'} anywhere on this page</p>
      <div className="tl-drop-row">
        <button type="button" className="ws-btn" onClick={() => input.current?.click()}><FileUp size={17} aria-hidden="true" /> {label}</button>
        {children}
      </div>
      <input ref={input} type="file" hidden accept={accept} multiple={multiple} onChange={(e) => { if (e.target.files?.length) onFiles(Array.from(e.target.files)); e.target.value = ''; }} />
      {others.length > 0 && <nav className="ws-quick" aria-label={quick ? 'Popular tools' : 'Similar tools'}>{others.map((t) => <ToolLink key={t.id} tool={t}>{t.title}</ToolLink>)}</nav>}
    </section>
  );
}

export const DropCover = ({ on }: { on: boolean }) => (on ? <div className="ws-overlay"><UploadCloud size={44} strokeWidth={1.4} /><strong>Drop to add</strong></div> : null);

/** The files chosen for one tool. They stay while someone looks at another page, like on the Convert page. */
export function useFiles(tool: string, { takes, want, multiple, inspect }: { takes: (f: File) => boolean; /** “PDF files” */ want: string; multiple?: boolean; inspect?: (f: File) => Promise<Partial<Picked>> }) {
  const key = `tool.${tool}`;
  const [files, setFiles] = useState<Picked[]>(() => loadSession<Picked[]>(key) ?? []);
  const [notice, setNotice] = useState('');
  useEffect(() => { if (files.length) saveSession(key, files); else clearSession(key); }, [key, files]);
  const setChosen = useStage()?.setFiles;
  useEffect(() => { setChosen?.(files.map((p) => p.file)); }, [files, setChosen]);
  useEffect(() => onSessionReset(() => { setFiles([]); setNotice(''); }), []);
  const add = useCallback((incoming: File[]) => {
    const good = incoming.filter(takes);
    const bad = incoming.filter((f) => !takes(f));
    const extra = multiple ? [] : good.slice(1);
    setNotice([
      bad.length ? `${bad.map((f) => f.name).join(', ')} can’t be used here. This tool takes ${want}.` : '',
      extra.length ? 'This tool works on one file at a time, so only the first was added.' : '',
    ].filter(Boolean).join(' '));
    if (!good.length) return;
    const fresh = (multiple ? good : good.slice(0, 1)).map((file): Picked => ({ id: newId(), file }));
    setFiles((now) => (multiple ? [...now, ...fresh] : fresh));
    for (const { id, file } of fresh) {
      inspect?.(file).then((more) => setFiles((now) => now.map((p) => (p.id === id ? { ...p, ...more } : p))),
        (e: Error) => setFiles((now) => now.map((p) => (p.id === id ? { ...p, problem: e.message.replace(`${file.name}: `, '') } : p))));
    }
  }, [takes, want, multiple, inspect]);
  // Files brought along from another page take the place of older ones.
  useEffect(() => { const brought = takeOver(tool); if (brought) { setFiles([]); add(brought); } }, [tool, add]);
  const remove = (id: string) => setFiles((now) => now.filter((p) => p.id !== id));
  const move = (id: string, by: number) => setFiles((now) => {
    const from = now.findIndex((p) => p.id === id); const to = from + by;
    if (from < 0 || to < 0 || to >= now.length) return now;
    const next = [...now]; next.splice(to, 0, ...next.splice(from, 1));
    return next;
  });
  const clear = () => { setFiles([]); setNotice(''); };
  return { files, notice, add, remove, move, clear };
}

/** What the preview says about a file it cannot show. */
export const aboutFile = (f: File) => `${f.name.split('.').pop()?.toUpperCase()} · ${size(f.size)}`;

export function FileRows({ files, order, shown, onShow, onMove, onRemove, busy }: { files: Picked[]; order?: boolean; /** The one in the preview. */ shown?: string; onShow: (id: string) => void; onMove: (id: string, by: number) => void; onRemove: (id: string) => void; busy: boolean }) {
  return (
    <ul className="tl-files">
      {files.map((p, i) => (
        <li key={p.id} className={`${p.problem ? 'is-bad' : ''}${p.id === shown ? ' is-selected' : ''}`}>
          <button type="button" className="tl-show" onClick={() => onShow(p.id)} aria-pressed={p.id === shown} title={`Preview ${p.file.name}`}>
            <FileIcon name={p.file.name} size={26} />
            <span>
              <span>{p.file.name}</span>
              <small>{[size(p.file.size), p.pages && many(p.pages, 'page'), p.dims && `${p.dims.width} × ${p.dims.height}`].filter(Boolean).join(' · ')}</small>
              {p.problem && <small className="tl-bad">{p.problem}</small>}
            </span>
          </button>
          {order && files.length > 1 && (
            <>
              <button type="button" className="ws-x" disabled={busy || i === 0} onClick={() => onMove(p.id, -1)} aria-label={`Move ${p.file.name} up`} title="Move up"><ArrowUp size={15} /></button>
              <button type="button" className="ws-x" disabled={busy || i === files.length - 1} onClick={() => onMove(p.id, 1)} aria-label={`Move ${p.file.name} down`} title="Move down"><ArrowDown size={15} /></button>
            </>
          )}
          <button type="button" className="ws-x" disabled={busy} onClick={() => onRemove(p.id)} aria-label={`Remove ${p.file.name}`} title="Remove"><Trash2 size={14} /></button>
        </li>
      ))}
    </ul>
  );
}

/* ---- running ---- */

type Ready = Omit<Done, 'outputs'> & { outputs: Array<Made & { url: string }> };
export type JobState = { status: 'idle' | 'running' | 'done' | 'error'; progress: number; result?: Ready; error?: string };

export function useJob(tool: string) {
  const [state, setState] = useState<JobState>({ status: 'idle', progress: 0 });
  const run = useRef(0); // the newest job; an older one that finishes late is ignored
  const urls = useRef<string[]>([]);
  const free = () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; };
  useEffect(() => () => { run.current += 1; free(); }, []);
  const reset = useCallback(() => { run.current += 1; free(); setState((s) => (s.status === 'idle' ? s : { status: 'idle', progress: 0 })); }, []);
  const start = useCallback(async (work: (onProgress: Progress) => Promise<Done>) => {
    const mine = run.current += 1;
    free();
    setState({ status: 'running', progress: 2 });
    try {
      const done = await work((pct) => { if (run.current === mine) setState((s) => ({ ...s, progress: Math.max(s.progress, Math.min(99, pct)) })); });
      if (run.current !== mine) return;
      if (!done.outputs.length && done.failures?.length) throw new Error(done.failures.join(' '));
      const outputs = done.outputs.map((o) => { const url = URL.createObjectURL(o.blob); urls.current.push(url); return { ...o, url }; });
      setState({ status: 'done', progress: 100, result: { ...done, outputs } });
      void saveFinished(done.outputs);
      if (done.outputs.length || done.text) void noteDone(tool, toolById(tool)?.title ?? tool, done.outputs[0]?.name ?? 'Text', done.outputs);
    } catch (e) {
      if (run.current === mine) setState({ status: 'error', progress: 0, error: e instanceof Error ? e.message : 'Something went wrong. Try again.' });
    }
  }, [tool]);
  return { ...state, start, reset };
}

/** One job per file. A file that fails is named, and the others still go through. */
export async function eachFile(files: File[], onProgress: Progress, job: (file: File, onProgress: Progress) => Promise<Made[]>): Promise<{ outputs: Made[]; failures: string[] }> {
  const outputs: Made[] = []; const failures: string[] = [];
  for (const [i, file] of files.entries()) {
    try { outputs.push(...await job(file, (pct) => onProgress(((i + pct / 100) / files.length) * 100))); } catch (e) {
      const words = e instanceof Error ? e.message : 'This file could not be read.';
      failures.push(files.length > 1 && !words.startsWith(file.name) ? `${file.name}: ${words}` : words);
    }
    onProgress(((i + 1) / files.length) * 100);
  }
  return { outputs, failures };
}

async function zip(outputs: Made[]) {
  const box = new JSZip();
  const used = new Set<string>();
  for (const { name, blob } of outputs) {
    let own = name;
    for (let n = 2; used.has(own); n += 1) own = name.replace(/(\.[^.]*)?$/, `-${n}$1`);
    used.add(own);
    box.file(own, blob);
  }
  const url = URL.createObjectURL(await box.generateAsync({ type: 'blob' }));
  Object.assign(document.createElement('a'), { href: url, download: 'files.zip' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const SHOWN = 12;
export function Results({ job }: { job: JobState }) {
  const [copied, setCopied] = useState(false);
  const [zipping, setZipping] = useState(false);
  const { result } = job;
  if (job.status === 'error') return <p className="ws-notice tl-error" role="alert">{job.error}</p>;
  if (job.status !== 'done' || !result) return null;
  const after = result.outputs.reduce((n, o) => n + o.blob.size, 0);
  const saved = result.before && after ? Math.round((1 - after / result.before) * 100) : 0;
  return (
    <section className="tl-done" aria-label="Result">
      <div className="tl-done-head" role="status">
        <span>{result.message}</span>
        {saved > 0 && <b>{saved}% smaller</b>}
      </div>
      {result.outputs.slice(0, SHOWN).map((o) => (
        <a key={o.url} className="ws-result" href={o.url} download={o.name} title={`Download ${o.name}`}>
          <FileIcon name={o.name} size={16} />
          <span>{o.name}</span>
          <small>{size(o.blob.size)}</small>
          <Download size={15} aria-hidden="true" />
        </a>
      ))}
      {result.outputs.length > SHOWN && <span className="ws-more">and {result.outputs.length - SHOWN} more in the ZIP</span>}
      {result.outputs.length > 1 && (
        <button type="button" className="ws-ghost" disabled={zipping} onClick={async () => { setZipping(true); try { await zip(result.outputs); } finally { setZipping(false); } }}>
          <Archive size={14} /> {zipping ? 'Packing…' : `Download all ${result.outputs.length} as a ZIP`}
        </button>
      )}
      {result.failures?.map((f) => <p key={f} className="ws-err">{f}</p>)}
      {result.notes?.map((n) => <p key={n} className="tl-note">{n}</p>)}
      {result.text !== undefined && result.text !== '' && (
        <div className="tl-text">
          <button type="button" className="ws-ghost" onClick={async () => { await navigator.clipboard.writeText(result.text!); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
            {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy text'}
          </button>
          <textarea className="ws-text" readOnly aria-label="Text from the file" value={result.text} />
        </div>
      )}
    </section>
  );
}

export function RunBar({ job, label, disabled, why, onRun, children }: { job: JobState; label: string; disabled?: boolean; /** What is still missing. */ why?: string; onRun: () => void; children?: React.ReactNode }) {
  const busy = job.status === 'running';
  return (
    <div className="ws-actions tl-run">
      {children}
      {why && !busy && <span className="tl-why">{why}</span>}
      <button type="button" className="ws-go" onClick={onRun} disabled={busy || disabled || Boolean(why)}>{busy ? 'Working…' : label}</button>
      {job.status !== 'idle' && <StatusMark status={job.status} progress={job.progress} label={busy ? 'Working' : undefined} />}
    </div>
  );
}

/* ---- a whole tool made from a description ---- */

export type Spec<O> = {
  id: string;
  accept: string;
  takes: (f: File) => boolean;
  want: string;
  /** On the button people press first. */
  pick: string;
  multiple?: boolean;
  /** Fewest files that make sense. */
  min?: number;
  /** The order of the files matters. Says what the order does. */
  order?: string;
  start: O;
  Options?: React.FC<{ o: O; set: (change: Partial<O>) => void; files: Picked[] }>;
  inspect?: (f: File) => Promise<Partial<Picked>>;
  /** What is still missing before it can run, or nothing. */
  check?: (o: O, files: Picked[]) => string;
  go: (files: Picked[], o: O) => string;
  run: (files: File[], o: O, onProgress: Progress) => Promise<Done>;
};

export function FileTool<O extends object>({ spec }: { spec: Spec<O> }) {
  const { files, notice, add, remove, move, clear } = useFiles(spec.id, spec);
  const [o, setO] = useState<O>(spec.start);
  const job = useJob(spec.id);
  const { reset } = job;
  const busy = job.status === 'running';
  // Another file or option makes the finished result out of date.
  const change = <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => { if (busy) return; reset(); f(...a); };
  const dragging = useDrop(change(add));
  const more = useRef<HTMLInputElement>(null);
  const good = files.filter((p) => !p.problem);
  const why = good.length < (spec.min ?? 1) ? (files.length ? `Add ${good.length ? 'one more file' : 'a file that can be opened'}.` : '') : spec.check?.(o, good) ?? '';
  const { Options } = spec;
  const [shownId, setShownId] = useState('');
  const shown = files.find((p) => p.id === shownId) ?? files[0];
  const stage = useStage();
  const pick = stage?.pick;
  const any = files.length > 0;
  useEffect(() => { if (!pick || !any) return undefined; pick.current = () => more.current?.click(); return () => { pick.current = null; }; }, [pick, any]);

  return (
    <>
      <DropCover on={dragging && !busy} />
      {notice && <p className="ws-notice" role="alert">{notice}</p>}
      {!any ? <DropBox accept={spec.accept} multiple={spec.multiple} label={spec.pick} onFiles={change(add)} /> : (
        <div className="ws-grid">
          <section className="ws-list" aria-label="Files">
            <div className="ws-list-head">
              <strong>{spec.multiple ? 'Files' : 'File'} {spec.multiple && <span>{files.length}</span>}</strong>
              <button type="button" className="ws-ghost" disabled={busy} onClick={() => more.current?.click()}><Plus size={15} /> {spec.multiple ? 'Add files' : 'Change file'}</button>
              <input ref={more} type="file" hidden accept={spec.accept} multiple={spec.multiple} onChange={(e) => { if (e.target.files?.length) change(add)(Array.from(e.target.files)); e.target.value = ''; }} />
            </div>
            {spec.order && files.length > 1 && <p className="tl-tip">{spec.order} Use the arrows to change the order.</p>}
            <FileRows files={files} order={Boolean(spec.order)} shown={shown.id} onShow={setShownId} busy={busy} onMove={change(move)} onRemove={change(remove)} />
            {Options && (
              <div className="ws-panel tl-options">
                <div className="ws-panel-head"><span>Settings</span></div>
                <fieldset className="ws-settings" disabled={busy}>
                  <Options o={o} files={good} set={(c) => change(() => setO((now) => ({ ...now, ...c })))()} />
                </fieldset>
              </div>
            )}
            <RunBar job={job} label={spec.go(good, o)} why={why} onRun={() => job.start((p) => spec.run(good.map((f) => f.file), o, p))}>
              <button type="button" className="ws-ghost" disabled={busy} onClick={change(clear)}><RotateCcw size={14} /> Start again</button>
            </RunBar>
            <Results job={job} />
            <MoreTools files={files.map((p) => p.file)} except={spec.id} />
          </section>
          <aside className="ws-side"><Preview key={shown.id} file={shown.file} about={aboutFile(shown.file)} /></aside>
        </div>
      )}
    </>
  );
}
