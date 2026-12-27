/** The pieces of the passport photo page: the finished photo, the oval to correct it, the country, and what was checked. */
import React, { useEffect, useRef } from 'react';
import { Check, CircleAlert, ExternalLink } from 'lucide-react';
import { Choice, Field, NumberBox, TextBox } from '../fields';
import type { Box } from '../images';
import { Info } from '../Info';
import type { Hint } from './checks';
import { frameFor, type Head, type Passport, type Size, type layout } from './frame';
import { CHECKED, COUNTRIES, RULES, briefOf, factsOf, type Rule } from './rules';

export type Part = { options: Passport; set: (change: Partial<Passport>) => void };
const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), Math.max(low, high));
const pct = (v: number, of: number) => `${(v / of) * 100}%`;

/* ---- the photo and the oval ---- */

export function HeadStage({ name, photo, full, rule, head, onHead }: { name: string; photo: HTMLCanvasElement; full: Size; rule: Rule; head: Head; onHead: (h: Head) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const grab = useRef<{ part: 'all' | 'top' | 'chin'; x: number; y: number; head: Head } | null>(null);
  const least = full.height * 0.04;
  const change = (part: 'all' | 'top' | 'chin', from: Head, dx: number, dy: number) => {
    const tall = from.chin - from.top;
    if (part === 'top') onHead({ ...from, top: clamp(from.top + dy, 0, from.chin - least) });
    else if (part === 'chin') onHead({ ...from, chin: clamp(from.chin + dy, from.top + least, full.height) });
    else { const top = clamp(from.top + dy, 0, full.height - tall); onHead({ x: clamp(from.x + dx, 0, full.width), top, chin: top + tall }); }
  };
  const start = (part: 'all' | 'top' | 'chin') => (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    stage.current?.setPointerCapture(e.pointerId);
    grab.current = { part, x: e.clientX, y: e.clientY, head };
  };
  const onMove = (e: React.PointerEvent) => {
    const g = grab.current; const el = stage.current;
    if (g && el) { const k = full.width / el.clientWidth; change(g.part, g.head, (e.clientX - g.x) * k, (e.clientY - g.y) * k); }
  };
  const drop = () => { grab.current = null; };
  const onKey = (part: 'all' | 'top' | 'chin') => (e: React.KeyboardEvent) => {
    const step = (e.shiftKey ? 0.03 : 0.005) * full.height;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by) { e.preventDefault(); e.stopPropagation(); change(part, head, by[0], by[1]); }
  };
  const tall = head.chin - head.top;
  const wide = tall * 0.76;
  const { frame, room } = frameFor(rule, head, full);
  const ends = [['top', rule.hair ? 'Top of the hair' : 'Top of the head', head.top], ['chin', 'Chin', head.chin]] as const;
  return (
    <div className="tl-stage">
      <div ref={stage} className="tl-crop is-live" onPointerMove={onMove} onPointerUp={drop} onPointerCancel={drop}>
        <Shown photo={photo} name={name} />
        <div className={`tl-dim ph-frame${room ? ' is-short' : ''}`} aria-hidden="true"><div style={{ left: pct(frame.x, full.width), top: pct(frame.y, full.height), width: pct(frame.width, full.width), height: pct(frame.height, full.height) }} /></div>
        <div className="ph-oval" role="group" tabIndex={0} aria-label="The oval around the head. Move it with the arrow keys." onPointerDown={start('all')} onKeyDown={onKey('all')} style={{ left: pct(head.x - wide / 2, full.width), top: pct(head.top, full.height), width: pct(wide, full.width), height: pct(tall, full.height) }}>
          {ends.map(([part, label, at]) => (
            <i key={part} className={`is-${part}`} role="slider" tabIndex={0} aria-label={label} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={Math.round(full.height)} aria-valuenow={Math.round(at)} onPointerDown={start(part)} onKeyDown={onKey(part)}><span aria-hidden="true">{label}</span></i>
          ))}
        </div>
      </div>
    </div>
  );
}
export const Shown = ({ photo, name }: { photo: HTMLCanvasElement; name: string }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { const c = ref.current!; c.width = photo.width; c.height = photo.height; c.getContext('2d')!.drawImage(photo, 0, 0); }, [photo]);
  return <canvas ref={ref} role="img" aria-label={name} />;
};

/* ---- what comes out ---- */

type Shot = { photo: HTMLCanvasElement; /** In pixels of `photo`. */ frame: Box };
/** The finished photo, with its size written along the edges. */
export function One({ photo, frame, across, down }: Shot & { across: string; down: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!; const k = Math.min(2, 760 / frame.height);
    c.width = Math.round(frame.width * k); c.height = Math.round(frame.height * k);
    const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high';
    g.drawImage(photo, frame.x, frame.y, frame.width, frame.height, 0, 0, c.width, c.height);
  }, [photo, frame.x, frame.y, frame.width, frame.height]);
  return <figure className="ph-one"><canvas ref={ref} role="img" aria-label="Your finished photo" /><span className="ph-across">{across}</span><span className="ph-down">{down}</span></figure>;
}
/** The sheet as it comes out of the printer. */
export function Sheet({ photo, frame, plan, mm }: Shot & { plan: ReturnType<typeof layout>; mm: [number, number] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify([frame, plan]);
  useEffect(() => {
    const c = ref.current!; const k = 1100 / Math.max(plan.width, plan.height);
    c.width = Math.round(plan.width * k); c.height = Math.round(plan.height * k);
    const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = '#d5d5d8'; g.lineWidth = 1;
    for (const at of plan.spots) {
      g.drawImage(photo, frame.x, frame.y, frame.width, frame.height, at.x * k, at.y * k, mm[0] * k, mm[1] * k);
      g.strokeRect(at.x * k, at.y * k, mm[0] * k, mm[1] * k);
    }
    if (plan.ruler) { g.strokeStyle = '#777'; g.beginPath(); g.moveTo(plan.ruler.x * k, plan.ruler.y * k); g.lineTo((plan.ruler.x + (plan.ruler.down ? 0 : 50)) * k, (plan.ruler.y + (plan.ruler.down ? 50 : 0)) * k); g.stroke(); }
  }, [photo, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <figure className="ph-one is-sheet"><canvas ref={ref} role="img" aria-label={`Your sheet with ${plan.spots.length} photos`} /></figure>;
}

/* ---- the settings ---- */

export function Where({ options: o, set }: Part) {
  const papers = RULES.filter((r) => r.country === o.country);
  const choose = (country: string) => {
    const all = RULES.filter((r) => r.country === country);
    set({ country, place: country === 'own' ? 'own' : all.length === 1 ? all[0].id : '', sheetFor: 'none', copies: '' });
  };
  return (
    <>
      <Field label="Country">
        <select className="form-select" value={o.country} onChange={(e) => choose(e.target.value)}>
          {!o.country && <option value="" disabled hidden>Choose…</option>}
          {COUNTRIES.map((c) => <option key={c}>{c}</option>)}
          <option value="own">My own size</option>
        </select>
      </Field>
      {papers.length > 0 && (
        <Field label="What for">
          <select className="form-select" value={o.place} disabled={papers.length === 1} onChange={(e) => set({ place: e.target.value, sheetFor: 'none', copies: '' })}>
            {!o.place && <option value="" disabled hidden>Choose…</option>}
            {papers.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </Field>
      )}
      {o.country === 'own' && (
        <>
          <Field label="Width" wide={false}><TextBox type="number" inputMode="decimal" min={0} step="any" value={o.ownWidth} placeholder={o.ownUnit === 'mm' ? '35' : o.ownUnit === 'in' ? '2' : '600'} onChange={(ownWidth) => set({ ownWidth })} /></Field>
          <Field label="Height" wide={false}><TextBox type="number" inputMode="decimal" min={0} step="any" value={o.ownHeight} placeholder={o.ownUnit === 'mm' ? '45' : o.ownUnit === 'in' ? '2' : '600'} onChange={(ownHeight) => set({ ownHeight })} /></Field>
          <Choice<Passport['ownUnit']> label="Unit" value={o.ownUnit} onChange={(ownUnit) => set({ ownUnit })} options={[['mm', 'mm'], ['in', 'inches'], ['px', 'pixels']]} />
          <Field label="Largest file, in KB"><NumberBox value={o.ownLimit} placeholder="200" onChange={(ownLimit) => set({ ownLimit })} /></Field>
        </>
      )}
    </>
  );
}

/** What the country asks for: a few numbers, and everything else behind the “i”. */
export const Facts = ({ rule }: { rule: Rule }) => (
  <div className="ph-facts">
    <dl>{briefOf(rule).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    <p>
      <a href={rule.url} target="_blank" rel="noreferrer">Official page <ExternalLink size={12} aria-hidden="true" /></a>
      {rule.seen !== 'page' && <span className="ph-unread">Please check it</span>}
      <Info about="these rules">
        {factsOf(rule).map(([name, value]) => <span key={name}><b>{name}:</b> {value}.</span>)}
        {rule.notes?.map((n) => <span key={n}>{n}</span>)}
        <span>{rule.seen === 'page' ? `Read on the official page on ${CHECKED}.` : `The official page did not open for us. This is from a summary of it on ${CHECKED}.`}</span>
      </Info>
    </p>
  </div>
);

/** A tick and one word for what is fine, a sentence for what is not. */
export const Checks = ({ list }: { list: Array<Pick<Hint, 'name' | 'fine' | 'text'>> }) => (
  <ul className="ph-checks" aria-label="Checks">
    {[...list].sort((a, b) => Number(a.fine) - Number(b.fine)).map((h) => <li key={h.name} className={h.fine ? 'is-fine' : 'is-check'}>{h.fine ? <Check size={14} aria-hidden="true" /> : <CircleAlert size={16} aria-hidden="true" />}{h.fine ? h.name : h.text}</li>)}
  </ul>
);

/** Whether a file that is sent as it is has the size they ask for. */
export const fileHints = (rule: Rule, file: File, { width, height }: Size) => {
  const kb = file.size / 1024;
  const { px, kb: limit } = rule;
  const [pixels, weight] = [`${width} × ${height} pixels`, kb >= 1000 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`];
  return [
    ...(px ? [{ name: pixels, fine: width >= px.min[0] && height >= px.min[1] && (!px.max || (width <= px.max[0] && height <= px.max[1])), text: `Your file is ${pixels}.` }] : []),
    ...(limit ? [{ name: weight, fine: kb >= limit[0] && kb <= limit[1], text: `Your file is ${weight}.` }] : []),
  ];
};
