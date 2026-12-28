/** Works out what a PDF page is made of (lines, tables, pictures) from where its letters and lines sit. */
import type { PDFPageProxy } from 'pdfjs-dist';
import { pdfjsLib } from './pdfjs';

const { OPS, Util } = pdfjsLib;

export type Run = {
  text: string; x: number; right: number; base: number; size: number;
  font: string; bold: boolean; italic: boolean; rtl: boolean;
  colour: string; link?: string; underline?: boolean; strike?: boolean; raised?: 'super' | 'sub'; /** Size of the line it sits in, for raised letters. */ full?: number;
  /** Where each word sits, until the look of every word is known. */ words?: Array<{ text: string; x: number; right: number }>;
};
export type Line = { runs: Run[]; x: number; right: number; base: number; size: number; top: number; bottom: number };
type Rect = { x0: number; y0: number; x1: number; y1: number };
export type Cell = { row: number; col: number; rows: number; cols: number; lines: Line[]; box: Rect; fill?: string };
export type Table = { kind: 'table'; top: number; bottom: number; x: number; right: number; widths: number[]; heights: number[]; cells: Cell[]; ruled: boolean; /** Colour of its lines. */ ink?: string; /** For tables without a full grid: the colour of the line above the table and under each row. */ under?: Array<string | undefined> };
export type Picture = { kind: 'picture'; top: number; bottom: number; x: number; right: number; data: Uint8Array; type: 'png' | 'jpg' };
export type TextBlock = { kind: 'text'; top: number; bottom: number; lines: Line[]; left: number; right: number };
export type Block = Table | Picture | TextBlock;
/** A long line drawn across the page on its own. */
export type Rule = { y: number; x0: number; x1: number };
export type PageLayout = { width: number; height: number; blocks: Block[]; rules: Rule[]; skipped: { slanted: boolean; background: boolean }; /** Set when the page holds no words at all. */ scan?: Picture };

const near = (a: number, b: number, t = 2.5) => Math.abs(a - b) <= t;
const inside = (r: Run, b: Rect, t = 1.5) => { const x = (r.x + r.right) / 2; const y = r.base - r.size * 0.3; return x > b.x0 - t && x < b.x1 + t && y > b.y0 - t && y < b.y1 + t; };
const chars = (l: Line) => l.runs.reduce((n, r) => n + r.text.length, 0);

/** What a line says, with a space where the page leaves room for one. */
export const words = (l: Line) => { let s = ''; let edge: number | null = null; for (const r of l.runs) { if (edge !== null && Math.abs(r.x - edge) > r.size * 0.16 && !s.endsWith(' ') && !r.rtl) s += ' '; s += r.text; edge = r.right; } return s; };

/* ---- fonts ---- */

const KNOWN: Array<[RegExp, string]> = [
  [/carlito|calibri/i, 'Calibri'], [/arimo|liberationsans|arial|helvetica|nimbussan/i, 'Arial'], [/tinos|liberationserif|times|nimbusrom/i, 'Times New Roman'],
  [/cousine|liberationmono|courier|nimbusmon/i, 'Courier New'], [/caladea|cambria/i, 'Cambria'], [/georgia/i, 'Georgia'], [/verdana/i, 'Verdana'], [/tahoma/i, 'Tahoma'],
  [/trebuchet/i, 'Trebuchet MS'], [/garamond/i, 'Garamond'], [/consolas/i, 'Consolas'], [/segoeui/i, 'Segoe UI'], [/aptos/i, 'Aptos'], [/centurygothic/i, 'Century Gothic'], [/palatino/i, 'Palatino Linotype'], [/bookantiqua/i, 'Book Antiqua'],
];
function fontOf(page: PDFPageProxy, id: string, fallback: string): { name: string; bold: boolean; italic: boolean } {
  let raw = '';
  let flags: { bold?: boolean; black?: boolean; italic?: boolean } = {};
  try { if (page.commonObjs.has(id)) { const f = page.commonObjs.get(id) as { name?: string } & typeof flags; raw = f.name ?? ''; flags = f; } } catch { /* use the fallback */ }
  const name = raw.replace(/^[A-Z]{6}\+/, '');
  const known = KNOWN.find(([re]) => re.test(name.replace(/[\s-]/g, '')))?.[1];
  return {
    name: known ?? (/mono/.test(fallback) ? 'Courier New' : /^serif/.test(fallback) ? 'Times New Roman' : 'Arial'),
    bold: Boolean(flags.bold || flags.black) || /bold|black|heavy|semib|demi/i.test(name),
    italic: Boolean(flags.italic) || /italic|oblique/i.test(name),
  };
}

/* ---- words into lines ---- */

export const MARKER = /^(?:[•●▪■◦○‣⁃·∙►➢✓✔❖\uF000-\uF0FF]|[-–—*](?=\s|$)|\(?(?:\d{1,3}(?:\.\d{1,3})*|[a-zA-Z]|[ivxIVX]{1,5})[.)]|\d{1,3}(?:\.\d{1,3})+)$/;

export function makeLines(runs: Run[]): Line[] {
  const lines: Line[] = [];
  for (const r of [...runs].sort((a, b) => a.base - b.base || a.x - b.x)) {
    r.raised = undefined; r.full = undefined;
    const top = r.base - r.size * 0.78; const bottom = r.base + r.size * 0.22;
    let home: Line | undefined;
    for (let i = lines.length - 1; i >= 0 && i >= lines.length - 6; i -= 1) {
      const l = lines[i];
      const shared = Math.min(bottom, l.bottom) - Math.max(top, l.top);
      // Two pieces above each other are two lines, even beside a tall heading.
      if (shared > 0.55 * Math.min(bottom - top, l.bottom - l.top) && !l.runs.some((o) => Math.min(o.right, r.right) - Math.max(o.x, r.x) > 2)) { home = l; break; }
    }
    if (!home) { lines.push({ runs: [r], x: r.x, right: r.right, base: r.base, size: r.size, top, bottom }); continue; }
    home.runs.push(r);
    if (r.size > home.size) { home.size = r.size; home.base = r.base; home.top = top; home.bottom = bottom; }
  }
  for (const l of lines) {
    const rtl = l.runs.filter((r) => r.rtl).length > l.runs.length / 2;
    l.runs.sort((a, b) => (rtl ? b.x - a.x : a.x - b.x));
    l.x = Math.min(...l.runs.map((r) => r.x)); l.right = Math.max(...l.runs.map((r) => r.right));
    for (const r of l.runs) if (r.size < l.size * 0.82) { if (r.base < l.base - l.size * 0.15) r.raised = 'super'; else if (r.base > l.base + l.size * 0.06) r.raised = 'sub'; if (r.raised) r.full = l.size; }
  }
  return lines.sort((a, b) => a.base - b.base || a.x - b.x);
}

/** The pieces of a line that have a wide gap between them. */
export function segments(l: Line, gap = 1.15): Line[] {
  const out: Run[][] = [];
  let edge = -Infinity;
  for (const r of [...l.runs].sort((a, b) => a.x - b.x)) {
    if (r.x - edge > gap * l.size || !out.length) out.push([r]); else out[out.length - 1].push(r);
    edge = Math.max(edge, r.right);
  }
  // “1.   Some words” is a numbered line, not two columns.
  if (out.length === 2 && MARKER.test(out[0].map((r) => r.text).join('').trim())) out.splice(0, 2, [...out[0], ...out[1]]);
  return out.map((runs) => ({ ...l, runs, x: runs[0].x, right: Math.max(...runs.map((r) => r.right)) }));
}

/* ---- reading order on pages with columns of text ---- */

function regions(runs: Run[], depth = 0): Run[][] {
  const segs = makeLines(runs).flatMap((l) => segments(l));
  if (segs.length < 12 || depth > 2) return [runs];
  const x0 = Math.min(...segs.map((s) => s.x)); const x1 = Math.max(...segs.map((s) => s.right));
  if (x1 - x0 < 200) return [runs];
  let best = { score: 0, x: 0, top: 0, bottom: 0 };
  for (let x = x0 + (x1 - x0) * 0.25; x < x0 + (x1 - x0) * 0.75; x += 3) {
    let band: Line[] = [];
    const close = () => {
      const left = band.filter((s) => s.right <= x); const right = band.filter((s) => s.x >= x);
      const prose = (side: Line[]) => side.length >= 5 && side.reduce((n, s) => n + chars(s), 0) / side.length >= 20;
      const room = Math.min(...right.map((s) => s.x)) - Math.max(...left.map((s) => s.right));
      if (prose(left) && prose(right) && room >= 8) {
        const score = band.length + room / 100;
        if (score > best.score) best = { score, x, top: Math.min(...band.map((s) => s.top)), bottom: Math.max(...band.map((s) => s.bottom)) };
      }
      band = [];
    };
    for (const s of segs) { if (s.x < x && s.right > x) close(); else band.push(s); }
    close();
  }
  if (!best.score) return [runs];
  const mid = (r: Run) => r.base - r.size * 0.3;
  const above = runs.filter((r) => mid(r) < best.top); const below = runs.filter((r) => mid(r) > best.bottom);
  const band = runs.filter((r) => mid(r) >= best.top && mid(r) <= best.bottom);
  return [...(above.length ? regions(above, depth + 1) : []), ...regions(band.filter((r) => r.right <= best.x + 1), depth + 1), ...regions(band.filter((r) => r.right > best.x + 1), depth + 1), ...(below.length ? regions(below, depth + 1) : [])].filter((g) => g.length);
}

/* ---- tables ---- */

type Seg = { at: number; from: number; to: number };
function joinSegs(list: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const s of [...list].sort((a, b) => a.at - b.at || a.from - b.from)) {
    const hit = out.find((o) => near(o.at, s.at, 1.6) && s.from <= o.to + 3 && s.to >= o.from - 3);
    if (hit) { hit.from = Math.min(hit.from, s.from); hit.to = Math.max(hit.to, s.to); } else out.push({ ...s });
  }
  return out;
}
const spots = (values: number[], t = 3.5) => { const out: number[] = []; for (const v of [...values].sort((a, b) => a - b)) if (!out.length || v - out[out.length - 1] > t) out.push(v); return out; };

/** Tables with drawn lines around the cells. */
function ruledTables(h: Seg[], v: Seg[]): Table[] {
  const groups: Array<{ h: Seg[]; v: Seg[] }> = [];
  const touch = (a: Seg, b: Seg) => a.at >= b.from - 3 && a.at <= b.to + 3 && b.at >= a.from - 3 && b.at <= a.to + 3;
  const left = new Set([...h.map((s) => ['h', s] as const), ...v.map((s) => ['v', s] as const)]);
  for (const start of left) {
    left.delete(start);
    const g: (typeof groups)[number] = { h: [], v: [] };
    const todo = [start];
    while (todo.length) {
      const [dir, s] = todo.pop()!;
      g[dir].push(s);
      for (const other of left) if (other[0] !== dir && touch(s, other[1])) { left.delete(other); todo.push(other); }
    }
    groups.push(g);
  }
  return groups.flatMap((g): Table[] => {
    const xs = spots(g.v.map((s) => s.at)); const ys = spots(g.h.map((s) => s.at));
    if (xs.length < 2 || ys.length < 2 || (xs.length === 2 && ys.length === 2)) return [];
    const nc = xs.length - 1; const nr = ys.length - 1;
    const wallRight = (r: number, c: number) => { const y = (ys[r] + ys[r + 1]) / 2; return g.v.some((s) => near(s.at, xs[c + 1], 3.6) && s.from < y && s.to > y); };
    const wallBelow = (r: number, c: number) => { const x = (xs[c] + xs[c + 1]) / 2; return g.h.some((s) => near(s.at, ys[r + 1], 3.6) && s.from < x && s.to > x); };
    const taken = Array.from({ length: nr }, () => Array<boolean>(nc).fill(false));
    const cells: Cell[] = [];
    for (let r = 0; r < nr; r += 1) for (let c = 0; c < nc; c += 1) {
      if (taken[r][c]) continue;
      let cols = 1; let rows = 1;
      while (c + cols < nc && !taken[r][c + cols] && !wallRight(r, c + cols - 1)) cols += 1;
      while (r + rows < nr && !Array.from({ length: cols }, (_, i) => wallBelow(r + rows - 1, c + i)).some(Boolean)) rows += 1;
      for (let i = 0; i < rows; i += 1) for (let j = 0; j < cols; j += 1) taken[r + i][c + j] = true;
      cells.push({ row: r, col: c, rows, cols, lines: [], box: { x0: xs[c], x1: xs[c + cols], y0: ys[r], y1: ys[r + rows] } });
    }
    if (cells.length < 2) return [];
    return [{ kind: 'table', ruled: true, x: xs[0], right: xs[nc], top: ys[0], bottom: ys[nr], widths: xs.slice(1).map((x, i) => x - xs[i]), heights: ys.slice(1).map((y, i) => y - ys[i]), cells }];
  });
}

/** Tables made only by lining words up. Returns the table and how many lines it used. */
function plainTable(lines: Line[], from: number): { table: Table; used: number } | null {
  let cols: Array<[number, number]> = [];
  const rows: Line[][] = [];
  let i = from; let full = 0;
  for (; i < lines.length; i += 1) {
    const l = lines[i];
    if (rows.length && l.base - lines[i - 1].base > Math.max(l.size, lines[i - 1].size) * 3.2) break;
    const segs = segments(l);
    if (!rows.length && segs.length < 2) return null;
    const next: Array<[number, number]> = [];
    for (const [a, b] of [...cols, ...segs.map((s) => [s.x, s.right] as [number, number])].sort((p, q) => p[0] - q[0])) { const last = next[next.length - 1]; if (last && a <= last[1] + 2) last[1] = Math.max(last[1], b); else next.push([a, b]); }
    if (next.length < 2 || next.length < cols.length) break;
    if (segs.length === 1 && next.length > cols.length) break;
    // A single piece in the first column with nothing beside it ends the table, unless more rows follow.
    if (segs.length === 1 && (i + 1 >= lines.length || (segments(lines[i + 1]).length < 2 && segs[0].x <= next[0][1]))) break;
    cols = next;
    if (segs.length > 1) full += 1;
    rows.push(segs);
  }
  if (cols.length < 2 || full < (cols.length > 2 ? 2 : 3)) return null;
  const used = rows.length;
  const colOf = (s: Line) => cols.findIndex(([a, b]) => s.x >= a - 2 && s.x <= b + 2);
  const firsts = rows.map((segs) => segs.find((s) => colOf(s) === 0)?.runs.map((r) => r.text).join('').trim()).filter(Boolean) as string[];
  if (cols.length === 2 && firsts.every((t) => MARKER.test(t))) return null;
  // Each column reaches halfway into the space beside it.
  const edges = [cols[0][0], ...cols.slice(1).map(([a], c) => (cols[c][1] + a) / 2), cols[cols.length - 1][1]];
  const grid: Array<{ top: number; bottom: number; cells: Line[][] }> = [];
  rows.forEach((segs, n) => {
    const prev = grid[grid.length - 1];
    const tight = n > 0 && segs[0].base - rows[n - 1][0].base < segs[0].size * 1.45;
    const wrapped = prev && tight && !segs.some((s) => colOf(s) === 0) && segs.length < cols.length;
    const row = wrapped ? prev : { top: segs[0].top, bottom: segs[0].bottom, cells: cols.map(() => [] as Line[]) };
    segs.forEach((s) => row.cells[Math.max(0, colOf(s))].push(s));
    row.bottom = segs[0].bottom;
    if (!wrapped) grid.push(row);
  });
  const cells = grid.flatMap((row, r) => row.cells.map((ls, c): Cell => ({ row: r, col: c, rows: 1, cols: 1, lines: ls, box: { x0: edges[c], x1: edges[c + 1], y0: row.top, y1: row.bottom } })));
  return { used, table: { kind: 'table', ruled: false, x: edges[0], right: edges[edges.length - 1], top: grid[0].top, bottom: grid[grid.length - 1].bottom, widths: edges.slice(1).map((x, c) => x - edges[c]), heights: grid.map((g, r) => (grid[r + 1] ? grid[r + 1].top : g.bottom) - g.top), cells } };
}

/* ---- reading one page ---- */

const SCALE = 2;
const hex = (r: number, g: number, b: number) => [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();

export async function readLayout(page: PDFPageProxy): Promise<PageLayout> {
  const view = page.getViewport({ scale: 1 });
  const { width, height } = view;
  const scale = Math.min(SCALE, Math.sqrt(16e6 / (width * height)));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.ceil(width * scale), height: Math.ceil(height * scale) });
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  await page.render({ canvasContext: g, viewport: page.getViewport({ scale }) }).promise;
  const [content, ops, notes] = await Promise.all([page.getTextContent(), page.getOperatorList(), page.getAnnotations().catch(() => [])]);
  const pixels = g.getImageData(0, 0, canvas.width, canvas.height);

  /** The background and the colour that stands out most from it, inside a box. */
  const look = ({ x0, y0, x1, y1 }: Rect, around = 0) => {
    const counts = new Map<number, number>(); const ring = new Map<number, number>();
    const px = (v: number, max: number) => Math.max(0, Math.min(max - 1, Math.round(v * scale)));
    const [a, b, c, d] = [px(x0, canvas.width), px(y0, canvas.height), px(x1, canvas.width), px(y1, canvas.height)];
    const step = Math.max(1, Math.floor(Math.sqrt(((c - a) * (d - b)) / 6000)));
    const at = (x: number, y: number) => { const i = (y * canvas.width + x) * 4; return (pixels.data[i] << 16) | (pixels.data[i + 1] << 8) | pixels.data[i + 2]; };
    for (let y = b; y <= d; y += step) for (let x = a; x <= c; x += step) { const v = at(x, y); counts.set(v, (counts.get(v) ?? 0) + 1); }
    let back = 0xffffff; let most = 0;
    if (around) {
      // Bold letters can hold more ink than paper, so take the background from the edge of the box.
      const [e, f, i, j] = [px(x0 - around, canvas.width), px(y0 - around, canvas.height), px(x1 + around, canvas.width), px(y1 + around, canvas.height)];
      const see = (x: number, y: number) => { const v = at(x, y); ring.set(v, (ring.get(v) ?? 0) + 1); };
      for (let x = e; x <= i; x += step) { see(x, f); see(x, j); }
      for (let y = f; y <= j; y += step) { see(e, y); see(i, y); }
    }
    (around ? ring : counts).forEach((n, v) => { if (n > most) { most = n; back = v; } });
    const far = (v: number) => ((v >> 16) - (back >> 16)) ** 2 + (((v >> 8) & 255) - ((back >> 8) & 255)) ** 2 + ((v & 255) - (back & 255)) ** 2;
    // The commonest colour among those that clearly stand out, so one full stop doesn't decide for a word.
    let front = back; let best = 0; let often = 0;
    counts.forEach((_, v) => { best = Math.max(best, far(v)); });
    counts.forEach((n, v) => { if (n > often && best && far(v) >= best * 0.5) { often = n; front = v; } });
    const split = (v: number) => [v >> 16, (v >> 8) & 255, v & 255] as const;
    return { back: split(back), front: split(front) };
  };

  /* words */
  const skipped = { slanted: false, background: false };
  let runs: Run[] = [];
  const aside: Run[] = [];
  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const t = Util.transform(view.transform, item.transform) as number[];
    const size = Math.hypot(t[2], t[3]) || Math.hypot(t[0], t[1]);
    const angle = Math.abs(Math.atan2(t[1], t[0]) * (180 / Math.PI));
    const style = content.styles[item.fontName];
    const f = fontOf(page, item.fontName, style?.fontFamily ?? '');
    const whole = item.str.replace(/[\uFB00-\uFB04]/g, (c) => ['ff', 'fi', 'fl', 'ffi', 'ffl'][c.charCodeAt(0) - 0xfb00]).replace(/\u00A0/g, ' ');
    g.font = `${f.italic ? 'italic ' : ''}100px "${item.fontName}", ${style?.fontFamily || 'sans-serif'}`;
    const total = g.measureText(whole).width || 1;
    const along = (i: number) => t[4] + (item.width * g.measureText(whole.slice(0, i)).width) / total;
    const base = { base: t[5], size: Math.round(size * 4) / 4, font: f.name, bold: f.bold, italic: f.italic, rtl: item.dir === 'rtl', colour: '000000' };
    if (angle > 3) { if (angle > 80 && angle < 100) aside.push({ ...base, text: whole.trim(), x: t[4], right: t[4] + size }); else skipped.slanted = true; continue; }
    // Several spaces in a row were used to line things up, so treat what follows as a separate piece.
    for (const m of whole.matchAll(/\S+(?:\s{1,2}\S+)*/g)) {
      const words = [...m[0].matchAll(/\S+/g)].map((w) => ({ text: w[0], x: along(m.index + w.index), right: along(m.index + w.index + w[0].length) }));
      runs.push({ ...base, text: m[0].replace(/\s+/g, ' '), x: words[0].x, right: words[words.length - 1].right, words: item.dir === 'rtl' ? undefined : words });
    }
  }
  // The same words printed twice in one place (a common way to fake bold) count once.
  const once = new Set<string>();
  runs = runs.filter((r) => { const k = `${r.text}|${Math.round(r.x)}|${Math.round(r.base)}`; if (once.has(k)) return false; once.add(k); return true; });

  /* lines, boxes and pictures */
  const flat: Seg[] = []; const tall: Seg[] = []; const shapes: Rect[] = []; const pictures: Array<{ id: string; m: number[]; box: Rect }> = [];
  let m = view.transform as number[]; const stack: number[][] = [];
  let path: { rects: Rect[]; segs: Array<[number, number, number, number]>; box: Rect | null; curved: boolean } = { rects: [], segs: [], box: null, curved: false };
  const P = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const edge = (x0: number, y0: number, x1: number, y1: number) => {
    if (Math.abs(y1 - y0) < 0.8 && Math.abs(x1 - x0) > 3) flat.push({ at: (y0 + y1) / 2, from: Math.min(x0, x1), to: Math.max(x0, x1) });
    else if (Math.abs(x1 - x0) < 0.8 && Math.abs(y1 - y0) > 3) tall.push({ at: (x0 + x1) / 2, from: Math.min(y0, y1), to: Math.max(y0, y1) });
  };
  const paint = (stroke: boolean) => {
    for (const r of path.rects) {
      const [w, h] = [r.x1 - r.x0, r.y1 - r.y0];
      if (h < 3 && w > 3) flat.push({ at: (r.y0 + r.y1) / 2, from: r.x0, to: r.x1 });
      else if (w < 3 && h > 3) tall.push({ at: (r.x0 + r.x1) / 2, from: r.y0, to: r.y1 });
      else if (stroke) { edge(r.x0, r.y0, r.x1, r.y0); edge(r.x0, r.y1, r.x1, r.y1); edge(r.x0, r.y0, r.x0, r.y1); edge(r.x1, r.y0, r.x1, r.y1); }
    }
    if (stroke) path.segs.forEach((s) => edge(...s));
    if (path.box && !(path.box.x1 - path.box.x0 > width * 0.75 && path.box.y1 - path.box.y0 > height * 0.6)) shapes.push(path.box);
  };
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i] as unknown[];
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() ?? m;
    else if (fn === OPS.transform) m = Util.transform(m, args as number[]) as number[];
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (Array.isArray(args[0])) m = Util.transform(m, args[0] as number[]) as number[]; }
    else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() ?? m;
    else if (fn === OPS.constructPath) {
      const codes = args[0] as number[]; const c = args[1] as number[];
      let j = 0; let at: [number, number] = [0, 0]; let start = at;
      const grow = (...pts: Array<[number, number]>) => { for (const [x, y] of pts) path.box = path.box ? { x0: Math.min(path.box.x0, x), y0: Math.min(path.box.y0, y), x1: Math.max(path.box.x1, x), y1: Math.max(path.box.y1, y) } : { x0: x, y0: y, x1: x, y1: y }; };
      for (const code of codes) {
        if (code === OPS.rectangle) { const [x, y, w, h] = [c[j], c[j + 1], c[j + 2], c[j + 3]]; j += 4; const a = P(x, y); const b = P(x + w, y + h); path.rects.push({ x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) }); grow(a, b); }
        else if (code === OPS.moveTo) { at = P(c[j], c[j + 1]); j += 2; start = at; grow(at); }
        else if (code === OPS.lineTo) { const to = P(c[j], c[j + 1]); j += 2; path.segs.push([...at, ...to]); at = to; grow(at); }
        else if (code === OPS.curveTo) { at = P(c[j + 4], c[j + 5]); j += 6; path.curved = true; grow(at); }
        else if (code === OPS.curveTo2 || code === OPS.curveTo3) { at = P(c[j + 2], c[j + 3]); j += 4; path.curved = true; grow(at); }
        else if (code === OPS.closePath) { path.segs.push([...at, ...start]); at = start; }
      }
    } else if (fn === OPS.stroke || fn === OPS.closeStroke || fn === OPS.fillStroke || fn === OPS.eoFillStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke || fn === OPS.fill || fn === OPS.eoFill || fn === OPS.endPath) {
      if (fn === OPS.fill || fn === OPS.eoFill) {
        // A thin four-sided shape is a line too, even when it was drawn corner by corner.
        const b = path.box; if (b && !path.curved && !path.rects.length && path.segs.length <= 5 && (b.x1 - b.x0 < 3 || b.y1 - b.y0 < 3)) path.rects.push(b);
        paint(false);
      } else if (fn !== OPS.endPath) paint(true);
      path = { rects: [], segs: [], box: null, curved: false };
    } else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const corners = [P(0, 0), P(1, 0), P(0, 1), P(1, 1)];
      const box = { x0: Math.min(...corners.map((p) => p[0])), x1: Math.max(...corners.map((p) => p[0])), y0: Math.min(...corners.map((p) => p[1])), y1: Math.max(...corners.map((p) => p[1])) };
      if (typeof args[0] === 'string') pictures.push({ id: args[0], m, box });
    }
  });

  const crop = async (box: Rect, sharp = 3): Promise<Picture | null> => {
    const s = Math.min(sharp, Math.sqrt(12e6 / Math.max(1, (box.x1 - box.x0) * (box.y1 - box.y0))));
    const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round((box.x1 - box.x0) * s)), height: Math.max(1, Math.round((box.y1 - box.y0) * s)) });
    await page.render({ canvasContext: c.getContext('2d')!, viewport: page.getViewport({ scale: s, offsetX: -box.x0 * s, offsetY: -box.y0 * s }) }).promise;
    return packPicture(c, box);
  };

  if (!runs.length && !aside.length) {
    const scan = pictures.length || shapes.length ? await crop({ x0: 0, y0: 0, x1: width, y1: height }, 2.2) : undefined;
    return { width, height, blocks: [], rules: [], skipped, scan: scan ?? undefined };
  }

  /* drawings (charts, logos, diagrams) become one picture each */
  // Browsers draw list dots as little shapes. Put them back as real bullets.
  for (let i = shapes.length - 1; i >= 0; i -= 1) {
    const b = shapes[i]; const w = b.x1 - b.x0; const tallness = b.y1 - b.y0; const cy = (b.y0 + b.y1) / 2;
    if (w < 1.2 || w > 9 || Math.abs(w - tallness) > 1.5) continue;
    const r = runs.find((o) => w < o.size * 0.7 && cy > o.base - o.size * 0.7 && cy < o.base && o.x - b.x1 > 0 && o.x - b.x1 < o.size * 2.5 && !runs.some((q) => q !== o && Math.abs(q.base - o.base) < 2 && q.right <= o.x && q.right > b.x0 - 4));
    if (!r) continue;
    runs.push({ ...r, text: '•', words: undefined, bold: false, italic: false, x: b.x0, right: b.x1 });
    shapes.splice(i, 1);
  }
  const h = joinSegs(flat); const v = joinSegs(tall);
  const tables = ruledTables(h, v);
  const inTable = (b: Rect) => tables.some((t) => b.x0 > t.x - 4 && b.x1 < t.right + 4 && b.y0 > t.top - 4 && b.y1 < t.bottom + 4);
  const blobs: Array<Rect & { n: number }> = [];
  for (const s of shapes) {
    if (inTable(s) || (s.y1 - s.y0 < 3 && s.x1 - s.x0 > 40)) continue;
    let b = { ...s, n: 1 };
    for (let i = blobs.length - 1; i >= 0; i -= 1) { const o = blobs[i]; if (o.x0 < b.x1 + 20 && o.x1 > b.x0 - 20 && o.y0 < b.y1 + 14 && o.y1 > b.y0 - 14) { b = { x0: Math.min(o.x0, b.x0), y0: Math.min(o.y0, b.y0), x1: Math.max(o.x1, b.x1), y1: Math.max(o.y1, b.y1), n: o.n + b.n }; blobs.splice(i, 1); } }
    blobs.push(b);
  }
  const drawn: Picture[] = [];
  for (const b of blobs) {
    const words = runs.filter((r) => inside(r, b)).reduce((n, r) => n + r.text.length, 0);
    // Mostly words with a frame round them is text, not a drawing.
    if (b.n < 4 || b.x1 - b.x0 < 30 || b.y1 - b.y0 < 20 || words > ((b.x1 - b.x0) * (b.y1 - b.y0)) / 350) continue;
    // Small words right beside a chart are its labels.
    const common = [...runs].sort((p, q) => q.text.length - p.text.length)[0]?.size ?? 10;
    for (const r of runs.filter((o) => o.text.length < 16 && o.size < common * 0.95 && inside(o, { x0: b.x0 - 34, x1: b.x1 + 34, y0: b.y0 - 16, y1: b.y1 + 18 }, 0))) { b.x0 = Math.min(b.x0, r.x); b.x1 = Math.max(b.x1, r.right); b.y0 = Math.min(b.y0, r.base - r.size * 0.8); b.y1 = Math.max(b.y1, r.base + r.size * 0.25); }
    const box = { x0: Math.max(0, b.x0 - 2), y0: Math.max(0, b.y0 - 2), x1: Math.min(width, b.x1 + 2), y1: Math.min(height, b.y1 + 2) };
    const pic = await crop(box);
    if (pic) { drawn.push(pic); runs = runs.filter((r) => !inside(r, box)); }
  }

  /* photos */
  for (const p of pictures) {
    const w = p.box.x1 - p.box.x0; const tallness = p.box.y1 - p.box.y0;
    if (w < 6 || tallness < 6 || drawn.some((d) => p.box.x0 >= d.x - 3 && p.box.x1 <= d.right + 3 && p.box.y0 >= d.top - 3 && p.box.y1 <= d.bottom + 3)) continue;
    if (w > width * 0.85 && tallness > height * 0.75) { skipped.background = true; continue; }
    const pic = await photo(page, p.id, p.m, p.box).catch(() => null) ?? await crop({ x0: Math.max(0, p.box.x0), y0: Math.max(0, p.box.y0), x1: Math.min(width, p.box.x1), y1: Math.min(height, p.box.y1) });
    if (pic) drawn.push(pic);
  }

  /* how each piece of text looks */
  const links = (notes as Array<{ subtype: string; url?: string; rect: number[] }>).filter((n) => n.subtype === 'Link' && n.url && /^(https?|mailto):/i.test(n.url)).map((n) => { const a = view.convertToViewportRectangle(n.rect); return { url: n.url!, box: { x0: Math.min(a[0], a[2]), x1: Math.max(a[0], a[2]), y0: Math.min(a[1], a[3]), y1: Math.max(a[1], a[3]) } }; });
  const loose = h.filter((s) => !tables.some((t) => s.at > t.top - 3 && s.at < t.bottom + 3 && s.from > t.x - 5 && s.to < t.right + 5));
  const inTables = (r: Run) => tables.some((t) => inside(r, { x0: t.x, x1: t.right, y0: t.top, y1: t.bottom }));
  const inkOf = (r: Run): [number, number, number] => {
    const [red, green, blue] = look({ x0: r.x, x1: r.right, y0: r.base - r.size * 0.7, y1: r.base }, r.size * 0.12).front;
    const most = Math.max(red, green, blue); const least = Math.min(red, green, blue);
    return (most < 70 && most - least < 24) || (least > 235 && !inTables(r)) ? [0, 0, 0] : [red, green, blue];
  };
  runs = runs.flatMap((r) => {
    const row = runs.filter((o) => Math.abs(o.base - r.base) < 1.5);
    const from = Math.min(...row.map((o) => o.x)) - 12; const to = Math.max(...row.map((o) => o.right)) + 12;
    const main = inkOf(r);
    const out: Run[] = [];
    for (const w of r.words ?? [r]) {
      const one: Run = { ...r, ...w, words: undefined };
      const ink = inkOf(one);
      // Small letters blur, so a slightly different shade is still the same colour.
      one.colour = hex(...(ink.every((v, i) => Math.abs(v - main[i]) < 56) ? main : ink));
      const hit = links.find((l) => inside(one, l.box, 0.5));
      one.link = hit?.url;
      // The full stop after a web address is not part of the link.
      const tail = hit && hit.box.x1 < one.right - 1 ? /[.,;:)]+$/.exec(one.text)?.[0] : undefined;
      const rest = tail && tail.length < one.text.length ? { ...one, text: tail, x: hit!.box.x1, link: undefined, colour: hex(...main) } : undefined;
      if (rest) { one.text = one.text.slice(0, -tail!.length); one.right = hit!.box.x1; }
      const crossed = (a: number, b: number) => loose.some((l) => l.at > r.base + a * r.size && l.at < r.base + b * r.size && l.from <= one.x + 2 && l.to >= one.right - 2 && l.from >= from && l.to <= to);
      one.underline = crossed(0.02, 0.24); one.strike = crossed(-0.4, -0.16);
      const last = out[out.length - 1];
      if (last && last.colour === one.colour && last.link === one.link && last.underline === one.underline && last.strike === one.strike) { last.text += ` ${one.text}`; last.right = one.right; } else out.push(one);
      if (rest) out.push({ ...rest, underline: false, strike: false });
    }
    return out;
  });

  /* lines to write on, and lines across the page */
  const rules: Rule[] = [];
  const text0 = Math.min(...runs.map((r) => r.x), width); const text1 = Math.max(...runs.map((r) => r.right), 0);
  const usual = [...runs].sort((a, b) => b.text.length - a.text.length)[0]?.size ?? 10;
  for (const s of loose) {
    if (s.to - s.from < 20 || drawn.some((d) => s.at > d.top - 2 && s.at < d.bottom + 2 && s.from > d.x - 4 && s.to < d.right + 4)) continue;
    const over = runs.filter((r) => r.x < s.to - 2 && r.right > s.from + 2 && s.at > r.base - r.size * 0.5 && s.at < r.base + r.size * 0.3);
    if (over.length) continue; // it is an underline
    const beside = runs.find((r) => s.at > r.base - r.size * 0.12 && s.at < r.base + r.size * 0.32 && (Math.abs(r.right - s.from) < width * 0.5 || Math.abs(r.x - s.to) < width * 0.5));
    if (beside || s.to - s.from < (text1 - text0) * 0.45) runs.push({ ...(beside ?? { size: usual, base: s.at, font: runs[0]?.font ?? 'Arial', rtl: false }), text: '________', bold: false, italic: false, colour: '000000', underline: false, strike: false, link: undefined, x: s.from, right: s.to });
    else rules.push({ y: s.at, x0: s.from, x1: s.to });
  }

  /* put it together */
  const blocks: Block[] = [...drawn];
  for (const t of tables) {
    const box = { x0: t.x, x1: t.right, y0: t.top, y1: t.bottom };
    const own = runs.filter((r) => inside(r, box));
    runs = runs.filter((r) => !own.includes(r));
    for (const c of t.cells) {
      c.lines = makeLines(own.filter((r) => { const x = (r.x + r.right) / 2; const y = r.base - r.size * 0.3; return x >= c.box.x0 && x < c.box.x1 && y >= c.box.y0 && y < c.box.y1; }));
      const [red, green, blue] = look({ x0: c.box.x0 + 2, x1: c.box.x1 - 2, y0: c.box.y0 + 2, y1: c.box.y1 - 2 }).back;
      if (Math.min(red, green, blue) < 250) c.fill = hex(red, green, blue);
    }
    const [red, green, blue] = look({ x0: t.x + 3, x1: t.x + Math.min(40, t.widths[0] - 3), y0: t.top - 1, y1: t.top + 1 }).front;
    t.ink = Math.max(red, green, blue) < 60 ? '000000' : hex(red, green, blue);
    blocks.push(t);
  }
  let order = 0; const place = new Map<Block, number>();
  for (const part of runs.length ? regions(runs) : []) {
    const lines = makeLines(part);
    const left = Math.min(...lines.map((l) => l.x)); const right = Math.max(...lines.map((l) => l.right));
    let text: Line[] = [];
    const flush = () => { if (text.length) { const b: TextBlock = { kind: 'text', lines: text, left, right, top: text[0].top, bottom: text[text.length - 1].bottom }; place.set(b, order); blocks.push(b); text = []; } };
    const breaks = blocks.filter((b) => b.kind !== 'text').map((b) => b.top);
    for (let i = 0; i < lines.length;) {
      const found = plainTable(lines, i);
      if (found) {
        const t = found.table; const tops = [...Array(t.heights.length).keys()].map((r) => t.cells.find((c) => c.row === r)!.box);
        const gap = tops.length > 1 ? Math.max(4, tops[1].y0 - tops[0].y1) : 8;
        t.under = [-1, ...tops.keys()].map((r) => {
          const a = r < 0 ? t.top - gap - 3 : tops[r].y1 - 3; const b = r < 0 ? t.top + 1 : tops[r + 1] ? tops[r + 1].y0 + 1 : t.bottom + gap + 3;
          const l = h.find((o) => o.at > a && o.at < b && Math.min(o.to, t.right) - Math.max(o.from, t.x) > (t.right - t.x) * 0.6);
          if (!l) return undefined;
          for (let k = rules.length - 1; k >= 0; k -= 1) if (Math.abs(rules[k].y - l.at) < 1.5) rules.splice(k, 1);
          return hex(...look({ x0: l.from + 2, x1: l.from + 30, y0: l.at - 0.6, y1: l.at + 0.6 }, 2).front);
        });
        flush(); place.set(found.table, order); blocks.push(found.table); i += found.used; continue; }
      // Text above and below a picture or table must not be joined across it.
      if (text.length && breaks.some((y) => y > text[text.length - 1].top && y < lines[i].top)) flush();
      text.push(lines[i]); i += 1;
    }
    flush(); order += 1;
  }
  // Columns are read one after the other; pictures and tables go where they start.
  const ranks = [...place.entries()];
  const rank = (b: Block) => place.get(b) ?? ranks.filter(([o]) => o.top <= b.top && (o.kind !== 'text' || (b.kind !== 'text' && o.left < b.right && o.right > b.x))).reduce((n, [, r]) => Math.max(n, r), ranks.length ? Math.min(...ranks.map(([, r]) => r)) : 0);
  const ranked = blocks.map((b) => ({ b, r: rank(b) })).sort((a, b) => a.r - b.r || a.b.top - b.b.top);
  const ordered = ranked.map(({ b }) => b);
  if (aside.length) ordered.push({ kind: 'text', lines: aside.map((r, i) => ({ runs: [r], x: 0, right: 1, base: height + i * r.size * 2, size: r.size, top: height + i * r.size * 2, bottom: height + i * r.size * 2 })), left: 0, right: 1, top: height, bottom: height });
  canvas.width = 0;
  return { width, height, blocks: ordered, rules, skipped };
}

async function packPicture(c: HTMLCanvasElement, box: Rect): Promise<Picture | null> {
  const save = (type: string, q?: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, type, q));
  const png = await save('image/png');
  // Photos are far smaller as JPEG; drawings stay sharp as PNG.
  const jpg = png && png.size > 200_000 ? await save('image/jpeg', 0.88) : null;
  const best = jpg && png && jpg.size < png.size * 0.6 && !hasClear(c) ? jpg : png;
  c.width = 0;
  return best ? { kind: 'picture', top: box.y0, bottom: box.y1, x: box.x0, right: box.x1, data: new Uint8Array(await best.arrayBuffer()), type: best === jpg ? 'jpg' : 'png' } : null;
}
function hasClear(c: HTMLCanvasElement) {
  const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
  for (let i = 3; i < data.length; i += 4 * 97) if (data[i] < 250) return true;
  return false;
}

/** The picture itself at its own sharpness, turned the way the page shows it. */
async function photo(page: PDFPageProxy, id: string, m: number[], box: Rect): Promise<Picture | null> {
  const store = id.startsWith('g_') ? page.commonObjs : page.objs;
  const img = await new Promise<{ bitmap?: ImageBitmap; data?: Uint8ClampedArray; width: number; height: number; kind?: number } | null>((ok) => { const timer = setTimeout(() => ok(null), 4000); store.get(id, (o: never) => { clearTimeout(timer); ok(o); }); });
  if (!img?.bitmap) return null;
  const s = Math.min(4000 / Math.max(img.width, img.height), 1) * Math.max(img.width / Math.hypot(m[0], m[1]), img.height / Math.hypot(m[2], m[3]));
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round((box.x1 - box.x0) * s)), height: Math.max(1, Math.round((box.y1 - box.y0) * s)) });
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.setTransform((s * m[0]) / img.width, (s * m[1]) / img.width, (-s * m[2]) / img.height, (-s * m[3]) / img.height, s * (m[4] + m[2] - box.x0), s * (m[5] + m[3] - box.y0));
  g.drawImage(img.bitmap, 0, 0);
  return packPicture(c, box);
}
