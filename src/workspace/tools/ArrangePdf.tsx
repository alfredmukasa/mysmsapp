/** Move, turn and remove the pages of a PDF by looking at them. */
import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { ArrowLeft, ArrowRight, RotateCcw, RotateCw, Trash2, Undo2 } from 'lucide-react';
import { Reader, openPages, type Source } from '../Preview';
import { useDrop } from '../useDrop';
import { kindOf } from './catalog';
import { MoreTools } from './Hero';
import { DropBox, DropCover, Results, RunBar, many, stem, useFiles, useJob } from './kit';

type Card = { index: number; turn: number };
const spec = { takes: (f: File) => kindOf(f) === 'pdf', want: 'PDF files' };

/** Draws one page when it comes into view, so a long PDF opens at once. */
const Thumb = ({ doc, index, turn }: { doc: PDFDocumentProxy; index: number; turn: number }) => {
  const box = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState('');
  useEffect(() => {
    let gone = false;
    const look = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      look.disconnect();
      void (async () => {
        try {
          const page = await doc.getPage(index + 1);
          const { pageCanvas } = await import('../pdf/toText');
          if (!gone) { const canvas = await pageCanvas(page, 360); if (!gone) setSrc(canvas.toDataURL('image/jpeg', 0.8)); }
        } catch { /* the page keeps its number and can still be moved */ }
      })();
    }, { rootMargin: '300px' });
    look.observe(box.current!);
    return () => { gone = true; look.disconnect(); };
  }, [doc, index]);
  return <span ref={box} className="tl-thumb">{src && <img src={src} alt="" draggable={false} style={{ transform: `rotate(${turn}deg)` }} />}</span>;
};

const ArrangePdf = () => {
  const { files, notice, add, clear } = useFiles('arrange-pdf', spec);
  const job = useJob('arrange-pdf');
  const { reset } = job;
  const [picked] = files;
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [problem, setProblem] = useState('');
  const [cards, setCards] = useState<Card[]>([]);
  const [past, setPast] = useState<Card[][]>([]);
  const [held, setHeld] = useState<number | null>(null);
  const [reading, setReading] = useState<number | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const busy = job.status === 'running';
  const onFiles = (list: File[]) => { if (busy) return; reset(); add(list); };
  const dragging = useDrop(onFiles);

  // The large preview opens the file by itself, the first time someone wants to read a page.
  const wanted = reading !== null;
  useEffect(() => {
    if (!wanted || !picked) return undefined;
    let gone = false; let open: Source | undefined;
    openPages(picked.file).then((s) => { if (gone) s.close(); else { open = s; setSource(s); } }, () => { if (!gone) setReading(null); });
    return () => { gone = true; open?.close(); setSource(null); };
  }, [wanted, picked]);

  useEffect(() => {
    setDoc(null); setCards([]); setPast([]); setProblem('');
    if (!picked) return undefined;
    let open: PDFDocumentProxy | null = null; let gone = false;
    import('../pdf/pdfjs').then(({ readPdf }) => readPdf(picked.file)).then((d) => {
      if (gone) { void d.destroy(); return; }
      open = d;
      setDoc(d); setCards(Array.from({ length: d.numPages }, (_, index) => ({ index, turn: 0 })));
    }, (e: Error) => { if (!gone) setProblem(e.message); });
    return () => { gone = true; void open?.destroy(); };
  }, [picked]);

  const change = (next: Card[], remember = true) => { if (busy) return; reset(); if (remember) setPast((p) => [...p.slice(-49), cards]); setCards(next); };
  const move = (from: number, to: number, remember = true) => { if (to < 0 || to >= cards.length || from === to) return; const next = [...cards]; next.splice(to, 0, ...next.splice(from, 1)); change(next, remember); };
  const changed = doc ? cards.length !== doc.numPages || cards.some((c, i) => c.index !== i || c.turn) : false;
  const gone = doc ? doc.numPages - cards.length : 0;
  const save = () => job.start(async (onProgress) => {
    const { openPdf, arrange, isSigned, pdfBlob, SIGNED_NOTE } = await import('../pdf/core');
    const pdf = await openPdf(picked.file);
    const signed = isSigned(pdf);
    onProgress(40);
    arrange(pdf, cards);
    return { outputs: [{ name: `${stem(picked.file.name)}-arranged.pdf`, blob: pdfBlob(await pdf.save()) }], message: `Saved with ${many(cards.length, 'page')}.`, notes: [...(gone ? ['The pages you removed are really gone from the new file, not just hidden.'] : []), ...(signed ? [SIGNED_NOTE] : [])] };
  });

  return (
    <>
      <DropCover on={dragging && !busy} />
      {(notice || problem) && <p className="ws-notice" role="alert">{notice || problem}</p>}
      {!picked || problem ? <DropBox accept=".pdf,application/pdf" label="Choose a PDF" onFiles={onFiles} /> : (
        <section aria-label="Pages">
          <div className="tl-bar">
            <strong title={picked.file.name}>{picked.file.name}</strong>
            <span>{doc ? `${many(cards.length, 'page')}${gone ? `, ${gone} removed` : ''}` : 'Opening…'}</span>
            <button type="button" className="ws-ghost" disabled={busy || !past.length} onClick={() => { reset(); setCards(past[past.length - 1]); setPast((p) => p.slice(0, -1)); }}><Undo2 size={14} /> Undo</button>
            <button type="button" className="ws-ghost" disabled={busy} onClick={() => { reset(); clear(); }}><RotateCcw size={14} /> Other PDF</button>
          </div>
          <p className="tl-tip">Drag a page to move it, or use the buttons under it. Click a page to read it.</p>
          <ol className="tl-pages">
            {doc && cards.map((c, i) => {
              const name = `page ${c.index + 1}`;
              return (
                <li key={c.index} className={held === i ? 'is-held' : ''} draggable={!busy}
                  onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', name); setPast((p) => [...p.slice(-49), cards]); setHeld(i); }}
                  onDragOver={(e) => { if (held === null) return; e.preventDefault(); if (held !== i) { move(held, i, false); setHeld(i); } }}
                  onDrop={(e) => { if (held !== null) e.preventDefault(); }}
                  onDragEnd={() => setHeld(null)}>
                  <button type="button" className="tl-look" onClick={() => setReading(c.index)} aria-label={`Read ${name}`}><Thumb doc={doc} index={c.index} turn={c.turn} /></button>
                  <span className="tl-num">{c.index + 1}</span>
                  <span className="tl-keys">
                    <button type="button" className="ws-x" disabled={busy || i === 0} onClick={() => move(i, i - 1)} aria-label={`Move ${name} earlier`} title="Move earlier"><ArrowLeft size={14} /></button>
                    <button type="button" className="ws-x" disabled={busy} onClick={() => change(cards.map((x) => (x === c ? { ...x, turn: (x.turn + 90) % 360 } : x)))} aria-label={`Turn ${name}`} title="Turn right"><RotateCw size={14} /></button>
                    <button type="button" className="ws-x" disabled={busy || cards.length === 1} onClick={() => change(cards.filter((x) => x !== c))} aria-label={`Remove ${name}`} title="Remove"><Trash2 size={14} /></button>
                    <button type="button" className="ws-x" disabled={busy || i === cards.length - 1} onClick={() => move(i, i + 1)} aria-label={`Move ${name} later`} title="Move later"><ArrowRight size={14} /></button>
                  </span>
                </li>
              );
            })}
          </ol>
          <div className={`tl-dock${changed ? '' : ' is-idle'}`}>
            <Results job={job} />
            <RunBar job={job} label="Save PDF" why={doc && !changed ? 'Move, turn or remove a page first.' : ''} disabled={!doc} onRun={save} />
          </div>
          {reading !== null && <Reader name={picked.file.name} shown={source ? { source } : { busy: true }} at={reading} onHidden={() => setReading(null)} />}
        </section>
      )}
      {picked && !problem && <MoreTools files={[picked.file]} except="arrange-pdf" />}
    </>
  );
};
export default ArrangePdf;
