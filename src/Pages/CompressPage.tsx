/** Makes files smaller on the person's own device. Nothing is uploaded. */
import { ArrowDownToLine, Check, Download, Share, Trash2, X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useConfig } from '../api/client';
import { saveFinished } from '../api/saving';
import { Bar, FileRow, useDropped } from '../share/parts';
import { LookButton } from '../workspace/Preview';
import { Side } from '../workspace/Side';
import { YourFiles } from '../workspace/YourFiles';
import { pick } from '../share/send';
import { asIs, isTight, shrink } from '../share/shrink';
import { noteDone } from '../workspace/activity';
import { TapBox } from '../workspace/DropBox';
import { useTouch } from '../workspace/useDrop';
import { FileIcon } from '../workspace/fileVisuals';
import { size } from '../workspace/plan';
import { usePageTitle } from '../workspace/usePageTitle';
import '../Styles/share.css';

type Made = { name: string; blob: Blob; url: string };
type Row = { id: number; file: File; part: number; state: 'waiting' | 'busy' | 'done' | 'same' | 'failed'; made?: Made };
const smallName = (name: string) => name.replace(/(\.[^.]+)?$/, '-small$1');

async function zipped(files: Array<{ name: string; blob: Blob; at: number }>): Promise<Blob> {
  const { BlobReader, BlobWriter, ZipWriter } = await import('@zip.js/zip.js');
  const zip = new ZipWriter(new BlobWriter('application/zip'));
  const used = new Set<string>();
  for (const f of files) {
    let name = f.name;
    for (let n = 2; used.has(name); n += 1) name = f.name.replace(/(\.[^.]+)?$/, ` (${n})$1`);
    used.add(name);
    await zip.add(name, new BlobReader(f.blob), { level: isTight(new File([], name)) ? 0 : 6, lastModDate: new Date(f.at) });
  }
  return zip.close();
}
async function make(file: File, tell: (part: number) => void, signal: AbortSignal): Promise<{ name: string; blob: Blob } | null> {
  const small = await shrink(file, tell, signal);
  if (small.how !== 'kept') {
    const [blob] = await Promise.all([small.data instanceof Blob ? small.data : new Response(small.data).blob(), small.done]);
    return blob.size < file.size * 0.95 ? { name: smallName(small.name), blob } : null;
  }
  if (!asIs(file).level) return null; // tight already
  const blob = await zipped([{ name: file.name, blob: file, at: file.lastModified }]);
  return blob.size < file.size * 0.95 ? { name: `${file.name}.zip`, blob } : null;
}

/** The queue is on the left, under the box. What became smaller moves to the right. */
export default function CompressPage() {
  usePageTitle('Compress', 'Make videos, sound, photos, PDFs and other files smaller on your own device.');
  const config = useConfig();
  const navigate = useNavigate();
  const touch = useTouch();
  const [rows, setRows] = useState<Row[]>([]);
  const [all, setAll] = useState(false);
  const count = useRef(0);
  const queue = useRef<Array<{ id: number; file: File }>>([]);
  const now = useRef<{ id: number; stop: AbortController } | null>(null);
  const fresh = useRef<Array<{ name: string; blob: Blob; was: string }>>([]); // finished, and not written down yet
  const urls = useRef<string[]>([]);
  useEffect(() => () => { queue.current = []; now.current?.stop.abort(); fresh.current = []; urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; }, []);
  const put = (id: number, over: Partial<Row>) => setRows((old) => old.map((r) => (r.id === id ? { ...r, ...over } : r)));
  const run = async () => { // one at a time: each uses the whole device
    for (let job = queue.current.shift(); job; job = queue.current.shift()) {
      const { id, file } = job; const stop = new AbortController();
      now.current = { id, stop };
      put(id, { state: 'busy' });
      try {
        const out = await make(file, (part) => { if (!stop.signal.aborted) put(id, { part }); }, stop.signal);
        if (stop.signal.aborted) continue;
        if (!out) { put(id, { state: 'same' }); continue; }
        const url = URL.createObjectURL(out.blob);
        urls.current.push(url); fresh.current.push({ ...out, was: file.name });
        put(id, { state: 'done', made: { ...out, url } });
      } catch { if (!stop.signal.aborted) put(id, { state: 'failed' }); }
    }
    now.current = null;
    const made = fresh.current; fresh.current = [];
    if (made.length) { void noteDone('compress', 'Made smaller', made.length === 1 ? made[0].was : `${made.length} files`, made); void saveFinished(made, 'compress'); }
  };
  const add = (files: File[]) => {
    const more = files.map((file) => { count.current += 1; return { id: count.current, file }; });
    if (!more.length) return;
    queue.current.push(...more);
    setRows((old) => [...old, ...more.map((m): Row => ({ ...m, part: 0, state: 'waiting' }))]);
    if (!now.current) void run();
  };
  const remove = (id: number) => { queue.current = queue.current.filter((j) => j.id !== id); if (now.current?.id === id) now.current.stop.abort(); setRows((old) => old.filter((r) => r.id !== id)); };
  const over = useDropped(add);
  const left = rows.filter((r) => r.state !== 'done');
  const made = rows.flatMap((r) => (r.made ? [{ ...r.made, id: r.id, was: r.file.size, at: r.file.lastModified }] : []));
  const working = rows.some((r) => r.state === 'waiting' || r.state === 'busy');
  const clear = () => { made.forEach((m) => URL.revokeObjectURL(m.url)); fresh.current = []; setRows(left); };
  const together = async () => {
    setAll(true);
    try {
      const url = URL.createObjectURL(await zipped(made));
      urls.current.push(url);
      Object.assign(document.createElement('a'), { href: url, download: 'smaller-files.zip' }).click();
    } finally { setAll(false); }
  };
  return (
    <main className="ws sh is-page">
      <header className="sh-top"><h1>Compress files</h1><p>Make them smaller, on your own device.</p></header>
      <div className="sh-work">
        <TapBox art="compress" small={rows.length > 0} over={over} onFiles={add} title={touch ? 'Choose your files' : 'Drop files here'} hint={touch ? 'Any kind, from this device' : 'or choose from your device'} />
        {left.length > 0 && (
          <ul className="sh-box sh-queue sh-in" aria-label="In progress">
            {left.map((r) => (
              <li key={r.id}>
                <FileRow icon={<span className="sh-kind"><FileIcon name={r.file.name} size={26} /></span>} name={r.file.name}
                  small={r.state === 'same' ? `${size(r.file.size)} · Already as small as it gets` : r.state === 'failed' ? `${size(r.file.size)} · This file did not work` : r.state === 'busy' ? `${size(r.file.size)} · ${Math.floor(r.part * 100)}%` : size(r.file.size)}>
                  <button type="button" className="sh-ic" aria-label={`Remove ${r.file.name}`} onClick={() => remove(r.id)}><X size={18} strokeWidth={1.9} /></button>
                </FileRow>
                {r.state === 'busy' && <Bar part={r.part} label={`Making ${r.file.name} smaller`} />}
              </li>
            ))}
          </ul>
        )}
      </div>
      {made.length === 0 ? <YourFiles first="compress" /> : (
        <div className="sh-stack">
          <Side title="Smaller files" empty={false} head={<button type="button" className="sh-ic" aria-label="Clear" title="Clear" onClick={clear}><Trash2 size={18} strokeWidth={1.8} /></button>}>
            <ul>
              {made.map((m) => (
                <li key={m.id} className="is-new">
                  <FileRow icon={<span className="sh-kind"><FileIcon name={m.name} size={26} /><span className="sh-tick"><Check size={12} strokeWidth={3.4} /></span></span>} name={m.name} small={<>{size(m.was)} → <i>{size(m.blob.size)}</i></>}>
                    <LookButton name={m.name} blob={m.blob} className="sh-ic" />
                    {(made.length > 1 || working) && <a className="sh-ic" href={m.url} download={m.name} aria-label={`Download ${m.name}`}><Download size={18} strokeWidth={1.8} /></a>}
                  </FileRow>
                </li>
              ))}
            </ul>
            {!working && (
              <div className="sh-do">
                {made.length === 1 ? <a className="sh-main" href={made[0].url} download={made[0].name}><Download size={18} strokeWidth={2.2} aria-hidden="true" />Download</a>
                  : <button type="button" className="sh-main" disabled={all} onClick={() => { void together(); }}><ArrowDownToLine size={18} strokeWidth={2.2} aria-hidden="true" />Download all</button>}
                {config?.sharing && config.user && <button type="button" className="sh-main is-quiet" onClick={() => { pick(made.map((m) => new File([m.blob], m.name, { lastModified: m.at }))); navigate('/share'); }}><Share size={18} strokeWidth={2.2} aria-hidden="true" />Share</button>}
              </div>
            )}
          </Side>
          <YourFiles first="compress" />
        </div>
      )}
    </main>
  );
}
