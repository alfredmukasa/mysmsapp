/**
 * Looking at a file before working on it: a small preview beside the files, and a large one that
 * slides in from the side and tucks itself away again. Everything is drawn on the person's own device.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Expand, Eye, Loader2, PanelRightClose, ZoomIn, ZoomOut } from 'lucide-react';
import { FileIcon } from './fileVisuals';
import type { Sheet as Table } from './office/book';
import { SheetView } from './SheetView';

type Size = { width: number; height: number };
/** Something with pages: a PDF, or one or more pictures. */
const PICTURE = /\.(png|jpe?g|jfif|webp|gif|bmp|avif|heic|heif|svg|ico|tiff?)$/i;
const kindOf = (f: File): 'pdf' | 'word' | 'sheet' | 'mail' | 'picture' | null => {
  if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) return 'pdf';
  if (/\.docx$/i.test(f.name)) return 'word';
  if (/\.(xlsx|xlsm|xltx|csv|tsv)$/i.test(f.name)) return 'sheet';
  if (/\.(eml|msg)$/i.test(f.name)) return 'mail';
  return PICTURE.test(f.name) || (f.type.startsWith('image/') && !/\.\w+$/.test(f.name)) ? 'picture' : null;
};

export type Source = { sizes: Size[]; doc?: PDFDocumentProxy; pictures?: string[]; close: () => void };

const A4: Size = { width: 595, height: 842 };
export const shape = (s: Size) => s.width / s.height || 1;

export async function openPages(file: Blob): Promise<Source> {
  const { readPdf } = await import('./pdf/pdfjs');
  const doc = await readPdf(file);
  const sizeOf = async (n: number): Promise<Size> => { try { const { width, height } = (await doc.getPage(n)).getViewport({ scale: 1 }); return { width, height }; } catch { return A4; } };
  // Knowing every size first keeps the pages still while someone scrolls. In a very long PDF they are taken to be like the first.
  const sizes = doc.numPages <= 600 ? await Promise.all(Array.from({ length: doc.numPages }, (_, i) => sizeOf(i + 1))) : new Array<Size>(doc.numPages).fill(await sizeOf(1));
  return { doc, sizes, close: () => { void doc.destroy(); } };
}

const measure = (src: string) => new Promise<Size>((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve({ width: img.naturalWidth || 800, height: img.naturalHeight || 600 });
  img.onerror = () => reject(new Error('This picture can’t be shown.'));
  img.src = src;
});
async function openPicture(file: File): Promise<Source> {
  const made: string[] = [];
  const close = () => made.forEach((u) => URL.revokeObjectURL(u));
  try {
    if (!/\.(heic|heif|tiff?)$/i.test(file.name)) made.push(URL.createObjectURL(file));
    else {
      // Most browsers can't show these by themselves.
      const { loadPages, newCanvas, canvasToBlob } = await import('./images');
      for (const page of await loadPages(file)) {
        const shrink = Math.min(1, 2400 / Math.max(page.width, page.height));
        const { canvas, g } = newCanvas(page.width * shrink, page.height * shrink);
        g.drawImage(page, 0, 0, canvas.width, canvas.height);
        page.close();
        made.push(URL.createObjectURL(await canvasToBlob(canvas, 'image/jpeg', 0.9)));
      }
    }
    return { pictures: made, sizes: await Promise.all(made.map(measure)), close };
  } catch (e) { close(); throw e; }
}

/** One page. It is drawn when it comes near the screen and let go again when it is far away, so a long PDF stays light. */
export const PageView = ({ source, index, width, root }: { source: Source; index: number; width: number; root?: React.RefObject<HTMLElement> }) => {
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const { doc, pictures } = source;
  const size = source.sizes[index];
  useEffect(() => {
    if (!doc) return undefined;
    const look = new IntersectionObserver(([e]) => setNear(e.isIntersecting), { root: root?.current ?? null, rootMargin: '90%' });
    look.observe(box.current!);
    return () => look.disconnect();
  }, [doc, root]);
  useEffect(() => {
    const holder = box.current!;
    if (!doc) return undefined;
    if (!near) { holder.replaceChildren(); return undefined; }
    let gone = false;
    // A short wait, so pages that only fly past are never drawn.
    const timer = setTimeout(async () => {
      try {
        const page = await doc.getPage(index + 1);
        const { pageCanvas } = await import('./pdf/toText');
        if (gone) return;
        const across = Math.min(2600, width * Math.min(window.devicePixelRatio || 1, 2));
        const canvas = await pageCanvas(page, across * Math.max(1, 1 / shape(size)));
        if (!gone) holder.replaceChildren(canvas);
      } catch { /* the page keeps its place and its number */ }
    }, holder.childElementCount ? 160 : 60);
    return () => { gone = true; clearTimeout(timer); };
  }, [doc, near, index, width, size]);
  if (pictures) return <span className="pv-sheet"><img src={pictures[index]} alt="" loading="lazy" draggable={false} /></span>;
  return <span ref={box} className="pv-sheet" />;
};

/* ---- the large one ---- */

type Shown = { source?: Source; text?: string; tables?: Table[]; busy?: boolean; media?: { url: string; sound: boolean } };
/** The words of a file whose real pages are laid out later, when someone wants to read them. */
const wordsOf = async (file: File, kind: 'word' | 'mail') => {
  if (kind === 'word') return (await import('./toolActions')).docxPreview(file);
  const [{ readMail }, { mailToText }] = await Promise.all([import('./office/readMail'), import('./office/mailTo')]);
  return (await mailToText(await readMail(file))).text;
};
const pagesOf = async (file: File, kind: 'word' | 'mail') => {
  if (kind === 'word') return (await (await import('./pdf/wordToPdf')).wordToPdf(file)).bytes;
  const [{ readMail }, { mailToPdf }, { usualPaper }] = await Promise.all([import('./office/readMail'), import('./office/mailTo'), import('./paperSize')]);
  return (await mailToPdf(await readMail(file), { paper: usualPaper(), attached: 'list', title: file.name })).bytes;
};
export const STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

/** Slides in over the page. Esc, the button, the handle on its edge or a click beside it hides it again. */
export function Reader({ name, shown: { source, text, tables, busy, media }, at, onPage, onHidden }: { name: string; shown: Shown; /** The page to open on, counted from 0. */ at: number; onPage?: (index: number) => void; onHidden: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  const [page, setPage] = useState(at);
  const [zoom, setZoom] = useState(1);
  const [room, setRoom] = useState<Size>({ width: 0, height: 0 });
  const count = source?.sizes.length ?? 0;
  const done = useRef(onHidden); done.current = onHidden;
  const told = useRef(onPage); told.current = onPage;

  useEffect(() => {
    const d = dialog.current!;
    if (!d.open) d.showModal();
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = overflow; if (d.open) d.close(); };
  }, []);
  const hide = useCallback(() => setLeaving(true), []);
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = setTimeout(() => done.current(), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260);
    return () => clearTimeout(timer);
  }, [leaving]);

  useLayoutEffect(() => {
    const el = view.current!;
    const look = new ResizeObserver(() => setRoom({ width: el.clientWidth, height: el.clientHeight }));
    look.observe(el);
    return () => look.disconnect();
  }, []);

  const go = useCallback((index: number, smooth = false) => {
    const el = view.current; const sheet = el?.querySelectorAll<HTMLElement>('.rd-page')[index];
    if (el && sheet) el.scrollTo({ top: sheet.offsetTop - 18, behavior: smooth ? 'smooth' : 'auto' });
  }, []);
  // Start on the page that was clicked, once there is something to scroll.
  const started = useRef(false);
  useLayoutEffect(() => { if (!started.current && count && room.width) { started.current = true; go(at); } }, [count, room.width, at, go]);

  const onScroll = () => {
    const el = view.current!;
    const line = el.scrollTop + el.clientHeight * 0.4;
    let now = 0;
    for (const [i, s] of el.querySelectorAll<HTMLElement>('.rd-page').entries()) { if (s.offsetTop > line) break; now = i; }
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2 && el.scrollTop > 0) now = count - 1;
    if (started.current && now !== page) { setPage(now); told.current?.(now); }
  };
  useEffect(() => { rail.current?.children[page]?.scrollIntoView({ block: 'nearest' }); }, [page]);

  // Zooming keeps the same words in the middle of the screen.
  const middle = useRef<number | null>(null);
  const zoomTo = (by: 1 | -1) => {
    const el = view.current!;
    middle.current = (el.scrollTop + el.clientHeight / 2) / el.scrollHeight;
    setZoom((z) => STEPS[Math.min(STEPS.length - 1, Math.max(0, STEPS.indexOf(z) + by))]);
  };
  useLayoutEffect(() => {
    const el = view.current!;
    if (middle.current !== null) { el.scrollTop = middle.current * el.scrollHeight - el.clientHeight / 2; el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2; }
    middle.current = null;
  }, [zoom]);

  const fit = Math.min(900, Math.max(0, room.width - (room.width < 600 ? 24 : 72)));
  // A picture fits inside the screen and is never blown up. A page of a PDF fills the width, so it can be read.
  const widthOf = (s: Size) => Math.round((source?.pictures ? Math.min(fit, s.width, Math.max(200, room.height - 90) * shape(s)) : fit) * zoom);
  const step = (by: 1 | -1) => go(Math.min(count - 1, Math.max(0, page + by)), true);

  return createPortal(
    <dialog ref={dialog} className={`rd${leaving ? ' is-leaving' : ''}`} aria-label={`Preview of ${name}`}
      onCancel={(e) => { e.preventDefault(); hide(); }} onClick={(e) => { if (e.target === e.currentTarget) hide(); }}>
      <div className="rd-sheet">
        <button type="button" className="rd-grip" onClick={hide} aria-label="Hide preview" title="Hide preview"><ChevronRight size={18} aria-hidden="true" /></button>
        <header className="rd-head">
          <FileIcon name={name} size={20} />
          <strong title={name}>{name}</strong>
          {count > 1 && (
            <span className="rd-steps" role="group" aria-label="Pages">
              <button type="button" disabled={page === 0} onClick={() => step(-1)} aria-label="Previous page"><ChevronUp size={17} /></button>
              <output aria-live="polite">{page + 1} of {count}</output>
              <button type="button" disabled={page === count - 1} onClick={() => step(1)} aria-label="Next page"><ChevronDown size={17} /></button>
            </span>
          )}
          {source && (
            <span className="rd-steps" role="group" aria-label="Zoom">
              <button type="button" disabled={zoom === STEPS[0]} onClick={() => zoomTo(-1)} aria-label="Smaller"><ZoomOut size={16} /></button>
              <output>{Math.round(zoom * 100)}%</output>
              <button type="button" disabled={zoom === STEPS[STEPS.length - 1]} onClick={() => zoomTo(1)} aria-label="Bigger"><ZoomIn size={16} /></button>
            </span>
          )}
          <button type="button" className="rd-hide" onClick={hide}><PanelRightClose size={17} aria-hidden="true" /> <span>Hide</span></button>
        </header>
        <div className="rd-body">
          {source && count > 1 && (
            <div className="rd-rail" ref={rail}>
              {source.sizes.map((s, i) => (
                <button key={i} type="button" className={i === page ? 'is-on' : ''} aria-current={i === page ? 'true' : undefined} aria-label={`Go to page ${i + 1}`} onClick={() => go(i)}>
                  <span className="rd-small" style={{ aspectRatio: shape(s) }}><PageView source={source} index={i} width={92} root={rail} /></span>
                  {i + 1}
                </button>
              ))}
            </div>
          )}
          {/* It can hold the focus, so the arrow keys scroll it. */}
          <div className="rd-view" ref={view} onScroll={onScroll} tabIndex={0} role="region" aria-label="Pages of the file">
            {busy && <p className="rd-wait" role="status"><Loader2 size={20} className="tw-spin" aria-hidden="true" /> Opening…</p>}
            {text !== undefined && <article className="rd-text">{text || 'There are no words in this file.'}</article>}
            {tables && <SheetView sheets={tables} />}
            {media && (media.sound ? <audio className="rd-media" src={media.url} controls /> : <video className="rd-media" src={media.url} controls playsInline />)}
            {source && room.width > 0 && source.sizes.map((s, i) => (
              <figure key={i} className="rd-page" style={{ width: widthOf(s) }}>
                <span style={{ aspectRatio: shape(s) }}><PageView source={source} index={i} width={widthOf(s)} root={view} /></span>
                {count > 1 && <figcaption>{i + 1}</figcaption>}
              </figure>
            ))}
          </div>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

const SOUND = /\.(mp3|m4a|aac|wav|flac|ogg|oga|opus)$/i;
const VIDEO = /\.(mp4|m4v|mov|webm|ogv)$/i;
const WORDS = /\.(txt|md|srt|vtt)$/i;
/** More than this is not fetched only to look at it. */
const MOST = 200 * 1024 ** 2;
export const canLook = (name: string, bytes: number) => bytes <= MOST && Boolean(SOUND.test(name) || VIDEO.test(name) || WORDS.test(name) || kindOf(new File([], name)));

async function largeOf(file: File): Promise<Shown & { close?: () => void }> {
  const kind = kindOf(file);
  if (SOUND.test(file.name) || VIDEO.test(file.name)) { const url = URL.createObjectURL(file); return { media: { url, sound: SOUND.test(file.name) }, close: () => URL.revokeObjectURL(url) }; }
  if (kind === 'sheet') return { tables: (await (await import('./office/readBook')).readBook(file)).sheets };
  if (!kind) return { text: await file.text() };
  const source = kind === 'picture' ? await openPicture(file) : await openPages(kind === 'pdf' ? file : new Blob([(await pagesOf(file, kind)) as BlobPart], { type: 'application/pdf' }));
  return { source, close: source.close };
}
/** Opens one file large, straight away. `load` gives the file, wherever it is. */
export function LookAt({ name, load, onHidden }: { name: string; load: () => Promise<File>; onHidden: () => void }) {
  const [shown, setShown] = useState<Shown>({ busy: true });
  const first = useRef(load);
  useEffect(() => {
    let gone = false; let close: (() => void) | undefined;
    first.current().then(largeOf).then(({ close: end, ...what }) => { if (gone) end?.(); else { close = end; setShown(what); } }, () => { if (!gone) setShown({ text: 'This file can’t be shown here. You can still download it.' }); });
    return () => { gone = true; close?.(); };
  }, []);
  return <Reader name={name} shown={shown} at={0} onHidden={onHidden} />;
}

/* ---- the small one ---- */

/** The eye beside a finished file: a look at it before it is downloaded. */
export function LookButton({ name, blob, className = 'ws-eye' }: { name: string; blob: Blob; className?: string }) {
  const [open, setOpen] = useState(false);
  if (!canLook(name, blob.size)) return null;
  return (
    <>
      <button type="button" className={className} aria-label={`Look at ${name}`} title="Look" onClick={() => setOpen(true)}><Eye size={17} strokeWidth={1.8} aria-hidden="true" /></button>
      {open && <LookAt name={name} load={async () => new File([blob], name, { type: blob.type })} onHidden={() => setOpen(false)} />}
    </>
  );
}

/** The preview pushes the settings below it down when it appears. During a press that would pull a button away from under
    the finger and the click would be lost, so it waits for the release, and never longer than a second. */
function afterPress() {
  let pressed = false; let waiting: (() => void) | undefined; let timer = 0;
  const down = (e: PointerEvent) => { pressed = e.button === 0; };
  const go = () => { clearTimeout(timer); const run = waiting; waiting = undefined; run?.(); };
  // The click itself comes right after the release.
  const up = () => { pressed = false; if (waiting) { clearTimeout(timer); timer = window.setTimeout(go); } };
  document.addEventListener('pointerdown', down, true); document.addEventListener('pointerup', up, true); document.addEventListener('pointercancel', up, true);
  return {
    run: (what: () => void) => { if (!pressed) { what(); return; } waiting = what; clearTimeout(timer); timer = window.setTimeout(go, 1000); },
    stop: () => { clearTimeout(timer); waiting = undefined; document.removeEventListener('pointerdown', down, true); document.removeEventListener('pointerup', up, true); document.removeEventListener('pointercancel', up, true); },
  };
}

const ROW = 40;
/** The preview beside the files. Clicking any page opens it large. Give it a `key`, so another file starts afresh. */
export const canPreview = (file: File) => kindOf(file) !== null;
export function Preview({ file, about, title }: { file: File; /** Shown when there is nothing to look at, such as “PDF · 2 MB”. */ about: string; /** In the place of the word Preview. */ title?: React.ReactNode }) {
  const kind = kindOf(file);
  const [shown, setShown] = useState<Shown>({ busy: kind !== null });
  const [at, setAt] = useState<number | null>(null);
  const last = useRef(0);
  const [seen, setSeen] = useState(false);
  const { source, text, tables } = shown;
  const later = kind === 'word' || kind === 'mail';
  const row = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let gone = false; let open: Source | undefined; const press = afterPress();
    const show = (what: Shown) => { if (!gone) press.run(() => setShown(what)); };
    const keep = (s: Source) => { if (gone) s.close(); else { open = s; show({ source: s }); } };
    const none = () => show({});
    if (kind === 'pdf') openPages(file).then(keep, none);
    else if (kind === 'picture') openPicture(file).then(keep, none);
    else if (kind === 'word' || kind === 'mail') wordsOf(file, kind).then((t) => show({ text: t }), none);
    else if (kind === 'sheet') import('./office/readBook').then(({ readBook }) => readBook(file)).then(({ sheets }) => show({ tables: sheets }), none);
    else none();
    return () => { gone = true; press.stop(); open?.close(); };
  }, [file, kind]);

  // A Word file or an email shows its words at once. Its real pages are laid out only when someone wants to read them.
  const [pages, setPages] = useState<Shown | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => () => pages?.source?.close(), [pages]);
  const open = (index: number) => {
    last.current = index; setAt(index); setSeen(true);
    if ((kind !== 'word' && kind !== 'mail') || pages) return;
    setPages({ busy: true });
    void (async () => {
      try {
        const made = await openPages(new Blob([(await pagesOf(file, kind)) as BlobPart], { type: 'application/pdf' }));
        if (alive.current) setPages({ source: made }); else made.close();
      } catch { if (alive.current) setPages({ text: text ?? '' }); }
    })();
  };

  const count = source?.sizes.length ?? 0;
  const can = Boolean(source) || text !== undefined || tables !== undefined;
  return (
    <>
      <div className="ws-panel pv">
        <div className="ws-panel-head">
          {title || <span>Preview</span>}
          {count > 0 && <em>{source!.pictures && count === 1 ? `${source!.sizes[0].width}×${source!.sizes[0].height}` : `${count} page${count === 1 ? '' : 's'}`}</em>}
          {can && <button type="button" className="ws-ghost" onClick={() => open(last.current)}><Expand size={14} aria-hidden="true" /> Open</button>}
        </div>
        <div className="ws-preview">
          {shown.busy && <div className="ws-empty"><Loader2 size={20} className="tw-spin" /></div>}
          {source && (
            <button type="button" className="pv-main" style={{ '--shape': shape(source.sizes[0]) } as React.CSSProperties} onClick={() => open(0)} aria-label={count > 1 ? 'Read page 1' : 'See it large'}>
              <PageView source={source} index={0} width={340} />
              <i aria-hidden="true"><Expand size={15} /></i>
            </button>
          )}
          {source && count > 1 && (
            <div className="ws-pages" role="group" aria-label="More pages" ref={row}>
              {source.sizes.slice(1, ROW).map((s, i) => (
                <button key={i} type="button" onClick={() => open(i + 1)} aria-label={`Read page ${i + 2}`}>
                  <span style={{ aspectRatio: shape(s) }}><PageView source={source} index={i + 1} width={64} root={row} /></span>{i + 2}
                </button>
              ))}
              {count > ROW && <button type="button" className="ws-more" onClick={() => open(ROW)}>+{count - ROW} more</button>}
            </div>
          )}
          {text !== undefined && <button type="button" className="pv-words" onClick={() => open(0)} aria-label={kind === 'mail' ? 'Read this email' : 'Read this Word file'}><span>{text || 'No text.'}</span></button>}
          {tables && <button type="button" className="pv-words" onClick={() => open(0)} aria-label="See the whole table"><SheetView sheets={tables} most={[14, 7]} small /></button>}
          {!shown.busy && !can && <div className="ws-empty"><FileIcon name={file.name} size={40} /><span>{about}</span></div>}
        </div>
      </div>
      {/* Once it has been hidden, a handle stays at the edge of the screen to bring it back on the same page. */}
      {seen && at === null && can && createPortal(<button type="button" className="rd-tab" onClick={() => open(last.current)} aria-label="Show preview" title="Show preview"><ChevronLeft size={18} aria-hidden="true" /></button>, document.body)}
      {at !== null && <Reader name={file.name} shown={later ? pages ?? { busy: true } : shown} at={at} onPage={(i) => { last.current = i; }} onHidden={() => setAt(null)} />}
    </>
  );
}
