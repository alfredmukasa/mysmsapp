/** Makes files smaller on the person's own device. Nothing is uploaded. */
import { ArrowDownToLine, Check, Download, FileMinus2, Share, X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { isAbort, useConfig } from '../api/client';
import { saveFinished } from '../api/saving';
import { Bar, DropArea, FileRow } from '../share/parts';
import { send } from '../share/send';
import { asIs, isTight, shrink } from '../share/shrink';
import { noteDone } from '../workspace/activity';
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

export default function CompressPage() {
  usePageTitle('Compress', 'Make videos, sound, photos, PDFs and other files smaller on your own device.');
  const config = useConfig();
  const navigate = useNavigate();
  const [rows, setRows] = useState<Row[]>([]);
  const [all, setAll] = useState(false);
  const stop = useRef<AbortController | null>(null);
  const urls = useRef<string[]>([]);
  const clear = () => { stop.current?.abort(); stop.current = null; urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; };
  useEffect(() => clear, []);
  const start = async (files: File[]) => {
    clear();
    const mine = new AbortController();
    stop.current = mine;
    const made: Array<{ name: string; blob: Blob }> = [];
    setRows(files.map((file, id) => ({ id, file, part: 0, state: 'waiting' })));
    const put = (id: number, over: Partial<Row>) => { if (!mine.signal.aborted) setRows((now) => now.map((r) => (r.id === id ? { ...r, ...over } : r))); };
    for (const [id, file] of files.entries()) { // one at a time: each uses the whole device
      if (mine.signal.aborted) return;
      put(id, { state: 'busy' });
      try {
        const out = await make(file, (part) => put(id, { part }), mine.signal);
        if (mine.signal.aborted) return;
        if (!out) { put(id, { state: 'same' }); continue; }
        const url = URL.createObjectURL(out.blob);
        urls.current.push(url); made.push(out);
        put(id, { state: 'done', made: { ...out, url } });
      } catch (e) { if (mine.signal.aborted || isAbort(e)) return; put(id, { state: 'failed' }); }
    }
    if (made.length) { void noteDone('compress', 'Made smaller', files.length === 1 ? files[0].name : `${files.length} files`, made); void saveFinished(made); }
  };
  const working = rows.some((r) => r.state === 'waiting' || r.state === 'busy');
  const made = rows.flatMap((r) => (r.made ? [{ ...r.made, at: r.file.lastModified }] : []));
  const together = async () => {
    setAll(true);
    try {
      const url = URL.createObjectURL(await zipped(made));
      urls.current.push(url);
      Object.assign(document.createElement('a'), { href: url, download: 'smaller-files.zip' }).click();
    } finally { setAll(false); }
  };
  return (
    <main className="ws sh">
      <h1 className="visually-hidden">Compress files</h1>
      <div className="sh-stage">
        {!rows.length ? <DropArea text="Click or drop files to make them smaller" tap="Tap to make files smaller" onFiles={(files) => { void start(files); }} /> : (
          <section className="sh-card">
            <div className="sh-rows">
              {rows.map((r, i) => (
                <div key={r.id}>
                  <FileRow icon={<span className="sh-kind"><FileIcon name={r.file.name} size={26} />{r.state === 'done' && <span className="sh-tick"><Check size={12} strokeWidth={3.4} /></span>}</span>} name={r.file.name}
                    small={r.made ? <>{size(r.file.size)} → <i>{size(r.made.blob.size)}</i></> : r.state === 'same' ? `${size(r.file.size)} · Already as small as it gets` : r.state === 'failed' ? `${size(r.file.size)} · This file did not work` : size(r.file.size)}>
                    {r.made && rows.length > 1 && <a className="sh-ic" href={r.made.url} download={r.made.name} aria-label={`Download ${r.made.name}`}><Download size={18} strokeWidth={1.8} /></a>}
                    {i === 0 && <button type="button" className="sh-ic" aria-label="Close" onClick={() => { clear(); setRows([]); }}><X size={20} strokeWidth={1.8} /></button>}
                  </FileRow>
                  {r.state === 'busy' && <div className="sh-going"><Bar part={r.part} label={`Making ${r.file.name} smaller`} /></div>}
                </div>
              ))}
            </div>
            {!working && made.length === 1 && <a className="sh-main" href={made[0].url} download={made[0].name}><Download size={18} strokeWidth={2.2} aria-hidden="true" />Download</a>}
            {!working && made.length > 1 && <button type="button" className="sh-main" disabled={all} onClick={() => { void together(); }}><ArrowDownToLine size={18} strokeWidth={2.2} aria-hidden="true" />Download all</button>}
            {!working && made.length > 0 && config?.sharing && config.user && (
              <button type="button" className="sh-main is-quiet" onClick={() => { void send(made.map((m) => new File([m.blob], m.name, { lastModified: m.at }))); navigate('/share'); }}><Share size={18} strokeWidth={2.2} aria-hidden="true" />Share</button>
            )}
            {!working && !made.length && <button type="button" className="sh-main is-quiet" onClick={() => setRows([])}><FileMinus2 size={18} strokeWidth={2} aria-hidden="true" />Try another file</button>}
          </section>
        )}
      </div>
    </main>
  );
}
