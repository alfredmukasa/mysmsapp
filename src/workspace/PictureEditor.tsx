/** Resize, crop and rotate a picture, and see it change. It takes the place of the preview on Convert. */
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Crop, FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw, Scaling, Undo2 } from 'lucide-react';
import { READY, SHEETS, centred, changesIn, editPlan, frameOf, isStretched, keptOf, ratioOf, readySize, sizeProblem, startEdit, turned, type Edit, type SaveAs, type Shape, type Tab, type Unit } from './edit';
import { Choice, Colour, Field, NumberBox, Slider, TextBox, Tick } from './fields';
import { outType, posed, type Box, type Fit } from './images';
import type { ToolOptions } from './toolActions';
import { useSmall, type Small } from './useSmall';

type Part = { options: ToolOptions; set: (change: Partial<ToolOptions>) => void };
const MIN = 8;
const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high));
const sameBox = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/* ---- the picture ---- */

function Stage({ name, small, options: o, set, busy }: Part & { name: string; small: Small; busy: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const shown = useRef<HTMLCanvasElement>(null);
  const grab = useRef<{ edge: string; x: number; y: number; box: Box } | null>(null);
  useEffect(() => {
    const canvas = shown.current; if (!canvas) return;
    const made = posed(small.canvas, { turn: o.turn, mirror: o.mirror, tilt: o.tilt });
    canvas.width = made.width; canvas.height = made.height;
    canvas.getContext('2d')!.drawImage(made, 0, 0);
  }, [small, o.turn, o.mirror, o.tilt]);

  const full = frameOf(o, small.width, small.height);
  const box = keptOf(o, full.width, full.height);
  const live = o.tab === 'crop' && !busy;
  // Outside of Crop, the part that a new size trims away is dark too.
  const kept = o.tab === 'crop' || sizeProblem(o) ? box : (() => { const p = editPlan(o, small.width, small.height); return { ...p.crop, x: p.crop.x + box.x, y: p.crop.y + box.y }; })();
  const change = (next: Box) => set({ crop: fitBox(next, full) });

  const onMove = (e: React.PointerEvent) => {
    const g = grab.current; const frame = stage.current;
    if (!g || !frame) return;
    const scale = full.width / frame.clientWidth;
    const dx = (e.clientX - g.x) * scale; const dy = (e.clientY - g.y) * scale;
    const b = g.box;
    if (g.edge === 'move') { change({ ...b, x: b.x + dx, y: b.y + dy }); return; }
    const west = g.edge.includes('w'); const north = g.edge.includes('n');
    const right = b.x + b.width; const bottom = b.y + b.height;
    // The corner across from the one being dragged stays where it is.
    let width = clamp(west ? b.width - dx : b.width + dx, MIN, west ? right : full.width - b.x);
    let height = clamp(north ? b.height - dy : b.height + dy, MIN, north ? bottom : full.height - b.y);
    const ratio = ratioOf(o.shape);
    if (ratio) { width = Math.min(width, height * ratio, (north ? bottom : full.height - b.y) * ratio); height = width / ratio; }
    change({ width, height, x: west ? right - width : b.x, y: north ? bottom - height : b.y });
  };
  const start = (edge: string) => (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    (e.currentTarget.closest('.tl-box') as HTMLElement | null)?.focus({ preventScroll: true });
    stage.current?.setPointerCapture(e.pointerId);
    grab.current = { edge, x: e.clientX, y: e.clientY, box };
  };
  const drop = () => { grab.current = null; };
  const onKey = (e: React.KeyboardEvent) => {
    const step = (e.shiftKey ? 0.05 : 0.01) * full.width || 1;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by) { e.preventDefault(); change({ ...box, x: box.x + by[0], y: box.y + by[1] }); }
  };
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const place = (b: Box) => ({ left: pct(b.x, full.width), top: pct(b.y, full.height), width: pct(b.width, full.width), height: pct(b.height, full.height) });
  return (
    <div className="tl-stage">
      <div ref={stage} className={`tl-crop${live ? ' is-live' : ''}`} onPointerMove={onMove} onPointerUp={drop} onPointerCancel={drop}>
        <canvas ref={shown} role="img" aria-label={name} />
        {!sameBox(kept, { x: 0, y: 0, ...full }) && <div className="tl-dim" aria-hidden="true"><div style={place(kept)} /></div>}
        {live && (
          <div className="tl-box" role="group" tabIndex={0} aria-label="The part to keep. Move it with the arrow keys." onPointerDown={start('move')} onKeyDown={onKey} style={place(box)}>
            {['nw', 'ne', 'sw', 'se'].map((c) => <i key={c} className={`is-${c}`} onPointerDown={start(c)} />)}
          </div>
        )}
      </div>
    </div>
  );
}
const fitBox = (b: Box, full: { width: number; height: number }): Box => {
  const width = Math.round(clamp(b.width, MIN, full.width)); const height = Math.round(clamp(b.height, MIN, full.height));
  return { width, height, x: Math.round(clamp(b.x, 0, full.width - width)), y: Math.round(clamp(b.y, 0, full.height - height)) };
};

/* ---- the settings ---- */

const FITS: Array<[Fit, string]> = [['crop', 'Trim edges'], ['max', 'Fit inside'], ['pad', 'Add edges'], ['scale', 'Stretch']];
const Shapes = ({ options: o, set, list = FITS }: Part & { list?: typeof FITS }) => (
  <>
    <Choice label="If the shape is different" value={o.fit} onChange={(fit) => set({ fit })} options={list} />
    {o.fit === 'pad' && <Colour label="Colour of the edges" value={o.background} onChange={(background) => set({ background })} />}
  </>
);

const Size = ({ options: o, set }: Part) => (
  <>
    <Choice label="Size in" value={o.how} onChange={(how) => set({ how, fit: how === 'print' ? 'crop' : o.fit })} options={[['pixels', 'Pixels'], ['percent', 'Percent'], ['print', 'Print size']]} />
    {o.how === 'pixels' && (
      <>
        <Field label="Ready sizes">
          <select className="form-select" value={o.preset} onChange={(e) => { const p = readySize(e.target.value); set(p ? { preset: p.id, width: String(p.width), height: String(p.height), fit: 'crop' } : { preset: '' }); }}>
            <option value="">My own size</option>
            {READY.map((g) => <optgroup key={g.label} label={g.label}>{g.sizes.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>)}
          </select>
        </Field>
        <Field label="Width" wide={false}><NumberBox value={o.width} placeholder="any" onChange={(width) => set({ width, preset: '' })} /></Field>
        <Field label="Height" wide={false}><NumberBox value={o.height} placeholder="any" onChange={(height) => set({ height, preset: '' })} /></Field>
        {Number(o.width) > 0 && Number(o.height) > 0 ? <Shapes options={o} set={set} /> : <p className="tl-hint is-wide">Give one side and the other follows, so nothing is stretched.</p>}
      </>
    )}
    {o.how === 'percent' && <Slider label="Percent of the original" value={Number(o.percent)} min={5} max={200} step={5} onChange={(v) => set({ percent: String(v) })} show={`${o.percent}%`} />}
    {o.how === 'print' && (
      <>
        <Field label="Paper">
          <select className="form-select" value={o.sheet} onChange={(e) => set({ sheet: e.target.value })}>
            {SHEETS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            <option value="own">My own size</option>
          </select>
        </Field>
        {o.sheet === 'own' && (
          <>
            <Field label="Print width" wide={false}><TextBox type="number" inputMode="decimal" min={0} step="any" value={o.sheetWidth} onChange={(sheetWidth) => set({ sheetWidth })} /></Field>
            <Field label="Print height" wide={false}><TextBox type="number" inputMode="decimal" min={0} step="any" value={o.sheetHeight} onChange={(sheetHeight) => set({ sheetHeight })} /></Field>
            <Choice<Unit> label="Measured in" value={o.unit} onChange={(unit) => set({ unit })} options={[['cm', 'Centimetres'], ['mm', 'Millimetres'], ['in', 'Inches']]} />
          </>
        )}
        <Shapes options={o} set={set} list={FITS.slice(0, 3)} />
        <Choice label="Print quality" value={o.dpi} onChange={(dpi) => set({ dpi })} options={[['150', 'Draft'], ['300', 'Good'], ['600', 'Finest']]} />
      </>
    )}
  </>
);

const Cut = ({ options: o, set, full }: Part & { full: { width: number; height: number } }) => {
  const box = keptOf(o, full.width, full.height);
  const typed = (key: keyof Box) => (v: string) => {
    const n = Number(v); if (!Number.isFinite(n) || n < 0) return;
    const ratio = ratioOf(o.shape); const next = { ...box, [key]: n };
    if (ratio && key === 'width') next.height = n / ratio;
    if (ratio && key === 'height') next.width = n * ratio;
    set({ crop: fitBox(next, full) });
  };
  return (
    <>
      <div className="pe-shape is-wide">
        <Choice<Shape> label="Shape" value={o.shape} onChange={(shape) => set({ shape, crop: shape === 'free' ? o.crop ?? (o.shape === 'free' ? null : centred(full.width, full.height, ratioOf(o.shape))) : null })} options={[['free', 'Any'], ['1:1', 'Square'], ['4:5', '4:5'], ['4:3', '4:3'], ['3:2', '3:2'], ['16:9', '16:9'], ['9:16', '9:16']]} />
      </div>
      <Field label="Width" wide={false}><NumberBox value={String(box.width)} onChange={typed('width')} /></Field>
      <Field label="Height" wide={false}><NumberBox value={String(box.height)} onChange={typed('height')} /></Field>
      <Field label="From the left" wide={false}><NumberBox value={String(box.x)} min={0} onChange={typed('x')} /></Field>
      <Field label="From the top" wide={false}><NumberBox value={String(box.y)} min={0} onChange={typed('y')} /></Field>
      {!o.crop && o.shape === 'free' && <p className="tl-hint is-wide">Drag a corner of the picture, or pick a shape.</p>}
    </>
  );
};

const TURNS = [['left', 'Turn left', RotateCcw], ['right', 'Turn right', RotateCw], ['mirror', 'Mirror', FlipHorizontal2], ['flip', 'Flip', FlipVertical2]] as const;
const Turn = ({ options: o, set, raw }: Part & { raw: { width: number; height: number } }) => (
  <>
    <div className="pe-turns is-wide">
      {TURNS.map(([way, label, Icon]) => <button key={way} type="button" onClick={() => set(turned(o, way, raw.width, raw.height))}><Icon size={19} strokeWidth={1.7} aria-hidden="true" />{label}</button>)}
    </div>
    <Slider label="Straighten" value={o.tilt} min={-15} max={15} step={0.5} onChange={(tilt) => set({ tilt })} show={`${o.tilt > 0 ? '+' : ''}${o.tilt}°`} />
  </>
);

const Saving = ({ options: o, set, file }: Part & { file: File }) => {
  const type = o.as === 'same' ? outType(file) : o.as;
  return (
    <details className="pe-more is-wide">
      <summary>File type and size <ChevronDown size={15} aria-hidden="true" /></summary>
      <div className="ws-settings">
        <Field label="Save as">
          <select className="form-select" value={o.as} onChange={(e) => set({ as: e.target.value as SaveAs })}>
            <option value="same">Same as now</option><option value="image/jpeg">JPG</option><option value="image/png">PNG</option><option value="image/webp">WebP</option>
          </select>
        </Field>
        <Field label="Largest file, in KB" hint="Leave it empty for no limit. 1 MB is 1024 KB."><NumberBox value={o.limit} placeholder="200" onChange={(limit) => set({ limit })} /></Field>
        {!o.limit && type !== 'image/png' && <Slider label="Quality" value={o.quality} min={0.3} max={1} step={0.01} onChange={(quality) => set({ quality })} show={`${Math.round(o.quality * 100)}%`} />}
        {o.how === 'pixels' && <Tick label="Never make it larger than it is" on={o.small} onChange={(small) => set({ small })} />}
      </div>
    </details>
  );
};

/* ---- all together ---- */

const TABS: Array<[Tab, string, typeof Crop]> = [['resize', 'Resize', Scaling], ['crop', 'Crop', Crop], ['rotate', 'Rotate', RotateCw]];
const size = (w: number, h: number) => `${w} × ${h}`;
/** How tall the editor was, so the page does not jump while the next picture opens. */
let lastHeight = 0;
/** What someone chose, without which part of the editor is open. */
const CHOICES: Partial<Edit> = { ...startEdit };
delete CHOICES.tab;

export default function PictureEditor({ file, options: o, set, onTab, busy, children }: Part & { file: File; onTab: (tab: Tab) => void; busy: boolean; children?: React.ReactNode }) {
  const { small, problem } = useSmall(file);
  const box = useRef<HTMLElement>(null);
  const [height] = useState(lastHeight);
  useEffect(() => { if (small && box.current) lastHeight = box.current.offsetHeight; });
  const part = { options: o, set };
  const wrong = sizeProblem(o);
  const changed = changesIn(o);
  const to = small && !wrong ? editPlan(o, small.width, small.height) : null;
  const paper = to?.dpi ? ` at ${to.dpi} dots per inch` : '';
  return (
    <section ref={box} className="ws-panel pe" aria-label="Picture editor" style={small || problem ? undefined : { minHeight: height }}>
      <div className="pe-tabs" role="tablist" aria-label="What to change">
        {TABS.map(([id, label, Icon]) => (
          <button key={id} type="button" role="tab" id={`pe-${id}`} aria-selected={o.tab === id} aria-controls="pe-settings" disabled={busy} onClick={() => onTab(id)}>
            <Icon size={16} strokeWidth={1.8} aria-hidden="true" />{label}{changed.includes(id) && <i title="Changed"><span className="visually-hidden">(changed)</span></i>}
          </button>
        ))}
      </div>
      {problem ? <p className="ws-empty">{problem}</p> : !small ? <div className="tl-stage pe-wait" role="status"><span className="route-spin" aria-hidden="true" />Opening…</div> : (
        <>
          <Stage {...part} name={file.name} small={small} busy={busy} />
          <p className="pe-sum" role="status">
            {wrong ? <span>{wrong}</span> : <><span>{size(small.width, small.height)}</span><ArrowRight size={14} aria-label="becomes" /><b>{size(to!.width, to!.height)}</b>{paper}</>}
          </p>
          {to && isStretched(to) && <p className="tl-hint">Larger than the original, so it may look soft.</p>}
          <fieldset className="ws-settings" id="pe-settings" role="tabpanel" aria-labelledby={`pe-${o.tab}`} disabled={busy}>
            {o.tab === 'resize' && <Size {...part} />}
            {o.tab === 'crop' && <Cut {...part} full={frameOf(o, small.width, small.height)} />}
            {o.tab === 'rotate' && <Turn {...part} raw={small} />}
            <Saving {...part} file={file} />
          </fieldset>
          {(changed.length > 0 || children) && (
            <div className="pe-foot">
              {changed.length > 0 && <button type="button" className="ws-ghost" disabled={busy} onClick={() => set(CHOICES)}><Undo2 size={14} aria-hidden="true" /> Undo all</button>}
              {children}
            </div>
          )}
        </>
      )}
    </section>
  );
}
