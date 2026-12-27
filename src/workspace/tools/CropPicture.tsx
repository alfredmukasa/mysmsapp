/** Cut away the edges of a picture by dragging a box over it. */
import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { extFor, loadBitmap, newCanvas, outType, processImage, type Box } from '../images';
import { useDrop } from '../useDrop';
import { MoreTools } from './Hero';
import { Choice, DropBox, DropCover, Field, NumberBox, Results, RunBar, stem, useFiles, useJob } from './kit';
import { PICTURES } from './PictureTools';

type Shape = 'free' | '1:1' | '4:5' | '4:3' | '3:2' | '16:9' | '9:16';
const ratioOf = (s: Shape) => { if (s === 'free') return 0; const [a, b] = s.split(':').map(Number); return a / b; };
const MIN = 8;
const spec = { ...PICTURES, multiple: false, want: PICTURES.want };

/** The largest box of this shape, in the middle. */
const centred = (w: number, h: number, ratio: number): Box => {
  if (!ratio) return { x: Math.round(w * 0.1), y: Math.round(h * 0.1), width: Math.round(w * 0.8), height: Math.round(h * 0.8) };
  const width = Math.min(w, h * ratio); const height = width / ratio;
  return { x: Math.round((w - width) / 2), y: Math.round((h - height) / 2), width: Math.round(width), height: Math.round(height) };
};
const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high));

const CropPicture = () => {
  const { files, notice, add, clear } = useFiles('crop-picture', spec);
  const job = useJob('crop-picture');
  const { reset } = job;
  const [picked] = files;
  const stage = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLCanvasElement>(null);
  const [full, setFull] = useState<{ width: number; height: number } | null>(null);
  const [box, setBox] = useState<Box>({ x: 0, y: 0, width: 0, height: 0 });
  const [shape, setShape] = useState<Shape>('free');
  const grab = useRef<{ edge: string; x: number; y: number; box: Box } | null>(null);
  const busy = job.status === 'running';
  const onFiles = (list: File[]) => { if (busy) return; reset(); setFull(null); setShape('free'); add(list); };
  const dragging = useDrop(onFiles);

  useEffect(() => {
    if (!picked) return undefined;
    let gone = false;
    loadBitmap(picked.file).then((bitmap) => {
      const canvas = picture.current;
      if (!gone && canvas) {
        const shrink = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
        const small = newCanvas(bitmap.width * shrink, bitmap.height * shrink);
        small.g.drawImage(bitmap, 0, 0, small.canvas.width, small.canvas.height);
        canvas.width = small.canvas.width; canvas.height = small.canvas.height;
        canvas.getContext('2d')!.drawImage(small.canvas, 0, 0);
        setFull({ width: bitmap.width, height: bitmap.height });
        setBox(centred(bitmap.width, bitmap.height, 0));
      }
      bitmap.close();
    }, () => { /* the file row already says it can't be opened */ });
    return () => { gone = true; };
  }, [picked]);

  const change = (next: Box) => {
    if (!full || busy) return;
    reset();
    const width = Math.round(clamp(next.width, MIN, full.width)); const height = Math.round(clamp(next.height, MIN, full.height));
    setBox({ width, height, x: Math.round(clamp(next.x, 0, full.width - width)), y: Math.round(clamp(next.y, 0, full.height - height)) });
  };
  const pickShape = (s: Shape) => { setShape(s); if (full) change(centred(full.width, full.height, ratioOf(s))); };

  const onMove = (e: React.PointerEvent) => {
    const g = grab.current; const frame = stage.current;
    if (!g || !full || !frame) return;
    const scale = full.width / frame.clientWidth;
    const dx = (e.clientX - g.x) * scale; const dy = (e.clientY - g.y) * scale;
    const b = g.box;
    if (g.edge === 'move') { change({ ...b, x: b.x + dx, y: b.y + dy }); return; }
    const west = g.edge.includes('w'); const north = g.edge.includes('n');
    const right = b.x + b.width; const bottom = b.y + b.height;
    // The corner across from the one being dragged stays where it is.
    let width = clamp(west ? b.width - dx : b.width + dx, MIN, west ? right : full.width - b.x);
    let height = clamp(north ? b.height - dy : b.height + dy, MIN, north ? bottom : full.height - b.y);
    const ratio = ratioOf(shape);
    if (ratio) { width = Math.min(width, height * ratio, (north ? bottom : full.height - b.y) * ratio); height = width / ratio; }
    change({ width, height, x: west ? right - width : b.x, y: north ? bottom - height : b.y });
  };
  const start = (edge: string) => (e: React.PointerEvent) => {
    if (busy) return;
    e.preventDefault(); e.stopPropagation();
    stage.current?.setPointerCapture(e.pointerId);
    grab.current = { edge, x: e.clientX, y: e.clientY, box };
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = (e.shiftKey ? 0.05 : 0.01) * (full?.width ?? 0) || 1;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by) { e.preventDefault(); change({ ...box, x: box.x + by[0], y: box.y + by[1] }); }
  };
  const typed = (key: keyof Box) => (v: string) => {
    const n = Number(v); if (!Number.isFinite(n) || n < 0) return;
    const ratio = ratioOf(shape); const next = { ...box, [key]: n };
    if (ratio && key === 'width') next.height = n / ratio;
    if (ratio && key === 'height') next.width = n * ratio;
    change(next);
  };
  const crop = () => job.start(async () => {
    const type = outType(picked.file);
    return { outputs: [{ name: `${stem(picked.file.name)}-cropped.${extFor(type)}`, blob: await processImage(picked.file, { crop: box, type, quality: 0.94 }) }], message: `Cropped to ${box.width} × ${box.height} pixels.` };
  });

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const place = full ? { left: pct(box.x, full.width), top: pct(box.y, full.height), width: pct(box.width, full.width), height: pct(box.height, full.height) } : {};
  return (
    <>
      <DropCover on={dragging && !busy} />
      {notice && <p className="ws-notice" role="alert">{notice}</p>}
      {picked?.problem && <p className="ws-notice" role="alert">{picked.problem}</p>}
      {!picked || picked.problem ? <DropBox accept={PICTURES.accept} label="Choose a picture" onFiles={onFiles} /> : (
        <div className="ws-grid">
          <section className="ws-list" aria-label="Picture">
            <div className="tl-stage">
              <div ref={stage} className="tl-crop" onPointerMove={onMove} onPointerUp={() => { grab.current = null; }} onPointerCancel={() => { grab.current = null; }}>
                <canvas ref={picture} role="img" aria-label={picked.file.name} />
                {full && (
                  <>
                    <div className="tl-dim" aria-hidden="true"><div style={place} /></div>
                    <div className="tl-box" role="group" tabIndex={0} aria-label="The part to keep. Move it with the arrow keys." onPointerDown={start('move')} onKeyDown={onKey} style={place}>
                      {['nw', 'ne', 'sw', 'se'].map((c) => <i key={c} className={`is-${c}`} onPointerDown={start(c)} />)}
                    </div>
                  </>
                )}
              </div>
            </div>
            <Results job={job} />
            <MoreTools files={[picked.file]} except="crop-picture" />
          </section>
          <aside className="ws-side">
            <div className="ws-panel">
              <div className="ws-panel-head"><span>Part to keep</span>{full && <em>of {full.width} × {full.height}</em>}</div>
              <fieldset className="ws-settings tl-shape" disabled={busy || !full}>
                <Choice label="Shape" value={shape} onChange={pickShape} options={[['free', 'Any'], ['1:1', 'Square'], ['4:5', '4:5'], ['4:3', '4:3'], ['3:2', '3:2'], ['16:9', '16:9'], ['9:16', '9:16']]} />
                <Field label="Width" wide={false}><NumberBox value={String(box.width)} onChange={typed('width')} /></Field>
                <Field label="Height" wide={false}><NumberBox value={String(box.height)} onChange={typed('height')} /></Field>
                <Field label="From the left" wide={false}><NumberBox value={String(box.x)} min={0} onChange={typed('x')} /></Field>
                <Field label="From the top" wide={false}><NumberBox value={String(box.y)} min={0} onChange={typed('y')} /></Field>
              </fieldset>
              <RunBar job={job} label="Crop" disabled={!full} onRun={crop}>
                <button type="button" className="ws-ghost" disabled={busy} onClick={() => { reset(); setFull(null); clear(); }}><RotateCcw size={14} /> Other picture</button>
              </RunBar>
            </div>
          </aside>
        </div>
      )}
    </>
  );
};
export default CropPicture;
