/** A photo of a page with four dots to drag to the corners of the paper. */
import React, { useEffect, useRef } from 'react';
import { isPage, type Corners, type Point } from './page';

const NAMES = ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner'];
const clamp = (v: number, high: number) => Math.min(Math.max(v, 0), high);

export function CornerStage({ name, photo, width, height, corners, busy, onCorners }: { name: string; photo: HTMLCanvasElement; width: number; height: number; corners: Corners; busy: boolean; onCorners: (c: Corners) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const shown = useRef<HTMLCanvasElement>(null);
  const grab = useRef<{ at: number; x: number; y: number; from: Point } | null>(null);
  useEffect(() => { const c = shown.current!; c.width = photo.width; c.height = photo.height; c.getContext('2d')!.drawImage(photo, 0, 0); }, [photo]);
  const put = (at: number, p: Point) => {
    const next = corners.map((c, i) => (i === at ? { x: clamp(p.x, width), y: clamp(p.y, height) } : c)) as Corners;
    if (isPage(next)) onCorners(next);
  };
  const start = (at: number) => (e: React.PointerEvent) => {
    if (busy) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    stage.current?.setPointerCapture(e.pointerId);
    grab.current = { at, x: e.clientX, y: e.clientY, from: corners[at] };
  };
  const onMove = (e: React.PointerEvent) => {
    const g = grab.current; const el = stage.current;
    if (g && el) { const k = width / el.clientWidth; put(g.at, { x: g.from.x + (e.clientX - g.x) * k, y: g.from.y + (e.clientY - g.y) * k }); }
  };
  const drop = () => { grab.current = null; };
  const onKey = (at: number) => (e: React.KeyboardEvent) => {
    const step = (e.shiftKey ? 0.03 : 0.004) * Math.max(width, height);
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by && !busy) { e.preventDefault(); put(at, { x: corners[at].x + by[0], y: corners[at].y + by[1] }); }
  };
  const line = corners.map((c) => `${(c.x / width) * 100},${(c.y / height) * 100}`).join(' ');
  return (
    <div className="tl-stage">
      <div ref={stage} className="tl-crop sc-crop is-live" onPointerMove={onMove} onPointerUp={drop} onPointerCancel={drop}>
        <canvas ref={shown} role="img" aria-label={name} />
        <svg className="sc-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d={`M0 0H100V100H0Z M${line.replace(/ /g, ' L')}Z`} fillRule="evenodd" /><polygon points={line} />
        </svg>
        {corners.map((c, i) => (
          <button key={NAMES[i]} type="button" className="sc-corner" disabled={busy} aria-label={`${NAMES[i]}. Move it with the arrow keys.`} onPointerDown={start(i)} onKeyDown={onKey(i)} style={{ left: `${(c.x / width) * 100}%`, top: `${(c.y / height) * 100}%` }} />
        ))}
      </div>
    </div>
  );
}
