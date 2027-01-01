/** The original and the finished file side by side. They move together, and what differs is marked. */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, Loader2, PanelRightClose, ZoomIn, ZoomOut } from 'lucide-react';
import { Info } from '../Info';
import { PageView, STEPS, shape } from '../Preview';
import type { Report } from './check';
import type { Box } from './inspect';
import { differences, sideOf, type Side } from './sides';

type Which = 'original' | 'converted';
type Shown = Side | { missing: string } | null;
type Mark = { box?: Box; what: string };
const ready = (s: Shown): s is Side => Boolean(s && 'source' in s);
/** More pages than this are not compared dot by dot. */
const MOST = 30;

export default function Compare({ file, output, report, onHidden }: { file: File; output: File; report: Report; onHidden: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null); const panes = { original: useRef<HTMLDivElement>(null), converted: useRef<HTMLDivElement>(null) };
  const [sides, setSides] = useState<Record<Which, Shown>>({ original: null, converted: null }); const [found, setFound] = useState<Mark[][] | null>(null);
  const [page, setPage] = useState(0); const [zoom, setZoom] = useState(1); const [room, setRoom] = useState(0); const [tab, setTab] = useState<Which>('converted');
  const exact = report.mode === 'original';

  useEffect(() => { const d = dialog.current!; if (!d.open) d.showModal(); const { overflow } = document.documentElement.style; document.documentElement.style.overflow = 'hidden'; return () => { document.documentElement.style.overflow = overflow; if (d.open) d.close(); }; }, []);
  useEffect(() => {
    let gone = false; const open: Side[] = [];
    void (async () => {
      for (const [which, f] of [['original', file], ['converted', output]] as const) {
        const side = await sideOf(f).catch((e): Shown => ({ missing: e instanceof Error ? e.message : 'This can’t be shown here.' }));
        if (ready(side)) { if (gone) { side.source.close(); return; } open.push(side); } else if (gone) return;
        setSides((s) => ({ ...s, [which]: side }));
      }
      // An exact copy has to look the same, so it is compared dot by dot.
      if (exact && open.length === 2 && open[0].source.sizes.length === open[1].source.sizes.length) {
        const list: Mark[][] = []; for (let i = 0; i < Math.min(MOST, open[0].source.sizes.length) && !gone; i += 1) list.push((await differences(open[0].source, open[1].source, i).catch((): Box[] => [])).map((box) => ({ box, what: 'Looks different' })));
        if (!gone) setFound(list);
      }
    })();
    return () => { gone = true; open.forEach((s) => s.source.close()); };
  }, [file, output, exact]);

  const { original, converted } = sides; const count = { original: ready(original) ? original.source.sizes.length : 0, converted: ready(converted) ? converted.source.sizes.length : 0 };
  /** What is marked on each page of the original. */
  const marks = useMemo(() => {
    const list: Mark[][] = Array.from({ length: count.original }, (_, i) => [...(found?.[i] ?? [])]); if (!ready(original)) return list;
    for (const s of report.spots) {
      const name = report.rows[s.place]?.name; const at = exact || !original.names ? [s.place] : original.names.flatMap((n, i) => (n === name ? [i] : []));
      for (const i of at) { const size = original.source.sizes[i]; if (size) list[i].push({ what: s.what, box: s.box && { x0: s.box.x0 / size.width, x1: s.box.x1 / size.width, y0: s.box.y0 / size.height, y1: s.box.y1 / size.height } }); }
    }
    return list;
  }, [count.original, found, original, report, exact]);
  const total = marks.reduce((n, m) => n + m.length, 0);

  /* ---- moving together ---- */
  /** Where this code put a side itself. Its own moves must not move the other side back. */
  const own = useRef<Partial<Record<Which, number>>>({});
  const pagesIn = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.rd-page')];
  /** Where a side stands: the page, and how far down it. */
  const place = (el: HTMLElement) => { const list = pagesIn(el); const top = el.scrollTop + 14; let i = 0; while (i < list.length - 1 && list[i + 1].offsetTop <= top) i += 1; const p = list[i]; return p ? i + Math.min(0.999, Math.max(0, (top - p.offsetTop) / p.offsetHeight)) : 0; };
  const other = (w: Which): Which => (w === 'original' ? 'converted' : 'original');
  const across = useCallback((at: number, from: number, to: number) => (from === to || !from || !to ? Math.min(at, Math.max(0, to - 0.001)) : (at / from) * to), []);
  const put = (w: Which, at: number) => { const el = panes[w].current; const list = el ? pagesIn(el) : []; const p = list[Math.min(list.length - 1, Math.floor(at))]; if (!el || !p) return; el.scrollTop = p.offsetTop - 14 + (at % 1) * p.offsetHeight; own.current[w] = el.scrollTop; };
  const onScroll = (w: Which) => {
    const el = panes[w].current!; const at = place(el); const last = el.scrollTop + el.clientHeight >= el.scrollHeight - 2 && el.scrollTop > 0;
    const now = Math.floor(last ? count[w] - 1 : at + 0.35); setPage(Math.min(Math.max(0, count.original ? count.original - 1 : count.converted - 1), w === 'original' || !count.original ? now : Math.floor(across(now, count.converted, count.original) + 0.001)));
    const mine = own.current[w]; delete own.current[w]; if (mine !== undefined && Math.abs(mine - el.scrollTop) < 2) return;
    const mate = panes[other(w)].current; if (!mate || !mate.clientHeight) return;
    if (last) { mate.scrollTop = mate.scrollHeight; own.current[other(w)] = mate.scrollTop; } else put(other(w), across(at, count[w], count[other(w)])); mate.scrollLeft = el.scrollWidth > el.clientWidth ? (el.scrollLeft / (el.scrollWidth - el.clientWidth)) * (mate.scrollWidth - mate.clientWidth) : 0;
  };
  const pages = count.original || count.converted; const go = (i: number) => { const at = Math.min(pages - 1, Math.max(0, i)); setPage(at); if (count.original) { put('original', at); put('converted', across(at, count.original, count.converted)); } else put('converted', at); };

  useLayoutEffect(() => { const el = dialog.current!.querySelector<HTMLElement>('.cm')!; const look = new ResizeObserver(() => setRoom(el.clientWidth)); look.observe(el); return () => look.disconnect(); }, []);
  const narrow = room > 0 && room < 720; const fit = Math.max(0, Math.min(760, (narrow ? room : room / 2) - (narrow ? 24 : 44))); const held = useRef<number | null>(null);
  const zoomTo = (by: 1 | -1) => { const el = panes[narrow ? tab : 'original'].current; held.current = el && pagesIn(el).length ? place(el) : null; setZoom((z) => STEPS[Math.min(STEPS.length - 1, Math.max(0, STEPS.indexOf(z) + by))]); };
  useLayoutEffect(() => { if (held.current === null) return; const at = held.current; held.current = null; const from = narrow ? tab : 'original'; put(from, at); put(other(from), across(at, count[from], count[other(from)])); }, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new zoom may move the pages
  const turn = (w: Which) => { const el = panes[tab].current; const at = el ? place(el) : 0; const from = tab; setTab(w); requestAnimationFrame(() => put(w, across(at, count[from], count[w]))); };
  /** Closing it first gives the focus back to the button that opened it. */
  const close = (e?: React.SyntheticEvent) => { e?.preventDefault(); dialog.current?.close(); onHidden(); };

  const pane = (w: Which, title: string, name: string) => {
    const side = sides[w];
    return (
      <section className="cm-side" hidden={narrow && tab !== w} aria-label={title}>
        <h3><span>{title}</span>{ready(side) && !side.exact && <small>approximate preview <Info about="this preview">Drawn here from the {w === 'original' ? 'original' : 'finished'} file. {/\.docx$/i.test(name) ? 'Word' : /\.(xlsx|csv)$/i.test(name) ? 'Excel' : 'Another program'} may place things a little differently.</Info></small>}</h3>
        <div className="rd-view" ref={panes[w]} onScroll={() => onScroll(w)} tabIndex={0} role="region" aria-label={`Pages of ${name}`}>
          {!side && <p className="rd-wait" role="status"><Loader2 size={20} className="tw-spin" aria-hidden="true" /> Opening…</p>}
          {side && 'missing' in side && <p className="rd-wait">{side.missing}</p>}
          {ready(side) && room > 0 && side.source.sizes.map((s, i) => (
            <figure key={i} className="rd-page" style={{ width: Math.round(fit * zoom) }}>
              <span className="cm-page" style={{ aspectRatio: shape(s) }}>
                <PageView source={side.source} index={i} width={Math.round(fit * zoom)} root={panes[w]} />
                {w === 'original' && marks[i]?.map((m, k) => <mark key={k} className={m.box ? 'cm-box' : 'cm-whole'} style={m.box && { left: `${m.box.x0 * 100}%`, top: `${m.box.y0 * 100}%`, width: `${(m.box.x1 - m.box.x0) * 100}%`, height: `${(m.box.y1 - m.box.y0) * 100}%` }}><span>{m.what}</span></mark>)}
              </span>
              <figcaption>{i + 1}{side.names?.[i] ? ` · ${side.names[i]}` : ''}</figcaption>
            </figure>
          ))}
        </div>
      </section>
    );
  };

  return createPortal(
    <dialog ref={dialog} className="rd" aria-label={`Compare ${file.name} with ${output.name}`} onCancel={close} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="rd-sheet is-wide">
        <header className="rd-head">
          <strong title={file.name}>{file.name}</strong>
          {pages > 1 && (
            <span className="rd-steps" role="group" aria-label="Pages">
              <button type="button" disabled={page === 0} onClick={() => go(page - 1)} aria-label="Previous page"><ChevronUp size={17} /></button>
              <output aria-live="polite">{page + 1} of {pages}</output>
              <button type="button" disabled={page >= pages - 1} onClick={() => go(page + 1)} aria-label="Next page"><ChevronDown size={17} /></button>
            </span>
          )}
          <span className="rd-steps" role="group" aria-label="Zoom">
            <button type="button" disabled={zoom === STEPS[0]} onClick={() => zoomTo(-1)} aria-label="Smaller"><ZoomOut size={16} /></button>
            <output>{Math.round(zoom * 100)}%</output>
            <button type="button" disabled={zoom === STEPS[STEPS.length - 1]} onClick={() => zoomTo(1)} aria-label="Bigger"><ZoomIn size={16} /></button>
          </span>
          <button type="button" className="rd-hide" onClick={close}><PanelRightClose size={17} aria-hidden="true" /> <span>Close</span></button>
        </header>
        <div className="cm-say">
          {narrow && <div className="cm-tabs" role="group" aria-label="Show">{(['original', 'converted'] as const).map((w) => <button key={w} type="button" aria-pressed={tab === w} onClick={() => turn(w)}>{w === 'original' ? 'Original' : 'Converted'}</button>)}</div>}
          <p role="status">{!original || !converted ? '' : total ? `${total} ${total === 1 ? 'place is' : 'places are'} marked on the original.` : exact ? (found ? 'No visible differences found.' : ready(original) && ready(converted) ? count.original === count.converted ? 'Looking for differences…' : 'The two have a different number of pages.' : 'The two can’t be compared here.') : 'Nothing missing was found. Spacing can differ.'}</p>
        </div>
        <div className={`cm${narrow ? ' is-narrow' : ''}`}>{pane('original', 'Original', file.name)}{pane('converted', 'Converted', output.name)}</div>
      </div>
    </dialog>,
    document.body,
  );
}
