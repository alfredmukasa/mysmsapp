/** Charts in Office files: the numbers and colours they are made of, and a drawing of them for pages that can't hold a live one. */
import { show } from './book';
import { all, kids, one } from './unzip';

export type ChartKind = 'column' | 'bar' | 'line' | 'area' | 'pie' | 'doughnut' | 'scatter';
export type Series = { name: string; values: Array<number | null>; /** Across, for a scatter chart. */ x?: Array<number | null>; colour: string; /** One for each slice or column. */ colours?: Array<string | undefined>; kind: ChartKind; /** Measured on the right. */ second?: boolean; markers?: boolean; line?: boolean; smooth?: boolean; labels?: boolean };
export type Chart = { kind: ChartKind; title?: string; categories: string[]; series: Series[]; stacking: 'none' | 'stacked' | 'percent'; legend?: 'top' | 'bottom' | 'left' | 'right'; across?: string; up?: string; format?: string; min?: number; max?: number; grid: boolean };

const KINDS: Record<string, ChartKind> = { barChart: 'column', bar3DChart: 'column', lineChart: 'line', line3DChart: 'line', areaChart: 'area', area3DChart: 'area', pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'doughnut', scatterChart: 'scatter' };
const PALETTE = ['4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47'];
const ACCENTS = ['accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];

/** What a colour in a drawing comes to, with the theme's own colours and how much lighter or darker they are. */
export function drawnColour(from: Element | undefined, theme: Record<string, string>): string | undefined {
  const e = from && [...from.children].find((c) => /Clr$/.test(c.localName));
  if (!e) return undefined;
  const name = e.getAttribute('val') ?? '';
  const alias: Record<string, string> = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };
  const hex = e.localName === 'srgbClr' ? name : e.localName === 'sysClr' ? e.getAttribute('lastClr') ?? (name === 'window' ? 'FFFFFF' : '000000') : e.localName === 'schemeClr' ? theme[alias[name] ?? name] : e.localName === 'prstClr' ? ({ black: '000000', white: 'FFFFFF', red: 'FF0000', blue: '0000FF', green: '008000', yellow: 'FFFF00' } as Record<string, string>)[name] : undefined;
  if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return undefined;
  const part = (n: string) => Number(kids(e, n)[0]?.getAttribute('val') ?? NaN) / 100000;
  const [mod, off, shade, tint] = ['lumMod', 'lumOff', 'shade', 'tint'].map(part);
  return [0, 2, 4].map((i) => {
    let v = parseInt(hex.slice(i, i + 2), 16);
    if (mod >= 0) v *= mod; if (off >= 0) v += 255 * off; if (shade >= 0) v *= shade; if (tint >= 0) v = v * tint + 255 * (1 - tint);
    return Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  }).join('').toUpperCase();
}
const solid = (from: Element | undefined, theme: Record<string, string>) => drawnColour(kids(from, 'solidFill')[0], theme);

export type Cells = (formula: string) => Promise<Array<{ text: string; number?: number }>>;

/** Throws the kind of chart when it is one we can't carry over. `cells` looks numbers up when the chart doesn't keep its own copy. */
export async function readChart(xml: Document, theme: Record<string, string>, cells: Cells): Promise<Chart> {
  const chart = one(xml, 'chart'); const plot = one(chart, 'plotArea');
  const groups = [...(plot?.children ?? [])].filter((e) => /Chart$/.test(e.localName));
  const strange = groups.find((g) => !KINDS[g.localName]);
  if (!chart || !groups.length) throw new Error('a chart that is empty or damaged');
  if (strange) throw new Error(`a ${strange.localName.replace(/(3D)?Chart$/, '').replace('ofPie', 'pie of pie')} chart`);
  const text = (e: Element | undefined) => all(e, 't').map((t) => t.textContent ?? '').join('').trim() || undefined;
  const val = (e: Element | undefined, name: string) => kids(e, name)[0]?.getAttribute('val') ?? undefined;
  const look = async (e: Element | undefined): Promise<Array<{ text: string; number?: number }>> => {
    if (!e) return [];
    const cache = one(e, 'strCache') ?? one(e, 'numCache') ?? one(e, 'strLit') ?? one(e, 'numLit') ?? one(e, 'lvl');
    const points = kids(cache, 'pt');
    if (!points.length) { const f = one(e, 'f')?.textContent; return f ? cells(f) : []; }
    const out: Array<{ text: string; number?: number }> = []; const format = one(cache, 'formatCode')?.textContent ?? '';
    for (const p of points) { const raw = one(p, 'v')?.textContent ?? ''; const n = Number(raw); const isNumber = /^num/.test(cache!.localName) && raw !== '' && Number.isFinite(n); out[Number(p.getAttribute('idx') ?? out.length)] = isNumber ? { text: format ? show(format, n) : raw, number: n } : { text: raw }; }
    return Array.from(out, (v) => v ?? { text: '' });
  };
  const axes = new Map([...plot!.children].filter((e) => /Ax$/.test(e.localName)).map((a) => [val(a, 'axId'), a]));
  const shown = (a?: Element) => (a && val(a, 'delete') !== '1' ? a : undefined);
  const series: Series[] = []; let categories: string[] = []; let stacking: Chart['stacking'] = 'none'; let up: Element | undefined; let across: Element | undefined;
  for (const g of groups) {
    const base = KINDS[g.localName]; const kind: ChartKind = base === 'column' && val(g, 'barDir') === 'bar' ? 'bar' : base;
    const grouping = val(g, 'grouping'); if (grouping === 'stacked') stacking = 'stacked'; if (grouping === 'percentStacked') stacking = 'percent';
    const own = kids(g, 'axId').map((a) => axes.get(a.getAttribute('val') ?? '')).filter(Boolean) as Element[];
    const values = own.filter((a) => a.localName === 'valAx'); const mine = kind === 'scatter' ? values[1] : values[0];
    up ??= mine; across ??= kind === 'scatter' ? values[0] : own.find((a) => a.localName !== 'valAx');
    const second = Boolean(up && mine && mine !== up);
    for (const s of kids(g, 'ser')) {
      const at = Number(val(s, 'idx') ?? series.length);
      const name = (await look(kids(s, 'tx')[0]))[0]?.text ?? one(kids(s, 'tx')[0], 'v')?.textContent ?? `Series${at + 1}`;
      const names = (await look(kids(s, 'cat')[0])).map((c) => c.text); if (names.length > categories.length) categories = names;
      const props = kids(s, 'spPr')[0]; const line = kids(props, 'ln')[0];
      const fallback = theme[ACCENTS[at % 6]] ?? PALETTE[at % 6];
      const colour = (kind === 'line' || kind === 'scatter' ? solid(line, theme) ?? solid(props, theme) ?? solid(kids(kids(s, 'marker')[0], 'spPr')[0], theme) : solid(props, theme)) ?? fallback;
      const points: Array<string | undefined> = []; for (const d of kids(s, 'dPt')) { const c = solid(kids(d, 'spPr')[0], theme); if (c) points[Number(val(d, 'idx') ?? 0)] = c; }
      const numbers = (await look(kids(s, kind === 'scatter' ? 'yVal' : 'val')[0])).map((v) => v.number ?? null);
      const round = kind === 'pie' || kind === 'doughnut';
      series.push({
        name, kind, colour, second: second || undefined, values: numbers, x: kind === 'scatter' ? (await look(kids(s, 'xVal')[0])).map((v, i) => v.number ?? i + 1) : undefined,
        colours: round ? numbers.map((_, i) => points[i] ?? theme[ACCENTS[i % 6]] ?? PALETTE[i % 6]) : points.length ? points : undefined,
        markers: kind === 'scatter' || kind === 'line' ? (val(kids(s, 'marker')[0], 'symbol') ?? (kind === 'scatter' ? 'auto' : 'none')) !== 'none' : undefined,
        line: kind === 'scatter' ? val(g, 'scatterStyle') !== 'marker' && kids(line, 'noFill').length === 0 : undefined, smooth: val(s, 'smooth') === '1' || undefined,
        labels: val(kids(s, 'dLbls')[0] ?? kids(g, 'dLbls')[0], 'showVal') === '1' || val(kids(s, 'dLbls')[0] ?? kids(g, 'dLbls')[0], 'showPercent') === '1' || undefined,
      });
    }
  }
  if (!series.some((s) => s.values.some((v) => v !== null))) throw new Error('a chart whose numbers can’t be found');
  const longest = Math.max(...series.map((s) => s.values.length));
  const scaling = kids(up, 'scaling')[0]; const limit = (n: string) => { const v = val(scaling, n); return v === undefined ? undefined : Number(v); };
  const title = kids(chart, 'title')[0]; const legend = kids(chart, 'legend')[0];
  return {
    kind: series[0].kind, categories: Array.from({ length: longest }, (_, i) => categories[i] ?? String(i + 1)), series, stacking,
    title: title ? text(title) ?? (series.length === 1 ? series[0].name : undefined) : undefined,
    legend: legend ? ({ t: 'top', b: 'bottom', l: 'left', r: 'right', tr: 'right' } as const)[(val(legend, 'legendPos') ?? 'r') as 't'] : undefined,
    across: text(kids(shown(across), 'title')[0]), up: text(kids(shown(up), 'title')[0]),
    format: kids(up, 'numFmt')[0]?.getAttribute('formatCode') ?? undefined, min: limit('min'), max: limit('max'), grid: Boolean(kids(up, 'majorGridlines')[0]),
  };
}

/* ---- drawing ---- */

/** Round steps that people can read: 0, 20, 40 … */
function scaleOf(low: number, high: number, chart: Chart): { from: number; to: number; step: number } {
  let from = chart.min ?? Math.min(0, low); let to = chart.max ?? Math.max(0, high);
  if (to <= from) to = from + 1;
  const rough = (to - from) / 5; const power = 10 ** Math.floor(Math.log10(rough)); const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough * 0.999)!;
  if (chart.min === undefined) from = Math.floor(from / step) * step;
  if (chart.max === undefined) { to = Math.ceil(to / step) * step; if (high > 0 && to - high < step * 0.05) to += step; }
  return { from, to, step };
}

/** Draws the chart on a canvas, `density` times as sharp as the screen. */
export function paintChart(chart: Chart, width: number, height: number, density = 3): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(width * density), height: Math.round(height * density) });
  const g = canvas.getContext('2d')!; g.scale(density, density);
  const size = Math.max(8, Math.min(12, height / 22)); const font = (bold = false, s = size) => { g.font = `${bold ? '700 ' : ''}${s}px Carlito, Calibri, Arial, sans-serif`; };
  const ink = '#595959'; const fit = (t: string, room: number) => { if (g.measureText(t).width <= room) return t; let s = t; while (s.length > 1 && g.measureText(`${s}…`).width > room) s = s.slice(0, -1); return `${s}…`; };
  g.fillStyle = '#fff'; g.fillRect(0, 0, width, height); g.strokeStyle = '#d9d9d9'; g.lineWidth = 1; g.strokeRect(0.5, 0.5, width - 1, height - 1);
  const box = { left: 12, top: 12, right: width - 12, bottom: height - 12 };
  g.textBaseline = 'middle';
  if (chart.title) { font(false, size * 1.45); g.fillStyle = ink; g.textAlign = 'center'; g.fillText(fit(chart.title, width - 24), width / 2, box.top + size * 0.8); box.top += size * 2.3; }
  const round = chart.kind === 'pie' || chart.kind === 'doughnut';
  const keys = round ? chart.categories.map((name, i) => ({ name, colour: chart.series[0].colours?.[i] ?? PALETTE[i % 6] })) : chart.series.map((s) => ({ name: s.name, colour: s.colour }));
  font();
  if (chart.legend && keys.length) {
    const mark = size * 0.75; const wide = keys.map((k) => mark + 5 + Math.min(g.measureText(k.name).width, width * 0.3) + 12);
    const draw = (k: (typeof keys)[number], x: number, y: number) => { g.fillStyle = `#${k.colour}`; g.fillRect(x, y - mark / 2, mark, mark); g.fillStyle = ink; g.textAlign = 'left'; g.fillText(fit(k.name, width * 0.3), x + mark + 5, y); };
    if (chart.legend === 'top' || chart.legend === 'bottom') {
      const lines: number[][] = [[]]; let used = 0; wide.forEach((w, i) => { if (used + w > width - 24 && lines[lines.length - 1].length) { lines.push([]); used = 0; } lines[lines.length - 1].push(i); used += w; });
      const tall = lines.length * size * 1.5; const top = chart.legend === 'top' ? box.top : box.bottom - tall;
      lines.forEach((line, n) => { let x = (width - line.reduce((a, i) => a + wide[i], 0)) / 2; line.forEach((i) => { draw(keys[i], x, top + (n + 0.5) * size * 1.5); x += wide[i]; }); });
      if (chart.legend === 'top') box.top += tall + 4; else box.bottom -= tall + 4;
    } else {
      const w = Math.min(width * 0.35, Math.max(...wide)); const x = chart.legend === 'left' ? box.left : box.right - w + 6; const top = (box.top + box.bottom) / 2 - (keys.length * size * 1.5) / 2;
      keys.forEach((k, i) => draw(k, x, top + (i + 0.5) * size * 1.5));
      if (chart.legend === 'left') box.left += w; else box.right -= w;
    }
  }
  const number = (v: number) => (chart.stacking === 'percent' ? `${Math.round(v * 100)}%` : chart.format && chart.format !== 'General' ? show(chart.format, v) : String(Number(v.toPrecision(6))));

  if (round) {
    const rings = chart.kind === 'pie' ? chart.series.slice(0, 1) : chart.series;
    const r = Math.max(4, Math.min(box.right - box.left, box.bottom - box.top) / 2 - 4); const [cx, cy] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2]; const hole = chart.kind === 'doughnut' ? r * 0.5 : 0;
    rings.forEach((s, n) => {
      const whole = s.values.reduce<number>((a, v) => a + Math.max(0, v ?? 0), 0) || 1; let a = -Math.PI / 2; const thick = (r - hole) / rings.length; const inner = hole + n * thick;
      s.values.forEach((v, i) => {
        const turn = (Math.max(0, v ?? 0) / whole) * Math.PI * 2; if (!turn) return;
        g.beginPath(); if (inner) { g.arc(cx, cy, inner + thick, a, a + turn); g.arc(cx, cy, inner, a + turn, a, true); } else { g.moveTo(cx, cy); g.arc(cx, cy, thick, a, a + turn); } g.closePath();
        g.fillStyle = `#${s.colours?.[i] ?? PALETTE[i % 6]}`; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
        if (s.labels && turn > 0.2) { const m = a + turn / 2; const at = inner + thick * 0.62; g.fillStyle = '#fff'; g.textAlign = 'center'; font(true); g.fillText(`${Math.round(((v ?? 0) / whole) * 100)}%`, cx + Math.cos(m) * at, cy + Math.sin(m) * at); font(); }
        a += turn;
      });
    });
    return canvas;
  }

  const flat = chart.kind === 'bar'; const count = chart.categories.length; const scatter = chart.kind === 'scatter';
  const solids = chart.series.filter((s) => s.kind === 'column' || s.kind === 'bar'); const stacks = chart.stacking !== 'none';
  const whole = chart.categories.map((_, i) => chart.series.reduce((a, s) => a + Math.abs(s.values[i] ?? 0), 0) || 1);
  /** Where each value starts and ends once it stands on the ones before it. */
  const spans = new Map<Series, Array<[number, number] | null>>(); const ups = chart.categories.map(() => 0); const downs = chart.categories.map(() => 0);
  for (const s of chart.series) spans.set(s, s.values.map((v, i) => { if (v === null) return null; const n = chart.stacking === 'percent' ? v / whole[i] : v; if (!stacks || s.kind === 'line' && !stacks) return [0, n]; const side = n < 0 ? downs : ups; const from = side[i]; side[i] += n; return [from, side[i]]; }));
  const range = (list: Series[]) => { const ends = list.flatMap((s) => spans.get(s)!.flatMap((p) => p ?? [])); return scaleOf(Math.min(0, ...ends), Math.max(0, ...ends), chart); };
  const first = range(chart.series.filter((s) => !s.second)); const other = chart.series.some((s) => s.second) ? range(chart.series.filter((s) => s.second)) : null;
  const ticks = (s: typeof first) => Array.from({ length: Math.round((s.to - s.from) / s.step) + 1 }, (_, i) => s.from + i * s.step);
  const valueRoom = Math.max(...ticks(first).map((t) => g.measureText(number(t)).width)) + 8; const nameRoom = Math.min(width * 0.3, Math.max(0, ...chart.categories.map((c) => g.measureText(c).width)) + 8);
  if (chart.up) { font(true); g.fillStyle = ink; g.textAlign = 'center'; if (flat) { g.fillText(chart.up, (box.left + box.right) / 2, box.bottom - size / 2); box.bottom -= size * 1.6; } else { g.save(); g.translate(box.left + size / 2, (box.top + box.bottom) / 2); g.rotate(-Math.PI / 2); g.fillText(fit(chart.up, box.bottom - box.top), 0, 0); g.restore(); box.left += size * 1.6; } font(); }
  if (chart.across) { font(true); g.fillStyle = ink; g.textAlign = 'center'; if (flat) { g.save(); g.translate(box.left + size / 2, (box.top + box.bottom) / 2); g.rotate(-Math.PI / 2); g.fillText(fit(chart.across, box.bottom - box.top), 0, 0); g.restore(); box.left += size * 1.6; } else { g.fillText(chart.across, (box.left + box.right) / 2, box.bottom - size / 2); box.bottom -= size * 1.6; } font(); }
  box.left += flat ? nameRoom : valueRoom; if (other) box.right -= Math.max(...ticks(other).map((t) => g.measureText(number(t)).width)) + 8;
  const step = (box.right - box.left) / Math.max(1, count); const leaning = !flat && !scatter && chart.categories.some((c) => g.measureText(c).width > step - 4) && count > 1;
  box.bottom -= leaning ? Math.min(height * 0.25, nameRoom * 0.75 + size) : size * 1.7;
  const [W, H] = [box.right - box.left, box.bottom - box.top];
  const place = (v: number, s: typeof first) => { const t = (v - s.from) / (s.to - s.from); return flat ? box.left + t * W : box.bottom - t * H; };
  for (const t of ticks(first)) {
    const p = place(t, first); g.strokeStyle = Math.abs(t) < first.step / 1e6 ? '#bfbfbf' : '#e3e3e3'; g.lineWidth = 1;
    if (chart.grid || Math.abs(t) < first.step / 1e6) { g.beginPath(); if (flat) { g.moveTo(p, box.top); g.lineTo(p, box.bottom); } else { g.moveTo(box.left, p); g.lineTo(box.right, p); } g.stroke(); }
    g.fillStyle = ink; g.textAlign = flat ? 'center' : 'right'; if (flat) g.fillText(number(t), p, box.bottom + size); else g.fillText(number(t), box.left - 6, p);
  }
  if (other) for (const t of ticks(other)) { g.fillStyle = ink; g.textAlign = 'left'; g.fillText(number(t), box.right + 6, place(t, other)); }

  const xs = scatter ? chart.series.flatMap((s) => s.x!.filter((v): v is number => v !== null)) : []; const wideScale = scatter ? scaleOf(Math.min(...xs), Math.max(...xs), { ...chart, min: undefined, max: undefined }) : first;
  const middle = (i: number) => (flat ? box.top + ((i + 0.5) / count) * H : box.left + (i + 0.5) * step); const acrossAt = (v: number) => box.left + ((v - wideScale.from) / (wideScale.to - wideScale.from)) * W;
  g.fillStyle = ink;
  if (scatter) ticks(wideScale).forEach((t) => { g.textAlign = 'center'; g.fillText(String(Number(t.toPrecision(6))), acrossAt(t), box.bottom + size); });
  else chart.categories.forEach((c, i) => {
    if (flat) { g.textAlign = 'right'; g.fillText(fit(c, nameRoom - 6), box.left - 6, middle(i)); return; }
    if (!leaning) { g.textAlign = 'center'; g.fillText(c, middle(i), box.bottom + size); return; }
    if (i % Math.ceil((size * 1.2) / step)) return;
    g.save(); g.translate(middle(i), box.bottom + 6); g.rotate(-Math.PI / 4); g.textAlign = 'right'; g.fillText(fit(c, Math.min(height * 0.3, nameRoom)), 0, 0); g.restore();
  });

  const room = ((flat ? H : W) / count) * 0.7; const thick = stacks ? room : room / Math.max(1, solids.length);
  for (const s of [...chart.series].sort((a, b) => ['area', 'column', 'bar', 'line', 'scatter'].indexOf(a.kind) - ['area', 'column', 'bar', 'line', 'scatter'].indexOf(b.kind))) {
    const on = s.second && other ? other : first; const part = spans.get(s)!; g.fillStyle = `#${s.colour}`; g.strokeStyle = `#${s.colour}`;
    if (s.kind === 'column' || s.kind === 'bar') {
      const n = solids.indexOf(s);
      part.forEach((p, i) => { if (!p) return; const [a, b] = [place(p[0], on), place(p[1], on)]; const at = middle(i) - room / 2 + (stacks ? 0 : n * thick); g.fillStyle = `#${s.colours?.[i] ?? s.colour}`; if (flat) g.fillRect(Math.min(a, b), at, Math.abs(b - a), thick * 0.94); else g.fillRect(at, Math.min(a, b), thick * 0.94, Math.abs(b - a)); if (s.labels) { g.fillStyle = ink; g.textAlign = flat ? 'left' : 'center'; if (flat) g.fillText(number(p[1] - p[0]), Math.max(a, b) + 3, at + thick / 2); else g.fillText(number(p[1] - p[0]), at + thick / 2, Math.min(a, b) - size * 0.7); } });
      continue;
    }
    const dots = part.map((p, i) => (p ? { x: s.kind === 'scatter' ? acrossAt(s.x![i] ?? 0) : middle(i), y: place(p[1], on), base: place(p[0], on) } : null));
    if (s.kind === 'area') { const real = dots.filter((d) => d !== null); g.globalAlpha = stacks ? 1 : 0.75; g.beginPath(); real.forEach((d, i) => (i ? g.lineTo(d.x, d.y) : g.moveTo(d.x, d.y))); [...real].reverse().forEach((d) => g.lineTo(d.x, d.base)); g.closePath(); g.fill(); g.globalAlpha = 1; continue; }
    if (s.kind === 'line' || s.line) { g.lineWidth = 2.25; g.lineJoin = 'round'; g.beginPath(); let pen = false; for (const d of dots) { if (!d) { pen = false; continue; } if (pen) g.lineTo(d.x, d.y); else g.moveTo(d.x, d.y); pen = true; } g.stroke(); }
    if (s.markers) for (const d of dots) if (d) { g.beginPath(); g.arc(d.x, d.y, 3.2, 0, Math.PI * 2); g.fill(); }
    if (s.labels) { g.fillStyle = ink; g.textAlign = 'center'; dots.forEach((d, i) => { if (d) g.fillText(number(s.values[i]!), d.x, d.y - size); }); }
  }
  return canvas;
}

export const NAMES: Record<ChartKind, string> = { column: 'Column chart', bar: 'Bar chart', line: 'Line chart', area: 'Area chart', pie: 'Pie chart', doughnut: 'Doughnut chart', scatter: 'Scatter chart' };
