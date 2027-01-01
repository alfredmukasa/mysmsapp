/** Works out what a PDF page is made of (lines, tables, pictures) from where its letters and lines sit. */
import type { PDFPageProxy } from 'pdfjs-dist';
import type { Loss } from '../office/book';
import { pdfjsLib } from './pdfjs';

const { OPS, Util } = pdfjsLib;

export type Run = {
  text: string; x: number; right: number; base: number; size: number;
  font: string; bold: boolean; italic: boolean; rtl: boolean;
  colour: string; link?: string; underline?: boolean; strike?: boolean; raised?: 'super' | 'sub'; /** Size of the line it sits in, for raised letters. */ full?: number; /** White words, and the colour they stand on. */ on?: string; /** Marked with a highlighter. */ marked?: string;
  /** Where each word sits, until the look of every word is known. */ words?: Array<{ text: string; x: number; right: number }>;
};
export type Line = { runs: Run[]; x: number; right: number; base: number; size: number; top: number; bottom: number };
type Rect = { x0: number; y0: number; x1: number; y1: number };
export type Cell = { row: number; col: number; rows: number; cols: number; lines: Line[]; box: Rect; fill?: string; pictures?: Picture[]; /** Has no lines around it, in a table that has. */ bare?: boolean; /** No line on its left, or on its right. */ open?: [boolean, boolean] };
export type Table = { kind: 'table'; top: number; bottom: number; x: number; right: number; widths: number[]; heights: number[]; cells: Cell[]; ruled: boolean; /** Colour of its lines. A frame can have none. */ ink?: string; /** How thick they are, in points. */ weight?: number; /** One box around some words. */ panel?: boolean; /** For tables without a full grid: the colour of the line above the table and under each row. */ under?: Array<string | undefined> };
export type Picture = { kind: 'picture'; top: number; bottom: number; x: number; right: number; data: Uint8Array; type: 'png' | 'jpg'; what?: 'photo' | 'drawing' | 'words' | 'stamp' | 'background'; /** Lies under the words. */ behind?: boolean };
export type TextBlock = { kind: 'text'; top: number; bottom: number; lines: Line[]; left: number; right: number };
/** Part of a page where the words run in columns. */
export type Band = { columns: Array<{ left: number; right: number }>; top: number; bottom: number };
export type Block = (Table | Picture | TextBlock) & { col?: { band: Band; index: number } };
/** A long line drawn across the page on its own. */
export type Rule = { y: number; x0: number; x1: number };
export type PageLayout = { width: number; height: number; blocks: Block[]; rules: Rule[]; /** Set when the whole page is saved as one picture. */ scan?: Picture; /** The words were read from a picture, or came with one. */ read?: 'now' | 'before'; unsure?: string[]; losses: Loss[]; /** Words that are part of a picture now. */ drawnWords?: string[]; /** Fonts of the file, and the ones used for them. */ fonts: Map<string, string>; signed?: boolean };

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
function fontOf(page: PDFPageProxy, id: string, fallback: string): { name: string; bold: boolean; italic: boolean; raw: string } {
  let raw = '';
  let flags: { bold?: boolean; black?: boolean; italic?: boolean } = {};
  try { if (page.commonObjs.has(id)) { const f = page.commonObjs.get(id) as { name?: string } & typeof flags; raw = f.name ?? ''; flags = f; } } catch { /* use the fallback */ }
  const name = raw.replace(/^[A-Z]{6}\+/, '');
  const known = KNOWN.find(([re]) => re.test(name.replace(/[\s-]/g, '')))?.[1];
  return {
    raw: name.replace(/[,-].*$/, '').replace(/(?:PS)?MT$/, ''), name: known ?? (/mono/.test(fallback) ? 'Courier New' : /^serif/.test(fallback) ? 'Times New Roman' : 'Arial'),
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

type Part = { runs: Run[]; col?: { band: Band; index: number } };
function regions(runs: Run[], depth = 0): Part[] {
  const segs = makeLines(runs).flatMap((l) => segments(l));
  if (segs.length < 12 || depth > 2) return [{ runs }];
  const x0 = Math.min(...segs.map((s) => s.x)); const x1 = Math.max(...segs.map((s) => s.right));
  if (x1 - x0 < 200) return [{ runs }];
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
  if (!best.score) return [{ runs }];
  const mid = (r: Run) => r.base - r.size * 0.3;
  const above = runs.filter((r) => mid(r) < best.top); const below = runs.filter((r) => mid(r) > best.bottom);
  const band = runs.filter((r) => mid(r) >= best.top && mid(r) <= best.bottom);
  const sides = [regions(band.filter((r) => r.right <= best.x + 1), depth + 1), regions(band.filter((r) => r.right > best.x + 1), depth + 1)].filter((g) => g.length);
  // Three columns are found as one beside two. Everything else inside a column stays in that column.
  const columns = sides.flatMap((parts) => (parts[0].col && parts.every((p) => p.col?.band === parts[0].col!.band) ? parts[0].col.band.columns.map((_, i) => parts.filter((p) => p.col!.index === i)) : [parts]));
  const all: Band = { top: best.top, bottom: best.bottom, columns: columns.map((parts) => ({ left: Math.min(...parts.flatMap((p) => p.runs.map((r) => r.x))), right: Math.max(...parts.flatMap((p) => p.runs.map((r) => r.right))) })) };
  return [...(above.length ? regions(above, depth + 1) : []), ...columns.flatMap((parts, index) => parts.map((p) => ({ runs: p.runs, col: { band: all, index } }))), ...(below.length ? regions(below, depth + 1) : [])].filter((g) => g.runs.length);
}

/* ---- tables ---- */

type Seg = { at: number; from: number; to: number; ink?: string; wide?: number };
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
function ruledTables(h: Seg[], v: Seg[], lone: (box: Rect, ink?: string, wide?: number) => void): Table[] {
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
    if (xs.length === 2 && ys.length === 2 && g.h.length > 1 && g.v.length > 1) lone({ x0: xs[0], x1: xs[1], y0: ys[0], y1: ys[1] }, g.h[0].ink, g.h[0].wide);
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
    // Its lines have the colour that most of their length has.
    const long = new Map<string, number>(); let weight = 0; let whole = 0;
    for (const o of [...g.h, ...g.v]) if (o.ink) { long.set(o.ink, (long.get(o.ink) ?? 0) + o.to - o.from); weight += (o.wide ?? 0.5) * (o.to - o.from); whole += o.to - o.from; }
    const ink = [...long.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    return [{ kind: 'table', ruled: true, ink, weight: whole ? weight / whole : undefined, x: xs[0], right: xs[nc], top: ys[0], bottom: ys[nr], widths: xs.slice(1).map((x, i) => x - xs[i]), heights: ys.slice(1).map((y, i) => y - ys[i]), cells }];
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
    // Nothing of it stands under any column: a footer, not a row.
    if (rows.length > 2 && segs.every((s) => cols.every(([a, b]) => s.right < a - 2 || s.x > b + 2))) break;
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

/** Words in line with the rows of a table, but outside its lines, are columns of that table. */
function annex(t: Table, runs: Run[]) {
  const ys = t.heights.reduce((l, v) => [...l, l[l.length - 1] + v], [t.top]); const rows = t.heights.length; if (rows < 2) return;
  const rowOf = (l: Line) => { const y = l.base - l.size * 0.3; return ys.findIndex((v, i) => i < rows && y > v && y < ys[i + 1]); };
  for (const side of [1, -1]) {
    const near = makeLines(runs.filter((r) => r.base - r.size * 0.3 > t.top && r.base - r.size * 0.3 < t.bottom && (side > 0 ? r.x >= t.right - 1 : r.right <= t.x + 1))).flatMap((l) => segments(l));
    const cols: Array<{ from: number; to: number; has: Line[] }> = [];
    for (const s of near.sort((a, b) => a.x - b.x)) { const last = cols[cols.length - 1]; if (last && s.x <= last.to + 2) { last.to = Math.max(last.to, s.right); last.has.push(s); } else cols.push({ from: s.x, to: s.right, has: [s] }); }
    for (const c of side > 0 ? cols : cols.reverse()) {
      // Prices and the like: short, one to a row, and in most of the rows. Running text beside a table is not that.
      const at = c.has.map(rowOf); if (c.has.length < Math.max(2, rows / 2) || new Set(at).size < at.length || at.includes(-1) || c.has.some((l) => chars(l) > 24) || (side > 0 ? c.from - t.right : t.x - c.to) > 120) break;
      if (runs.some((r) => r.text.length > 24 && r.x < c.to && r.right > c.from && ((r.base < t.top && r.base > t.top - r.size * 2.5) || (r.base > t.bottom && r.base < t.bottom + r.size * 2.5)))) break;
      const box = side > 0 ? { x0: t.right, x1: c.to + 2 } : { x0: c.from - 2, x1: t.x }; if (side < 0) for (const o of t.cells) o.col += 1;
      for (let r = 0; r < rows; r += 1) t.cells.push({ row: r, col: side > 0 ? t.widths.length : 0, rows: 1, cols: 1, lines: [], bare: true, box: { ...box, y0: ys[r], y1: ys[r + 1] } });
      if (side > 0) { t.widths.push(box.x1 - box.x0); t.right = box.x1; } else { t.widths.unshift(box.x1 - box.x0); t.x = box.x0; }
    }
  }
}

/** A table can have lines between its rows and none between its columns. Then the words show where the columns are. */
function partColumns(t: Table, marks: number[]) {
  for (let col = t.widths.length - 1; col >= 0; col -= 1) {
    const mine = t.cells.filter((c) => c.col === col); if (mine.some((c) => c.cols > 1 || c.rows > 1 || c.pictures || c.bare || c.lines.length > 1) || t.cells.some((c) => c.col < col && c.col + c.cols > col)) continue;
    const parts = mine.map((c) => (c.lines[0] ? segments(c.lines[0]) : [])); const n = Math.max(...parts.map((p) => p.length)); const whole = parts.filter((p) => p.length === n); if (n < 2 || whole.length < 2 || whole.length < parts.filter((p) => p.length).length * 0.6 || parts.some((p) => p.some((l) => chars(l) > 30))) continue;
    const reach = Array.from({ length: n }, (_, i) => [Math.min(...whole.map((p) => p[i].x)), Math.max(...whole.map((p) => p[i].right))]); if (reach.some(([x], i) => i && x <= reach[i - 1][1])) continue;
    const inner = reach.slice(1).map(([x], i) => marks.find((m) => m > reach[i][1] - 2 && m < x + 2) ?? (reach[i][1] + x) / 2); const edges = [mine[0].box.x0, ...inner, mine[0].box.x1];
    const at = parts.map((p) => p.map((s, i) => (p.length === n ? i : edges.findIndex((x, k) => k < n && s.x >= x - 2 && s.right <= edges[k + 1] + 2)))); if (at.some((a) => a.includes(-1) || new Set(a).size < a.length)) continue;
    t.widths.splice(col, 1, ...edges.slice(1).map((x, i) => x - edges[i])); t.cells = t.cells.flatMap((c) => { if (c.col > col) c.col += n - 1; const k = mine.indexOf(c); return k < 0 ? [c] : inner.concat(0).map((_, i): Cell => ({ ...c, col: col + i, lines: parts[k].filter((_, q) => at[k][q] === i), box: { ...c.box, x0: edges[i], x1: edges[i + 1] }, open: [i > 0, i < n - 1] })); });
  }
}

/** A coloured bar with the names of the columns, or the totals, belongs to the table it touches. Says whether it was joined. */
function joinBar(t: Table, bar: Table): boolean {
  const line = bar.cells[0].lines[0]; const top = Math.abs(bar.bottom - t.top) < 5 || (!t.ruled && bar.bottom <= t.top + 2 && t.top - bar.bottom < line.size); const below = Math.abs(bar.top - t.bottom) < 5 || (!t.ruled && bar.top >= t.bottom - 2 && bar.top - t.bottom < line.size);
  if (!(top || below) || bar.x > t.x + 4 || bar.right < t.right - 4) return false;
  const names = segments(line); if (names.length < 2) return false; let edges = t.widths.reduce((l, w) => [...l, l[l.length - 1] + w], [t.x]); let first = 0;
  const fits = (e: number[]) => { const at = names.map((s) => e.findIndex((x, i) => i < e.length - 1 && s.x >= x - 2.5 && s.right <= e[i + 1] + 2.5)); return !at.includes(-1) && new Set(at).size === at.length ? at : null; };
  // The bar may be wider than the table, and then has names for columns of its own.
  const before = names.filter((s) => s.right <= t.x + 2); const after = names.filter((s) => s.x >= t.right - 2);
  if (before.length) { edges = [bar.x, ...before.slice(1).map((s) => s.x - 3), ...edges]; first = before.length; } else if (!t.ruled || t.cells.some((c) => c.bare && c.col === 0)) edges[0] = Math.min(edges[0], bar.x);
  if (after.length) edges = [...edges, ...after.slice(1).map((s) => s.x - 3), bar.right]; else if (!t.ruled || t.cells.some((c) => c.bare && c.col === t.widths.length - 1)) edges[edges.length - 1] = Math.max(edges[edges.length - 1], bar.right);
  let at: number[] | null = null;
  if (!t.ruled && names.length === t.widths.length) {
    // Names on the left and numbers on the right of the same column: the columns part between the two.
    const reach = names.map((s, c) => { const all = [s, ...t.cells.filter((o) => o.col === c && o.cols === 1).flatMap((o) => o.lines)]; return [Math.min(...all.map((l) => l.x)), Math.max(...all.map((l) => l.right))]; });
    if (reach.every(([x], c) => !c || x > reach[c - 1][1])) { edges = [Math.min(bar.x, reach[0][0]), ...reach.slice(1).map(([x], c) => (reach[c][1] + x) / 2), Math.max(bar.right, reach[reach.length - 1][1])]; at = names.map((_, c) => c); first = 0; }
  }
  at ??= fits(edges);
  if (!at) return false;
  const rows = t.heights.length; const ys = t.heights.reduce((l, v) => [...l, l[l.length - 1] + v], [t.top]); const total = edges.length - 1;
  for (const c of t.cells) { c.col += first; c.box = { ...c.box, x0: edges[c.col], x1: edges[c.col + c.cols] }; }
  for (let c = 0; c < total; c += 1) if (c < first || c >= first + t.widths.length) for (let r = 0; r < rows; r += 1) t.cells.push({ row: r, col: c, rows: 1, cols: 1, lines: [], bare: t.ruled || undefined, box: { x0: edges[c], x1: edges[c + 1], y0: ys[r], y1: ys[r + 1] } });
  if (top) for (const c of t.cells) c.row += 1;
  for (let c = 0; c < total; c += 1) { const k = at.indexOf(c); t.cells.push({ row: top ? 0 : rows, col: c, rows: 1, cols: 1, lines: k < 0 ? [] : [names[k]], fill: bar.cells[0].fill, bare: (t.ruled && !bar.ink) || undefined, box: { x0: edges[c], x1: edges[c + 1], y0: bar.top, y1: bar.bottom } }); }
  if (top) { t.heights.unshift(t.top - bar.top); t.top = bar.top; t.under?.unshift(undefined); } else { t.heights[rows - 1] += Math.max(0, bar.top - t.bottom); t.heights.push(bar.bottom - bar.top); t.bottom = bar.bottom; t.under?.push(undefined); }
  t.x = edges[0]; t.right = edges[total]; t.widths = edges.slice(1).map((x, i) => x - edges[i]); return true;
}

/* ---- reading one page ---- */

const SCALE = 2;
type Clip = { shape: Path2D; box: Rect };
const meet = (a: Rect, b: Rect): Rect => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
const hex = (r: number, g: number, b: number) => [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();

export async function readLayout(page: PDFPageProxy, { editable = false, ocr }: { /** Everything that can be words has to be words. */ editable?: boolean; /** Reads the words of a picture of the page. */ ocr?: (picture: HTMLCanvasElement) => Promise<Array<{ text: string; x0: number; y0: number; x1: number; y1: number; base: number; size: number; sure: number }>> } = {}): Promise<PageLayout> {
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

  /** Places on a scanned page that have ink but no words: logos, signatures, photos. */
  const leftover = (list: Run[]): Rect[] => {
    const size = 6; const [nx, ny] = [Math.ceil(width / size), Math.ceil(height / size)]; const paper = look({ x0: 0, y0: 0, x1: width, y1: height }).back; const ink = new Uint8Array(nx * ny);
    for (let cy = 0; cy < ny; cy += 1) for (let cx = 0; cx < nx; cx += 1) {
      const [x, y] = [(cx + 0.5) * size, (cy + 0.5) * size]; if (list.some((r) => x > r.x - 5 && x < r.right + 5 && y > r.base - r.size - 3 && y < r.base + r.size * 0.35 + 3)) continue;
      let dark = 0; let all = 0; for (let py = Math.floor(cy * size * scale); py < Math.min(canvas.height, (cy + 1) * size * scale); py += 2) for (let px = Math.floor(cx * size * scale); px < Math.min(canvas.width, (cx + 1) * size * scale); px += 2) { const i = (py * canvas.width + px) * 4; all += 1; if (Math.abs(pixels.data[i] - paper[0]) + Math.abs(pixels.data[i + 1] - paper[1]) + Math.abs(pixels.data[i + 2] - paper[2]) > 110) dark += 1; }
      if (dark > all * 0.06) ink[cy * nx + cx] = 1;
    }
    const out: Rect[] = [];
    for (let i = 0; i < ink.length; i += 1) {
      if (ink[i] !== 1) continue; const todo = [i]; ink[i] = 2; let [x0, x1, y0, y1, n] = [nx, 0, ny, 0, 0];
      while (todo.length) { const k = todo.pop()!; const [x, y] = [k % nx, Math.floor(k / nx)]; n += 1; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) { const [a, b] = [x + dx, y + dy]; if (a >= 0 && b >= 0 && a < nx && b < ny && ink[b * nx + a] === 1) { ink[b * nx + a] = 2; todo.push(b * nx + a); } } }
      const box = { x0: x0 * size, y0: y0 * size, x1: Math.min(width, (x1 + 1) * size), y1: Math.min(height, (y1 + 1) * size) };
      if (n >= 8 && box.x1 - box.x0 >= 20 && !(box.x1 - box.x0 > width * 0.95 && box.y1 - box.y0 > height * 0.95) && list.filter((r) => inside(r, box, 0)).length < 3) out.push(box);
    }
    if (out.length <= 40) return out;
    losses.push({ what: 'Some marks on this scan were too scattered to keep.', where, fix: 'Choose Preserve Original to keep them.' });
    return out.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0)).slice(0, 40);
  };

  /* words */
  const losses: Loss[] = []; const drawnWords: string[] = []; const where = `Page ${page.pageNumber}`; const fonts = new Map<string, string>();
  const slanted: Array<{ text: string; css: string; t: number[]; width: number; size: number }> = [];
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
    // Words outside the part of the page that shows were cut off on purpose.
    if (t[4] > width || t[4] + Math.max(item.width, size) < 0 || t[5] < 0 || t[5] - size > height) continue;
    if (angle > 3) { const side = angle > 80 && angle < 100; if (side && editable) aside.push({ ...base, text: whole.trim(), x: t[4], right: t[4] + size }); else slanted.push({ text: whole, css: `${f.italic ? 'italic ' : ''}${f.bold && !/^g_/.test(item.fontName) ? 'bold ' : ''}100px "${item.fontName}", ${style?.fontFamily || 'sans-serif'}`, t, width: item.width, size }); continue; }
    if (f.raw && f.raw.replace(/\W/g, '').toLowerCase() !== f.name.replace(/\W/g, '').toLowerCase()) fonts.set(f.raw, f.name);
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
  const flat: Seg[] = []; const tall: Seg[] = []; const shapes: Rect[] = []; const pictures: Array<{ id: string; m: number[]; box: Rect; clips: Clip[] }> = []; const frames: Array<{ box: Rect; fill?: string; ink?: string; wide: number }> = []; const inks: Array<{ colour: string; clear: number }> = [];
  type State = { m: number[]; fill?: string; stroke?: string; wide: number; clips: Clip[]; clear: number; mode: number };
  let now: State = { m: view.transform as number[], fill: '000000', stroke: '000000', wide: 1, clips: [], clear: 1, mode: 0 }; const stack: State[] = []; let tm = [1, 0, 0, 1, 0, 0]; let hidden = 0; let shown = 0; let cutting = false; let note = 0; let covered: string | undefined;
  type Path = { rects: Rect[]; segs: Array<[number, number, number, number]>; box: Rect | null; curved: boolean; shape: Path2D };
  const empty = (): Path => ({ rects: [], segs: [], box: null, curved: false, shape: new Path2D() });
  let path = empty();
  const P = (x: number, y: number): [number, number] => { const { m } = now; return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; };
  const square = () => { const c = [P(0, 0), P(1, 0), P(0, 1), P(1, 1)]; return { x0: Math.min(...c.map((p) => p[0])), x1: Math.max(...c.map((p) => p[0])), y0: Math.min(...c.map((p) => p[1])), y1: Math.max(...c.map((p) => p[1])) }; };
  const edge = (x0: number, y0: number, x1: number, y1: number, ink?: string, wide?: number) => {
    if (Math.abs(y1 - y0) < 0.8 && Math.abs(x1 - x0) > 3) lay(flat, { at: (y0 + y1) / 2, from: Math.min(x0, x1), to: Math.max(x0, x1), ink, wide });
    else if (Math.abs(x1 - x0) < 0.8 && Math.abs(y1 - y0) > 3) lay(tall, { at: (x0 + x1) / 2, from: Math.min(y0, y1), to: Math.max(y0, y1), ink, wide });
  };
  /** Only the part of a line that shows counts. */
  const lay = (list: Seg[], s: Seg) => {
    const b = now.clips.reduce((o, c) => meet(o, { x0: c.box.x0 - 2, y0: c.box.y0 - 2, x1: c.box.x1 + 2, y1: c.box.y1 + 2 }), { x0: 0, y0: 0, x1: width, y1: height }); const [a0, a1, o0, o1] = list === flat ? [b.x0, b.x1, b.y0, b.y1] : [b.y0, b.y1, b.x0, b.x1];
    const from = Math.max(s.from, a0); const to = Math.min(s.to, a1); if (s.at >= o0 && s.at <= o1 && to - from > 3) list.push({ ...s, from, to });
  };
  const paint = (stroke: boolean, fill: boolean) => {
    const wide = now.wide * Math.sqrt(Math.abs(now.m[0] * now.m[3] - now.m[1] * now.m[2]));
    for (const r of path.rects) {
      const [w, h] = [r.x1 - r.x0, r.y1 - r.y0];
      if (h < 3 && w > 3) lay(flat, { at: (r.y0 + r.y1) / 2, from: r.x0, to: r.x1, ink: fill ? now.fill : now.stroke, wide: fill ? h : wide });
      else if (w < 3 && h > 3) lay(tall, { at: (r.x0 + r.x1) / 2, from: r.y0, to: r.y1, ink: fill ? now.fill : now.stroke, wide: fill ? w : wide });
      else {
        if (stroke) { edge(r.x0, r.y0, r.x1, r.y0, now.stroke, wide); edge(r.x0, r.y1, r.x1, r.y1, now.stroke, wide); edge(r.x0, r.y0, r.x0, r.y1, now.stroke, wide); edge(r.x1, r.y0, r.x1, r.y1, now.stroke, wide); }
        frames.push({ box: r, fill: fill ? now.fill : undefined, ink: stroke ? now.stroke : undefined, wide });
      }
    }
    if (stroke) path.segs.forEach((o) => edge(...o, now.stroke, wide));
    // Some programs draw a box as four or more lines round it.
    const b = path.box; if (fill && b && !path.rects.length && !path.curved && path.segs.length > 2 && b.x1 - b.x0 > 3 && b.y1 - b.y0 > 3 && path.segs.every(([x0, y0, x1, y1]) => (near(x0, x1, 0.3) && (near(x0, b.x0, 0.3) || near(x0, b.x1, 0.3))) || (near(y0, y1, 0.3) && (near(y0, b.y0, 0.3) || near(y0, b.y1, 0.3))))) frames.push({ box: b, fill: now.fill, ink: stroke ? now.stroke : undefined, wide });
    if (path.box && path.box.x1 - path.box.x0 > width * 0.95 && path.box.y1 - path.box.y0 > height * 0.95) { if (fill) covered = now.fill; }
    else if (path.box && !(path.box.x1 - path.box.x0 > width * 0.75 && path.box.y1 - path.box.y0 > height * 0.6)) shapes.push(path.box);
  };
  const cut = (clip: Clip) => { now = { ...now, clips: [...now.clips, clip] }; };
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i] as unknown[];
    // What was added on top of the page, such as stamps, is read from the list of notes.
    if (fn === OPS.beginAnnotation) { note += 1; return; }
    if (fn === OPS.endAnnotation) { note -= 1; return; }
    if (note) return;
    if (fn === OPS.save) stack.push(now);
    else if (fn === OPS.restore) now = stack.pop() ?? now;
    else if (fn === OPS.transform) now = { ...now, m: Util.transform(now.m, args as number[]) as number[] };
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(now); if (Array.isArray(args[0])) now = { ...now, m: Util.transform(now.m, args[0] as number[]) as number[] };
      const b = args[1] as number[] | null; if (b) { const c = [P(b[0], b[1]), P(b[2], b[1]), P(b[2], b[3]), P(b[0], b[3])]; const shape = new Path2D(); c.forEach(([x, y], k) => (k ? shape.lineTo(x, y) : shape.moveTo(x, y))); shape.closePath(); cut({ shape, box: { x0: Math.min(...c.map((p) => p[0])), x1: Math.max(...c.map((p) => p[0])), y0: Math.min(...c.map((p) => p[1])), y1: Math.max(...c.map((p) => p[1])) } }); }
    } else if (fn === OPS.paintFormXObjectEnd) now = stack.pop() ?? now;
    else if (fn === OPS.setFillRGBColor) now = { ...now, fill: hex(...(args as [number, number, number])) };
    else if (fn === OPS.setStrokeRGBColor) now = { ...now, stroke: hex(...(args as [number, number, number])) };
    else if (fn === OPS.setFillColorN || fn === OPS.setFillTransparent) now = { ...now, fill: undefined };
    else if (fn === OPS.setStrokeColorN || fn === OPS.setStrokeTransparent) now = { ...now, stroke: undefined };
    else if (fn === OPS.setLineWidth) now = { ...now, wide: Number(args[0]) };
    else if (fn === OPS.setGState) { for (const [key, value] of args[0] as Array<[string, unknown]>) { if (key === 'ca') now = { ...now, clear: Number(value) }; else if (key === 'LW') now = { ...now, wide: Number(value) }; } }
    else if (fn === OPS.setTextRenderingMode) now = { ...now, mode: Number(args[0]) };
    else if (fn === OPS.beginText) tm = [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.setTextMatrix) tm = (Array.isArray(args[0]) ? args[0] : args) as number[];
    else if (fn === OPS.showText || fn === OPS.showSpacedText) {
      shown += 1; if (now.mode === 3 || now.mode === 7) hidden += 1;
      const t = Util.transform(now.m, tm) as number[]; if (Math.abs(Math.atan2(t[1], t[0])) > 0.05) inks.push({ colour: now.fill ?? '808080', clear: now.clear });
    } else if (fn === OPS.clip || fn === OPS.eoClip) cutting = true;
    else if (fn === OPS.constructPath) {
      const codes = args[0] as number[]; const c = args[1] as number[];
      let j = 0; let at: [number, number] = [0, 0]; let start = at;
      const grow = (...pts: Array<[number, number]>) => { for (const [x, y] of pts) path.box = path.box ? { x0: Math.min(path.box.x0, x), y0: Math.min(path.box.y0, y), x1: Math.max(path.box.x1, x), y1: Math.max(path.box.y1, y) } : { x0: x, y0: y, x1: x, y1: y }; };
      for (const code of codes) {
        if (code === OPS.rectangle) { const [x, y, w, h] = [c[j], c[j + 1], c[j + 2], c[j + 3]]; j += 4; const a = P(x, y); const b = P(x + w, y + h); path.rects.push({ x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) }); path.shape.rect(a[0], a[1], b[0] - a[0], b[1] - a[1]); grow(a, b); }
        else if (code === OPS.moveTo) { at = P(c[j], c[j + 1]); j += 2; start = at; path.shape.moveTo(...at); grow(at); }
        else if (code === OPS.lineTo) { const to = P(c[j], c[j + 1]); j += 2; path.segs.push([...at, ...to]); at = to; path.shape.lineTo(...at); grow(at); }
        else if (code === OPS.curveTo) { const [p, q] = [P(c[j], c[j + 1]), P(c[j + 2], c[j + 3])]; at = P(c[j + 4], c[j + 5]); j += 6; path.curved = true; path.shape.bezierCurveTo(...p, ...q, ...at); grow(at); }
        else if (code === OPS.curveTo2) { const q = P(c[j], c[j + 1]); const from = at; at = P(c[j + 2], c[j + 3]); j += 4; path.curved = true; path.shape.bezierCurveTo(...from, ...q, ...at); grow(at); }
        else if (code === OPS.curveTo3) { const p = P(c[j], c[j + 1]); at = P(c[j + 2], c[j + 3]); j += 4; path.curved = true; path.shape.bezierCurveTo(...p, ...at, ...at); grow(at); }
        else if (code === OPS.closePath) { path.segs.push([...at, ...start]); at = start; path.shape.closePath(); }
      }
    } else if (fn === OPS.stroke || fn === OPS.closeStroke || fn === OPS.fillStroke || fn === OPS.eoFillStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke || fn === OPS.fill || fn === OPS.eoFill || fn === OPS.endPath) {
      if (fn === OPS.fill || fn === OPS.eoFill) {
        // A thin four-sided shape is a line too, even when it was drawn corner by corner.
        const b = path.box; if (b && !path.curved && !path.rects.length && path.segs.length <= 5 && (b.x1 - b.x0 < 3 || b.y1 - b.y0 < 3)) path.rects.push(b);
        // So is a box drawn that way.
        else if (b && !path.curved && !path.rects.length && path.segs.length <= 5 && path.segs.every((o) => Math.abs(o[0] - o[2]) < 0.5 || Math.abs(o[1] - o[3]) < 0.5)) path.rects.push(b);
        paint(false, true);
      } else if (fn !== OPS.endPath) paint(true, fn !== OPS.stroke && fn !== OPS.closeStroke);
      if (cutting && path.box) cut({ shape: path.shape, box: path.box });
      cutting = false; path = empty();
    } else if (fn === OPS.shadingFill) { const b = now.clips.reduce<Rect>((o, c) => meet(o, c.box), { x0: 0, y0: 0, x1: width, y1: height }); if (b.x1 - b.x0 < width * 0.95 || b.y1 - b.y0 < height * 0.95) { if (b.x1 > b.x0 && b.y1 > b.y0) pictures.push({ id: '', m: now.m, box: b, clips: [] }); } else losses.push({ what: 'The shaded background of the page was left out.', where }); }
    else if (fn === OPS.paintSolidColorImageMask) { path.rects.push(square()); path.box = square(); paint(false, true); path = empty(); }
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) pictures.push({ id: fn === OPS.paintImageXObject && typeof args[0] === 'string' ? args[0] : '', m: now.m, box: square(), clips: now.clips });
    else if (fn === OPS.paintImageXObjectRepeat || fn === OPS.paintImageMaskXObjectRepeat || fn === OPS.paintInlineImageXObjectGroup || fn === OPS.paintImageMaskXObjectGroup) {
      // Many small pieces that make one picture together.
      const before = now; let b: Rect | null = null; const places: number[][] = [];
      if (fn === OPS.paintImageXObjectRepeat) { const [, sx, sy, at] = args as [unknown, number, number, number[]]; for (let k = 0; k < at.length; k += 2) places.push([sx, 0, 0, sy, at[k], at[k + 1]]); }
      else if (fn === OPS.paintImageMaskXObjectRepeat) { const [, sx, kx, ky, sy, at] = args as [unknown, number, number, number, number, number[]]; for (let k = 0; k < at.length; k += 2) places.push([sx, kx, ky, sy, at[k], at[k + 1]]); }
      else for (const o of (fn === OPS.paintInlineImageXObjectGroup ? args[1] : args[0]) as Array<{ transform: number[] }>) places.push(o.transform);
      for (const t of places) { now = { ...before, m: Util.transform(before.m, t) as number[] }; const q = square(); b = b ? { x0: Math.min(b.x0, q.x0), y0: Math.min(b.y0, q.y0), x1: Math.max(b.x1, q.x1), y1: Math.max(b.y1, q.y1) } : q; }
      now = before; if (b) pictures.push({ id: '', m: now.m, box: b, clips: now.clips });
    }
  });

  const crop = async (box: Rect, sharp = 3): Promise<Picture | null> => {
    const s = Math.min(sharp, Math.sqrt(12e6 / Math.max(1, (box.x1 - box.x0) * (box.y1 - box.y0))));
    const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round((box.x1 - box.x0) * s)), height: Math.max(1, Math.round((box.y1 - box.y0) * s)) });
    await page.render({ canvasContext: c.getContext('2d')!, viewport: page.getViewport({ scale: s, offsetX: -box.x0 * s, offsetY: -box.y0 * s }) }).promise;
    return packPicture(c, box);
  };
  const drawn: Picture[] = [];

  /* what was added on top of the page: filled-in boxes, stamps, signatures and marks */
  type Note = { subtype: string; url?: string; rect: number[]; fieldType?: string; fieldValue?: unknown; exportValue?: string; buttonValue?: string; checkBox?: boolean; radioButton?: boolean; hasAppearance?: boolean; hidden?: boolean; noView?: boolean; color?: ArrayLike<number> | null; quadPoints?: ArrayLike<number> | null; multiLine?: boolean; defaultAppearanceData?: { fontSize?: number } };
  const onPage = (r: ArrayLike<number>): Rect => { const a = view.convertToViewportRectangle([r[0], r[1], r[2], r[3]]); return { x0: Math.min(a[0], a[2]), x1: Math.max(a[0], a[2]), y0: Math.min(a[1], a[3]), y1: Math.max(a[1], a[3]) }; };
  const marks: Array<{ box: Rect; kind: string; colour: string }> = []; let signed = false; let forms = 0;
  for (const a of notes as Note[]) {
    if (a.hidden || a.noView || /^(Link|Popup)$/.test(a.subtype)) continue;
    const box = onPage(a.rect); const [w, h] = [box.x1 - box.x0, box.y1 - box.y0]; if (a.fieldType === 'Sig') signed = true;
    const field = Array.isArray(a.fieldValue) ? a.fieldValue.join(', ') : a.fieldValue;
    const say = (text: string, base: number, size: number) => runs.push({ text, x: box.x0 + 2, right: box.x0 + 2 + text.length * size * 0.5, base, size, font: 'Arial', bold: false, italic: false, rtl: false, colour: '000000' });
    if (a.subtype === 'Widget' && (a.fieldType === 'Tx' || a.fieldType === 'Ch')) {
      if (typeof field !== 'string' || !field.trim()) continue;
      const lines = field.split(/\r\n?|\n/); const size = a.defaultAppearanceData?.fontSize || Math.max(6, Math.min(11, h * 0.65)); forms += 1;
      lines.forEach((text, i) => { if (text.trim()) say(text, a.multiLine || lines.length > 1 ? box.y0 + 2 + size * (0.9 + i * 1.2) : (box.y0 + box.y1) / 2 + size * 0.34, size); });
    } else if (a.subtype === 'Widget' && a.fieldType === 'Btn') { if (a.checkBox || a.radioButton) { const on = a.checkBox ? a.exportValue !== undefined && a.fieldValue === a.exportValue : a.fieldValue !== undefined && a.fieldValue === a.buttonValue; say(on ? '☒' : '☐', (box.y0 + box.y1) / 2 + Math.min(12, h) * 0.34, Math.max(7, Math.min(12, h))); forms += 1; } }
    else if (/^(Highlight|Underline|StrikeOut|Squiggly)$/.test(a.subtype)) {
      const q = a.quadPoints ?? []; const colour = a.color ? hex(a.color[0], a.color[1], a.color[2]) : 'FFFF00';
      for (let i = 0; i + 7 < q.length; i += 8) marks.push({ box: onPage([Math.min(q[i], q[i + 2], q[i + 4], q[i + 6]), Math.min(q[i + 1], q[i + 3], q[i + 5], q[i + 7]), Math.max(q[i], q[i + 2], q[i + 4], q[i + 6]), Math.max(q[i + 1], q[i + 3], q[i + 5], q[i + 7])]), kind: a.subtype, colour });
      if (!q.length) marks.push({ box, kind: a.subtype, colour });
    } else if (w > 3 && h > 3) { const pic = await stampOf(page, { x0: Math.max(0, box.x0), y0: Math.max(0, box.y0), x1: Math.min(width, box.x1), y1: Math.min(height, box.y1) }).catch(() => null); if (pic) drawn.push(pic); }
  }
  if (forms) losses.push({ what: `${forms === 1 ? 'One filled-in box of the form is' : `${forms} filled-in boxes of the form are`} ordinary text now, and can’t be filled in any more.`, where, mild: true });

  /* pages that are a picture */
  const sheet = pictures.find((q) => (q.box.x1 - q.box.x0) * (q.box.y1 - q.box.y0) > width * height * 0.6); let read: PageLayout['read']; const unsure: string[] = [];
  const spoken = runs.length + aside.length;
  if (sheet && spoken && shown && hidden / shown > 0.8) read = 'before';
  if (!spoken) {
    const anything = pictures.length || shapes.length || slanted.length || drawn.length;
    if (anything && editable && ocr) {
      const big = await pageAt(page, 2600 / Math.max(width, height)); const k = big.width / width;
      for (const w of await ocr(big)) {
        // A lone sign, or something hardly read at all, is more often part of a drawing. It stays in the picture that is cut out below.
        if (w.sure < 35 || (w.sure < 85 && !/[\p{L}\p{N}]/u.test(w.text))) continue;
        if (w.sure < 70) unsure.push(w.text);
        runs.push({ text: w.text, x: w.x0 / k, right: w.x1 / k, base: w.base / k, size: Math.max(5, Math.round((w.size / k) * 2) / 2), font: 'Arial', bold: false, italic: false, rtl: false, colour: '000000' });
      }
      big.width = 0; if (runs.length) { runs = joinWords(runs); read = 'now'; }
    }
    if (!runs.length) {
      const scan = anything ? await crop({ x0: 0, y0: 0, x1: width, y1: height }, 2.8) : undefined;
      return { width, height, blocks: [], rules: [], scan: scan ?? undefined, losses, fonts, signed };
    }
  }
  // What is not words on such a page, such as a logo or a signature, is cut out of the picture.
  if (read) for (const box of leftover(runs)) { const pic = await crop(box); if (pic) drawn.push({ ...pic, what: 'drawing' }); }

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
  const tables = ruledTables(h, v, (box, ink, wide = 0.5) => { if (!frames.some((f) => near(f.box.x0, box.x0) && near(f.box.x1, box.x1) && near(f.box.y0, box.y0) && near(f.box.y1, box.y1))) frames.push({ box, ink, wide }); });
  const inTable = (b: Rect) => tables.some((t) => b.x0 > t.x - 4 && b.x1 < t.right + 4 && b.y0 > t.top - 4 && b.y1 < t.bottom + 4);
  const blobs: Array<Rect & { n: number }> = [];
  for (const s of shapes) {
    if (inTable(s) || (s.y1 - s.y0 < 3 && s.x1 - s.x0 > 40)) continue;
    let b = { ...s, n: 1 };
    for (let i = blobs.length - 1; i >= 0; i -= 1) { const o = blobs[i]; if (o.x0 < b.x1 + 20 && o.x1 > b.x0 - 20 && o.y0 < b.y1 + 14 && o.y1 > b.y0 - 14) { b = { x0: Math.min(o.x0, b.x0), y0: Math.min(o.y0, b.y0), x1: Math.max(o.x1, b.x1), y1: Math.max(o.y1, b.y1), n: o.n + b.n }; blobs.splice(i, 1); } }
    blobs.push(b);
  }
  let lost = 0;
  for (const b of blobs) {
    const words = runs.filter((r) => inside(r, b)).reduce((n, r) => n + r.text.length, 0);
    // Mostly words with a frame round them is text, not a drawing.
    const [wide, deep] = [b.x1 - b.x0, b.y1 - b.y0]; const plain = b.n < 4 || wide < 30 || deep < 20;
    if (plain ? words > 0 || wide < 8 || deep < 8 : words > (wide * deep) / 350) { if (!plain && words) lost += 1; continue; }
    if (read || frames.some((f) => near(f.box.x0, b.x0) && near(f.box.y1, b.y1) && f.fill === 'FFFFFF' && !f.ink)) continue;
    // Small words right beside a chart are its labels.
    const common = [...runs].sort((p, q) => q.text.length - p.text.length)[0]?.size ?? 10;
    for (const r of runs.filter((o) => o.text.length < 16 && o.size < common * 0.95 && inside(o, { x0: b.x0 - 34, x1: b.x1 + 34, y0: b.y0 - 16, y1: b.y1 + 18 }, 0) && !plain)) { b.x0 = Math.min(b.x0, r.x); b.x1 = Math.max(b.x1, r.right); b.y0 = Math.min(b.y0, r.base - r.size * 0.8); b.y1 = Math.max(b.y1, r.base + r.size * 0.25); }
    const box = { x0: Math.max(0, b.x0 - 2), y0: Math.max(0, b.y0 - 2), x1: Math.min(width, b.x1 + 2), y1: Math.min(height, b.y1 + 2) };
    const pic = await crop(box);
    if (pic) { drawn.push({ ...pic, what: 'drawing' }); drawnWords.push(...runs.filter((r) => inside(r, box)).map((r) => r.text)); runs = runs.filter((r) => !inside(r, box)); }
  }

  /* photos */
  for (const p of pictures) {
    const box = p.clips.reduce((o, c) => meet(o, c.box), meet(p.box, { x0: 0, y0: 0, x1: width, y1: height }));
    const w = box.x1 - box.x0; const tallness = box.y1 - box.y0;
    if (read && p === sheet) continue;
    if (w < 4 || tallness < 4 || drawn.some((d) => d.what === 'drawing' && box.x0 >= d.x - 3 && box.x1 <= d.right + 3 && box.y0 >= d.top - 3 && box.y1 <= d.bottom + 3)) continue;
    const full = w > width * 0.85 && tallness > height * 0.75;
    const pic = (p.id ? await photo(page, p.id, p.m, box, p.clips).catch(() => null) : null) ?? (full && runs.length ? null : await crop(box));
    if (pic) drawn.push({ ...pic, what: full ? 'background' : 'photo', behind: full || undefined });
    else if (full) losses.push({ what: 'The picture behind the text was left out.', where, gone: { pictures: 1 }, fix: 'Choose Preserve Original to keep it.' });
  }
  if (covered && covered !== 'FFFFFF') { const c = Object.assign(document.createElement('canvas'), { width: 8, height: 8 }); const o = c.getContext('2d')!; o.fillStyle = `#${covered}`; o.fillRect(0, 0, 8, 8); const pic = await packPicture(c, { x0: 0, y0: 0, x1: width, y1: height }); if (pic) drawn.push({ ...pic, what: 'background', behind: true }); }

  /* slanted words, such as a watermark */
  for (const [i, w] of slanted.entries()) {
    const long = w.width + w.size * 0.4; const spin = Math.atan2(w.t[1], w.t[0]); const ends = [[0, -w.size], [long, -w.size], [long, w.size * 0.35], [0, w.size * 0.35]].map(([x, y]) => [w.t[4] + x * Math.cos(spin) - y * Math.sin(spin), w.t[5] + x * Math.sin(spin) + y * Math.cos(spin)]);
    const box = meet({ x0: Math.min(...ends.map((e) => e[0])), x1: Math.max(...ends.map((e) => e[0])), y0: Math.min(...ends.map((e) => e[1])), y1: Math.max(...ends.map((e) => e[1])) }, { x0: 0, y0: 0, x1: width, y1: height }); if (box.x1 - box.x0 < 2 || box.y1 - box.y0 < 2) continue;
    const c = Object.assign(document.createElement('canvas'), { width: Math.ceil((box.x1 - box.x0) * 3), height: Math.ceil((box.y1 - box.y0) * 3) }); const o = c.getContext('2d')!; const ink = inks[Math.min(i, inks.length - 1)] ?? { colour: '808080', clear: 0.5 };
    o.scale(3, 3); o.translate(w.t[4] - box.x0, w.t[5] - box.y0); o.rotate(spin); o.font = w.css; o.fillStyle = `#${ink.colour}`; o.globalAlpha = ink.clear; const natural = o.measureText(w.text).width || 1; o.scale(w.width / natural, w.size / 100); o.fillText(w.text, 0, 0);
    const pic = await packPicture(c, box); if (pic) { drawn.push({ ...pic, what: 'words', behind: true }); drawnWords.push(w.text); }
  }
  if (slanted.length) losses.push({ what: `${slanted.length === 1 ? 'One piece of slanted text is' : `${slanted.length} pieces of slanted text are`} a picture now, so ${slanted.length === 1 ? 'it' : 'they'} can’t be edited.`, where, mild: true });

  /* a box round some words, or a coloured bar behind them */
  for (const f of frames.filter((o) => !read && (o.ink || (o.fill && o.fill !== 'FFFFFF'))).sort((p, q) => (q.box.x1 - q.box.x0) * (q.box.y1 - q.box.y0) - (p.box.x1 - p.box.x0) * (p.box.y1 - p.box.y0))) {
    const b = f.box; const [w, tallness] = [b.x1 - b.x0, b.y1 - b.y0]; if (w < 40 || tallness < 11 || tallness > height * 0.6) continue;
    if (tables.some((t) => b.x0 < t.right - 1 && b.x1 > t.x + 1 && b.y0 < t.bottom - 1 && b.y1 > t.top + 1) || drawn.some((d) => !d.behind && b.x0 < d.right - 1 && b.x1 > d.x + 1 && b.y0 < d.bottom - 1 && b.y1 > d.top + 1)) continue;
    const own = runs.filter((r) => inside(r, b)); if (!own.length || own.some((r) => r.right > b.x1 + 3 || r.x < b.x0 - 3)) continue;
    // Something taller than a few lines may hold columns or a table of its own, which matter more than the frame.
    const lines = makeLines(own); const strewn = tallness >= 60 && lines.some((l) => segments(l).length > 2);
    if (strewn || regions(own).length > 1 || lines.some((_, i) => plainTable(lines, i)) || runs.some((r) => !own.includes(r) && r.base > b.y0 + 2 && r.base - r.size * 0.5 < b.y1 - 2 && lines.length > 3)) {
      // A few words here and there in a large frame are the labels of a drawing.
      const pic = tallness >= 60 && own.reduce((n, r) => n + r.text.length, 0) < (w * tallness) / 350 ? await crop({ x0: Math.max(0, b.x0 - 1), y0: Math.max(0, b.y0 - 1), x1: Math.min(width, b.x1 + 1), y1: Math.min(height, b.y1 + 1) }) : null;
      if (pic) { drawn.push({ ...pic, what: 'drawing' }); drawnWords.push(...own.map((r) => r.text)); runs = runs.filter((r) => !own.includes(r)); } else lost += 1;
      continue;
    }
    tables.push({ kind: 'table', ruled: true, panel: true, ink: f.ink, weight: f.ink ? f.wide : undefined, x: b.x0, right: b.x1, top: b.y0, bottom: b.y1, widths: [w], heights: [tallness], cells: [{ row: 0, col: 0, rows: 1, cols: 1, lines: [], box: b }] });
  }
  if (lost) losses.push({ what: `${lost === 1 ? 'A frame or coloured area' : `${lost} frames or coloured areas`} behind the text ${lost === 1 ? 'was' : 'were'} left out.`, where, fix: 'Choose Preserve Original to keep them.', mild: true });

  /* how each piece of text looks */
  const links = (notes as Note[]).filter((n) => n.subtype === 'Link' && n.url && /^(https?|mailto):/i.test(n.url)).map((n) => ({ url: n.url!, box: onPage(n.rect) }));
  const loose = h.filter((s) => !tables.some((t) => s.at > t.top - 3 && s.at < t.bottom + 3 && s.from > t.x - 5 && s.to < t.right + 5));
  const inTables = (r: Run) => tables.some((t) => inside(r, { x0: t.x, x1: t.right, y0: t.top, y1: t.bottom }));
  const inkOf = (r: Run): [number, number, number] => {
    const { front: [red, green, blue], back } = look({ x0: r.x, x1: r.right, y0: r.base - r.size * 0.7, y1: r.base }, r.size * 0.12);
    const most = Math.max(red, green, blue); const least = Math.min(red, green, blue);
    if (read) return [0, 0, 0];
    // White words stay white when what they stand on comes along. Otherwise they bring its colour themselves.
    if (least > 235 && !inTables(r) && !covered && !drawn.some((d) => d.behind && d.what === 'background')) { if (Math.max(...back) > 200) return [0, 0, 0]; r.on = hex(...back); }
    return most < 70 && most - least < 24 ? [0, 0, 0] : [red, green, blue];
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
      const mark = (kind: RegExp) => marks.find((k) => kind.test(k.kind) && inside(one, k.box, 0.5));
      one.underline = crossed(0.02, 0.24) || Boolean(mark(/Underline|Squiggly/)); one.strike = crossed(-0.4, -0.16) || Boolean(mark(/StrikeOut/)); one.marked = mark(/Highlight/)?.colour;
      const last = out[out.length - 1];
      if (last && last.colour === one.colour && last.link === one.link && last.underline === one.underline && last.strike === one.strike && last.on === one.on && last.marked === one.marked) { last.text += ` ${one.text}`; last.right = one.right; } else out.push(one);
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
  for (const t of tables) if (!t.panel && !read) annex(t, runs.filter((r) => !inTables(r)));
  for (const t of tables) {
    const box = { x0: t.x, x1: t.right, y0: t.top, y1: t.bottom };
    const own = runs.filter((r) => inside(r, box));
    runs = runs.filter((r) => !own.includes(r));
    for (const c of t.cells) {
      // Pictures that lie in a cell stay in that cell.
      for (let i = blocks.length - 1; i >= 0; i -= 1) { const d = blocks[i]; if (d.kind !== 'picture' || d.behind || d.x < c.box.x0 - 3 || d.right > c.box.x1 + 3 || d.top < c.box.y0 - 3 || d.bottom > c.box.y1 + 3) continue; (c.pictures ??= []).unshift(d); blocks.splice(i, 1); }
      c.lines = makeLines(own.filter((r) => { const x = (r.x + r.right) / 2; const y = r.base - r.size * 0.3; return x >= c.box.x0 && x < c.box.x1 && y >= c.box.y0 && y < c.box.y1; }));
    }
    if (!t.panel && !read) partColumns(t, frames.filter((f) => f.box.y0 > t.top - 3 && f.box.y1 < t.bottom + 3).flatMap((f) => [f.box.x0, f.box.x1]));
    for (const c of t.cells) {
      const [red, green, blue] = look({ x0: c.box.x0 + 2, x1: c.box.x1 - 2, y0: c.box.y0 + 2, y1: c.box.y1 - 2 }).back;
      if (Math.min(red, green, blue) < 250) c.fill = hex(red, green, blue);
    }
    // The drawing says which colour the lines have. Only when it doesn't, they are looked up on the page.
    if (!t.ink && !t.panel) { const [red, green, blue] = look({ x0: t.x + 3, x1: t.x + Math.min(40, t.widths[0] - 3), y0: t.top - 1, y1: t.top + 1 }).front; t.ink = Math.max(red, green, blue) < 60 ? '000000' : hex(red, green, blue); }
    blocks.push(t);
  }
  let order = 0; const place = new Map<Block, number>();
  for (const part of runs.length ? regions(runs) : [] as Part[]) {
    const lines = makeLines(part.runs); const at = (b: Block) => { if (part.col) b.col = part.col; return b; };
    const left = Math.min(...lines.map((l) => l.x)); const right = Math.max(...lines.map((l) => l.right));
    let text: Line[] = [];
    const flush = () => { if (text.length) { const b: TextBlock = { kind: 'text', lines: text, left, right, top: text[0].top, bottom: text[text.length - 1].bottom }; at(b); place.set(b, order); blocks.push(b); text = []; } };
    const breaks = blocks.filter((b) => b.kind !== 'text' && !(b.kind === 'picture' && (b.behind || lines.some((l) => Math.min(l.bottom, b.bottom) - Math.max(l.top, b.top) > 4)))).map((b) => b.top);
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
        // Rows that lie on a colour keep it.
        for (const c of t.cells) { const [red, green, blue] = look({ x0: c.box.x0 + 1, x1: c.box.x1 - 1, y0: c.box.y0, y1: c.box.y1 }).back; if (Math.min(red, green, blue) < 250 && !covered && !read) { c.fill = hex(red, green, blue); for (const l of c.lines) for (const r of l.runs) r.on = undefined; } }
        flush(); at(t); place.set(found.table, order); blocks.push(found.table); i += found.used; continue; }
      // Text above and below a picture or table must not be joined across it.
      if (text.length && breaks.some((y) => y > text[text.length - 1].top && y < lines[i].top)) flush();
      text.push(lines[i]); i += 1;
    }
    flush(); order += 1;
  }
  // A bar of its own colour right above or below a table is its first or last row.
  for (const bar of blocks.filter((b): b is Table => b.kind === 'table' && Boolean(b.panel) && b.cells[0].lines.length === 1 && !b.cells[0].pictures)) {
    const t = blocks.find((b): b is Table => b.kind === 'table' && !b.panel && joinBar(b, bar)); if (!t) continue; blocks.splice(blocks.indexOf(bar), 1);
    for (const c of t.cells) for (let i = blocks.length - 1; i >= 0; i -= 1) { const d = blocks[i]; if (d.kind === 'picture' && !d.behind && d.x > c.box.x0 - 3 && d.right < c.box.x1 + 3 && d.top > c.box.y0 - 3 && d.bottom < c.box.y1 + 3) { (c.pictures ??= []).unshift(d); blocks.splice(i, 1); } }
  }
  // Columns are read one after the other; pictures and tables go where they start.
  const bands = new Set(blocks.flatMap((b) => (b.col ? [b.col.band] : [])));
  for (const b of blocks) if (b.kind !== 'text' && !b.col) for (const band of bands) { const index = band.columns.findIndex((c) => b.x > c.left - 8 && b.right < c.right + 8); if (index >= 0 && b.top > band.top - 20 && b.bottom < band.bottom + 20) b.col = { band, index }; }
  const ranks = [...place.entries()];
  const inColumn = (b: Block) => { const same = ranks.filter(([o]) => b.col && o.col?.band === b.col.band && o.col.index === b.col.index); const over = same.filter(([o]) => o.top <= b.top); return over.length ? Math.max(...over.map(([, r]) => r)) : same.length ? Math.min(...same.map(([, r]) => r)) : undefined; };
  const rank = (b: Block) => place.get(b) ?? inColumn(b) ?? ranks.filter(([o]) => o.top <= b.top && (o.kind !== 'text' || (b.kind !== 'text' && o.left < b.right && o.right > b.x))).reduce((n, [, r]) => Math.max(n, r), ranks.length ? Math.min(...ranks.map(([, r]) => r)) : 0);
  const ranked = blocks.map((b) => ({ b, r: rank(b) })).sort((a, b) => a.r - b.r || a.b.top - b.b.top);
  const ordered = ranked.map(({ b }) => b);
  if (aside.length) ordered.push({ kind: 'text', lines: aside.map((r, i) => ({ runs: [r], x: 0, right: 1, base: height + i * r.size * 2, size: r.size, top: height + i * r.size * 2, bottom: height + i * r.size * 2 })), left: 0, right: 1, top: height, bottom: height });
  canvas.width = 0;
  return { width, height, blocks: ordered, rules, read, unsure, losses, drawnWords, fonts, signed };
}

const pageAt = async (page: PDFPageProxy, scale: number, box?: Rect, notes = true) => {
  const c = Object.assign(document.createElement('canvas'), box ? { width: Math.max(1, Math.round((box.x1 - box.x0) * scale)), height: Math.max(1, Math.round((box.y1 - box.y0) * scale)) } : { width: Math.round(page.getViewport({ scale }).width), height: Math.round(page.getViewport({ scale }).height) });
  await page.render({ canvasContext: c.getContext('2d', { willReadFrequently: true })!, viewport: page.getViewport({ scale, offsetX: -(box?.x0 ?? 0) * scale, offsetY: -(box?.y0 ?? 0) * scale }), annotationMode: notes ? 1 : 0 }).promise;
  return c;
};
/** A stamp or signature on its own, without the page that lies under it. */
async function stampOf(page: PDFPageProxy, box: Rect): Promise<Picture | null> {
  const [over, under] = [await pageAt(page, 3, box), await pageAt(page, 3, box, false)]; const g = over.getContext('2d')!; const a = g.getImageData(0, 0, over.width, over.height); const b = under.getContext('2d')!.getImageData(0, 0, under.width, under.height); let some = false;
  for (let i = 0; i < a.data.length; i += 4) if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 6) some = true; else a.data[i + 3] = 0;
  under.width = 0; if (!some) return null; g.putImageData(a, 0, 0);
  const pic = await packPicture(over, box); return pic && { ...pic, what: 'stamp' };
}
/** Single words into pieces of a line, the way other PDFs bring them. */
function joinWords(words: Run[]): Run[] {
  const out: Run[] = [];
  for (const w of words) { const last = out[out.length - 1]; if (last && Math.abs(last.base - w.base) < w.size * 0.3 && w.x >= last.right - 1 && w.x - last.right < w.size * 0.9 && Math.abs(last.size - w.size) < w.size * 0.25) { last.text += ` ${w.text}`; last.right = w.right; } else out.push({ ...w }); }
  return out;
}

async function packPicture(c: HTMLCanvasElement, box: Rect): Promise<Picture | null> {
  const save = (type: string, q?: number) => new Promise<Blob | null>((ok) => c.toBlob(ok, type, q));
  const png = await save('image/png');
  // Photos are far smaller as JPEG; drawings stay sharp as PNG.
  const jpg = png && png.size > 200_000 ? await save('image/jpeg', 0.92) : null;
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
async function photo(page: PDFPageProxy, id: string, m: number[], box: Rect, clips: Clip[]): Promise<Picture | null> {
  const store = id.startsWith('g_') ? page.commonObjs : page.objs;
  const img = await new Promise<{ bitmap?: ImageBitmap; data?: Uint8ClampedArray; width: number; height: number; kind?: number } | null>((ok) => { const timer = setTimeout(() => ok(null), 4000); store.get(id, (o: never) => { clearTimeout(timer); ok(o); }); });
  if (!img?.bitmap) return null;
  const s = Math.min(4000 / Math.max(img.width, img.height), 1) * Math.max(img.width / Math.hypot(m[0], m[1]), img.height / Math.hypot(m[2], m[3]));
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round((box.x1 - box.x0) * s)), height: Math.max(1, Math.round((box.y1 - box.y0) * s)) });
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  // Only the part that shows on the page.
  for (const c of clips) { g.setTransform(s, 0, 0, s, -box.x0 * s, -box.y0 * s); g.clip(c.shape); }
  g.setTransform((s * m[0]) / img.width, (s * m[1]) / img.width, (-s * m[2]) / img.height, (-s * m[3]) / img.height, s * (m[4] + m[2] - box.x0), s * (m[5] + m[3] - box.y0));
  g.drawImage(img.bitmap, 0, 0);
  return packPicture(c, box);
}
