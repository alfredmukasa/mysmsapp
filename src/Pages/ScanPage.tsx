/** Photos of paper pages, made flat and clean, in one PDF. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CircleAlert, Download, FileText, ImageUp, Maximize2, RotateCcw, RotateCw, ScanLine, ShieldCheck, Trash2, X } from 'lucide-react';
import { saveFinished } from '../api/saving';
import { noteDone } from '../workspace/activity';
import { Choice } from '../workspace/fields';
import { FileIcon } from '../workspace/fileVisuals';
import { canvasToBlob, loadPages, newCanvas, posed } from '../workspace/images';
import { Info } from '../workspace/Info';
import { PageTop } from '../workspace/PageTop';
import { DropBox } from '../workspace/DropBox';
import { useTouch } from '../workspace/useDrop';
import { DropAnywhere, PhotoButtons, StartBox } from '../workspace/PhotoDrop';
import { size } from '../workspace/plan';
import { LookButton } from '../workspace/Preview';
import { YourFiles } from '../workspace/YourFiles';
import { CornerStage } from '../workspace/scan/CornerStage';
import { findCorners, flatPage, scanPage, scansToPdf, wholePage, type Corners, type Finish, type Marks } from '../workspace/scan/page';
import { clearSession, loadSession, onSessionReset, saveSession } from '../workspace/session';
import { detectKind } from '../workspace/toolActions';
import { usePageTitle } from '../workspace/usePageTitle';
import { smallCopy, type Small } from '../workspace/useSmall';

const LINE = 'Photos of your pages, in one clean PDF.';
const START: Finish = { look: 'clean', paper: 'auto', as: 'pdf' };
type Sheet = Marks & { id: string; file: File; /** Null while it is being opened. */ small: Small | null };
type Made = { files: Array<{ name: string; blob: Blob; url: string }>; notes: string[] };

let counter = 0;
const newId = () => `p${Date.now().toString(36)}${(counter += 1)}`;
const stem = (name: string) => name.replace(/\.[^.]+$/, '');

/** The photo as it is turned, and the page that was found in it, in pixels of the original. */
function find(small: Small, turn: number) {
  const photo = posed(small.canvas, { turn });
  const k = (turn % 180 ? small.height : small.width) / photo.width;
  const seen = (findCorners(photo)?.map((p) => ({ x: p.x * k, y: p.y * k })) ?? null) as Corners | null;
  return { photo, k, width: photo.width * k, height: photo.height * k, seen };
}
/** The page as it lies in the photo: what someone marked, or what was found. */
function useLook({ small, turn, corners }: Sheet) {
  const found = useMemo(() => small && find(small, turn), [small, turn]);
  return useMemo(() => found && { ...found, corners: corners ?? found.seen ?? wholePage(found.width, found.height) }, [found, corners]);
}

/** Draws the finished page, a little after the last change. */
function useFlat(look: ReturnType<typeof useLook>, finish: Finish, most: number) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState('');
  const key = look ? JSON.stringify([look.corners, finish.look, finish.paper]) : '';
  useEffect(() => {
    if (!look) return undefined;
    let gone = false;
    const wait = window.setTimeout(async () => {
      const page = await flatPage(look.photo, look.corners.map((p) => ({ x: p.x / look.k, y: p.y / look.k })) as Corners, finish, most);
      const to = ref.current;
      if (gone || !to) return;
      to.width = page.width; to.height = page.height; to.getContext('2d')!.drawImage(page, 0, 0);
      setShown(key);
    }, 160);
    return () => { gone = true; window.clearTimeout(wait); };
  }, [look, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { ref, ready: Boolean(key) && shown === key };
}

function Card({ sheet, n, on, finish, onPick, onRemove }: { sheet: Sheet; n: number; on: boolean; finish: Finish; onPick: () => void; /** Not for the only page: Clear does that. */ onRemove?: () => void }) {
  const look = useLook(sheet);
  const { ref, ready } = useFlat(look, finish, 280);
  const unsure = look && !look.seen && !sheet.corners;
  return (
    <li>
    <button type="button" className={`sc-card${on ? ' is-on' : ''}${ready ? ' is-ready' : ''}`} aria-pressed={on} onClick={onPick} aria-label={`Page ${n}: ${sheet.file.name}${unsure ? '. The edges are not clear' : ''}`} title={sheet.file.name}>
      <span className="sc-paper">{look ? <canvas ref={ref} /> : <span className="route-spin" />}</span>
      <span className="sc-n">{n}{unsure && <i title="The edges are not clear" />}</span>
    </button>
    {onRemove && <button type="button" className="ws-x sc-x" aria-label={`Remove page ${n}`} title="Remove" onClick={onRemove}><X size={14} aria-hidden="true" /></button>}
    </li>
  );
}

function Editor({ sheet, finish, busy, set }: { sheet: Sheet; finish: Finish; busy: boolean; set: (change: Partial<Marks>) => void }) {
  const look = useLook(sheet);
  const { ref, ready } = useFlat(look, finish, 1000);
  if (!look) return <div className="tl-stage pe-wait" role="status"><span className="route-spin" aria-hidden="true" />Opening…</div>;
  const turn = (by: number) => set({ turn: (sheet.turn + by) % 360, corners: null });
  return (
    <>
      <CornerStage name={sheet.file.name} photo={look.photo} width={look.width} height={look.height} corners={look.corners} busy={busy} onCorners={(corners) => set({ corners })} />
      <div className={`ph-say${sheet.corners || look.seen ? '' : ' is-stop'}`} role="status">
        {sheet.corners || look.seen ? <Check size={16} aria-hidden="true" /> : <CircleAlert size={16} aria-hidden="true" />} {sheet.corners ? 'Set by hand' : look.seen ? 'Page found' : 'Edges not clear'}
        <Info about="the four dots">Each dot belongs on a corner of the page. Drag a dot if it is in the wrong place.</Info>
      </div>
      <div className="ph-bar">
        <button type="button" className="ws-ghost" disabled={busy} onClick={() => turn(270)} aria-label="Turn left" title="Turn left"><RotateCcw size={15} aria-hidden="true" /></button>
        <button type="button" className="ws-ghost" disabled={busy} onClick={() => turn(90)} aria-label="Turn right" title="Turn right"><RotateCw size={15} aria-hidden="true" /></button>
        <button type="button" className="ws-ghost" disabled={busy} onClick={() => set({ corners: wholePage(look.width, look.height) })}><Maximize2 size={14} aria-hidden="true" /> Whole photo</button>
        {sheet.corners && look.seen && <button type="button" className="ws-ghost" disabled={busy} onClick={() => set({ corners: null })}><ScanLine size={14} aria-hidden="true" /> Find the page</button>}
      </div>
      <figure className={`sc-result${ready ? '' : ' is-old'}`}><figcaption>Result</figcaption><canvas ref={ref} role="img" aria-label="The scanned page" /></figure>
    </>
  );
}

const ScanPage = () => {
  const touch = useTouch();
  usePageTitle('Scan a document', LINE);
  const [sheets, setSheets] = useState<Sheet[]>(() => loadSession<Sheet[]>('scan.sheets') ?? []);
  const [picked, setPicked] = useState('');
  const [finish, setFinish] = useState<Finish>(() => loadSession<Finish>('scan.finish') ?? START);
  const [made, setMade] = useState<Made | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const urls = useRef<string[]>([]);
  const alive = useRef(true);
  const line = useRef<Promise<void>>(Promise.resolve());
  const forget = () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; setMade(null); setError(''); };
  useEffect(() => { alive.current = true; return () => { alive.current = false; urls.current.forEach((u) => URL.revokeObjectURL(u)); }; }, []);
  useEffect(() => { if (sheets.length) saveSession('scan.sheets', sheets); else clearSession('scan.sheets'); saveSession('scan.finish', finish); }, [sheets, finish]);
  const clear = () => { forget(); setSheets([]); setPicked(''); setFinish(START); };
  useEffect(() => onSessionReset(clear), []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Opens them one after the other: large photos would fill the memory of a phone. */
  const open = (fresh: Sheet[]) => fresh.forEach((sheet) => {
    line.current = line.current.then(async () => {
      if (!alive.current) return;
      try {
        // Office scanners put several pages in one TIFF.
        const pages = /\.tiff?$/i.test(sheet.file.name) || sheet.file.type === 'image/tiff' ? await loadPages(sheet.file) : [];
        const parts: Sheet[] = [];
        for (const [n, page] of pages.length > 1 ? pages.entries() : []) {
          const { canvas, g } = newCanvas(page.width, page.height); g.drawImage(page, 0, 0);
          const file = new File([await canvasToBlob(canvas, 'image/jpeg', 0.95)], `${stem(sheet.file.name)}-${n + 1}.jpg`, { type: 'image/jpeg' });
          parts.push({ ...sheet, id: n ? newId() : sheet.id, file, small: await smallCopy(file, 1000) });
        }
        pages.forEach((p) => p.close());
        if (!parts.length) parts.push({ ...sheet, small: await smallCopy(sheet.file, 1000) });
        // It may have been moved, turned or taken away meanwhile.
        setSheets((now) => now.flatMap((s) => (s.id === sheet.id ? parts.map((p) => ({ ...p, turn: s.turn })) : [s])));
      } catch (e) {
        setSheets((now) => now.filter((s) => s.id !== sheet.id));
        setError(e instanceof Error ? e.message : `${sheet.file.name} could not be opened.`);
      }
    });
  });
  // Photos that were still being opened when someone left the page.
  useEffect(() => { open(sheets.filter((s) => !s.small)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const add = (files: File[]) => {
    if (busy) return;
    forget();
    const [good, bad] = [files.filter((f) => detectKind(f) === 'image'), files.filter((f) => detectKind(f) !== 'image')];
    if (bad.length) setError(`${bad.map((f) => f.name).join(', ')} ${bad.length > 1 ? 'are not photos' : 'is not a photo'}. Use JPG, PNG, TIFF or iPhone photos here.`);
    const fresh: Sheet[] = good.map((file) => ({ id: newId(), file, small: null, corners: null, turn: 0 }));
    if (!fresh.length) return;
    setSheets((now) => [...now, ...fresh]); setPicked(fresh[0].id); open(fresh);
  };
  const choose = (change: Partial<Finish>) => { if (busy) return; forget(); setFinish((now) => ({ ...now, ...change })); };

  const at = Math.max(0, sheets.findIndex((s) => s.id === picked));
  const sheet = sheets[at] as Sheet | undefined;
  const mark = (change: Partial<Marks>) => { if (busy || !sheet) return; forget(); setSheets((now) => now.map((s) => (s.id === sheet.id ? { ...s, ...change } : s))); };
  const move = (by: number) => { forget(); setPicked(sheet!.id); setSheets((now) => { const next = [...now]; const i = next.findIndex((s) => s.id === sheet!.id); [next[i], next[i + by]] = [next[i + by], next[i]]; return next; }); };
  const drop = (one: Sheet) => { forget(); if (one === sheet) setPicked((sheets[at + 1] ?? sheets[at - 1])?.id ?? ''); else setPicked(sheet!.id); setSheets((now) => now.filter((s) => s.id !== one.id)); };

  const opening = sheets.some((s) => !s.small);
  const count = `${sheets.length} page${sheets.length === 1 ? '' : 's'}`;
  const go = async () => {
    forget(); setBusy(true); setProgress(0);
    try {
      const files: Array<{ name: string; blob: Blob }> = [];
      // The same corners as on the screen, so the file is what someone saw.
      const pages = sheets.map((s) => ({ ...s, corners: s.corners ?? find(s.small!, s.turn).seen }));
      const missed = pages.flatMap((p, n) => (p.corners ? [] : [n + 1]));
      if (finish.as === 'pdf') {
        files.push({ name: pages.length === 1 ? `${stem(pages[0].file.name)}-scan.pdf` : 'scan.pdf', blob: await scansToPdf(pages, finish, setProgress) });
      } else {
        for (const [n, one] of pages.entries()) {
          const canvas = await scanPage(one.file, one, finish);
          files.push({ name: sheets.length === 1 ? `${stem(one.file.name)}-scan.jpg` : `scan-${String(n + 1).padStart(2, '0')}.jpg`, blob: await canvasToBlob(canvas, 'image/jpeg', 0.9) });
          setProgress(Math.round(((n + 1) / sheets.length) * 95));
        }
        if (files.length > 1) {
          const { default: JSZip } = await import('jszip');
          const zip = new JSZip(); files.forEach((f) => zip.file(f.name, f.blob));
          files.unshift({ name: 'scans.zip', blob: await zip.generateAsync({ type: 'blob' }) });
        }
      }
      if (!alive.current) return;
      const done = files.map((f) => ({ ...f, url: URL.createObjectURL(f.blob) }));
      urls.current = done.map((f) => f.url);
      setMade({ files: done, notes: missed.length ? [`Edges not clear on page ${missed.join(', ')}: the whole photo was used.`] : [] });
      const own = files.filter((f) => f.name !== 'scans.zip');
      void saveFinished(own, 'scan'); void noteDone('scan', `Scanned ${count}`, own[0].name, own);
    } catch (e) { setError(e instanceof Error ? e.message : 'The pages could not be scanned.'); } finally { if (alive.current) setBusy(false); }
  };

  return (
    <main className="ws">
      <DropAnywhere art="scan" onFiles={add} />
      <PageTop title="Scan a document" line={LINE} Icon={ScanLine} from={{ Icon: ImageUp, label: sheets.length > 1 ? `${sheets.length} PHOTOS` : 'PHOTO' }} to={{ Icon: FileText, label: finish.as.toUpperCase() }} />
      {error && <p className="ws-notice" role="alert">{error}</p>}
      {!sheet ? (
        <div className="ws-grid is-start">
          <StartBox art="scan" title="Add your pages" info="One photo for each page. A page on a darker table is found best." action={<PhotoButtons button="Add photos" multiple onFiles={add} />} />
          <YourFiles first="scan" />
        </div>
      ) : (
        <div className="ws-grid sc">
          <section className="ws-list" aria-label="Pages">
            <DropBox art="scan" small title={touch ? 'More pages' : 'Drop photos here'} action={<PhotoButtons button="Add" multiple onFiles={add} />} />
            <div className="ws-list-head"><strong>Pages <span>{sheets.length}</span></strong><button type="button" className="ws-ghost" disabled={busy} onClick={clear}><Trash2 size={14} aria-hidden="true" /> Clear</button></div>
            <ol className="sc-cards">{sheets.map((s, n) => <Card key={s.id} sheet={s} n={n + 1} on={s === sheet} finish={finish} onPick={() => setPicked(s.id)} onRemove={sheets.length > 1 && !busy ? () => drop(s) : undefined} />)}</ol>
            {sheets.length > 1 && (
              <div className="ph-bar sc-moves">
                <button type="button" className="ws-ghost" disabled={busy || !at} onClick={() => move(-1)} aria-label={`Move page ${at + 1} earlier`} title="Move earlier"><ArrowLeft size={15} aria-hidden="true" /></button>
                <span>Move page {at + 1}</span>
                <button type="button" className="ws-ghost" disabled={busy || at === sheets.length - 1} onClick={() => move(1)} aria-label={`Move page ${at + 1} later`} title="Move later"><ArrowRight size={15} aria-hidden="true" /></button>
              </div>
            )}
            <div className="ws-panel qr-form ph-make">
              <fieldset className="ws-settings" disabled={busy}>
                <Choice<Finish['look']> label="Clean-up" value={finish.look} onChange={(look) => choose({ look })} options={[['clean', 'Colour'], ['grey', 'Grey'], ['ink', 'Black and white'], ['photo', 'None']]} />
                <Choice<Finish['paper']> label="Paper" value={finish.paper} onChange={(paper) => choose({ paper })} options={[['auto', 'As it is'], ['a4', 'A4'], ['letter', 'Letter']]} />
                <Choice<Finish['as']> label="Save as" value={finish.as} onChange={(as) => choose({ as })} options={[['pdf', sheets.length > 1 ? 'One PDF' : 'PDF'], ['jpg', 'JPG']]} />
              </fieldset>
              <button type="button" className="ws-btn" onClick={go} disabled={busy || opening}>{busy ? `Working… ${progress}%` : opening ? 'Opening the photos…' : `Scan ${count}`}</button>
              {made && (
                <div className="ph-made" role="status" aria-label="Finished"><div>
                  {made.files.map((f) => <div key={f.url} className="ws-res"><a className="ws-result" href={f.url} download={f.name}><FileIcon name={f.name} size={18} /><span>{f.name}</span><small>{size(f.blob.size)}</small><Download size={15} aria-hidden="true" /></a><LookButton name={f.name} blob={f.blob} /></div>)}
                  {made.notes.map((n) => <p key={n} className="tl-note">{n}</p>)}
                </div></div>
              )}
            </div>
          </section>
          <div className="sh-stack"><section className="ws-panel pe" aria-label={`Page ${at + 1}`}><Editor key={sheet.id} sheet={sheet} finish={finish} busy={busy} set={mark} /></section><YourFiles first="scan" /></div>
        </div>
      )}
      <p className="tl-safe"><ShieldCheck size={16} aria-hidden="true" /><span>Done here, on your device.</span></p>
    </main>
  );
};
export default ScanPage;
