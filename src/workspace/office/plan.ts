/** Decides how a sheet fits on paper: which way round, how small, and where to cut one that is far too wide. */
import { MARGIN, PAPER, type PaperName } from '../paperSize';
import { cellName, columnsOf, type Cell, type Drawing, type Loss, type Sheet, type Span } from './book';

/** Something from on top of the cells, and where it goes inside its slot. */
export type Placed = { drawing: Drawing; x: number; y: number; width: number; height: number };
export type Slot = { cell?: Cell; col: number; cols: number; rows: number; things?: Placed[] };
export type Strip = {
  /** Slots of each visible row. */ rows: Slot[][]; widths: number[]; head: number; wide: boolean; scale: number;
  /** In pixels, where the file says them. */ heights: Array<number | undefined>; /** Rows that belong with the next one, because a picture lies over both. */ keep: boolean[];
  /** Rows that are part of a table, for the light lines between cells. */ table: boolean[]; /** Columns that hold cells; the ones after them only make room for pictures. */ used: number;
};

const SMALLEST = 0.5;
let pen: CanvasRenderingContext2D | null = null;
/** Roughly how wide the text is, in pixels. */
export function widthOf(cell: Cell): number {
  pen ??= document.createElement('canvas').getContext('2d')!;
  const font = cell.look?.font ?? 'Calibri'; const serif = /times|serif|garamond|cambria|georgia/i.test(font) && !/sans/i.test(font);
  pen.font = `${cell.look?.bold ? 'bold ' : ''}${((cell.look?.size ?? 11) * 96) / 72}px ${serif ? '"Times New Roman", serif' : /courier|consol|mono/i.test(font) ? '"Courier New", monospace' : 'Arial, sans-serif'}`;
  // Every computer has Arial. Calibri is about a tenth narrower.
  return Math.max(...cell.text.split('\n').map((l) => pen!.measureText(l).width)) * (/calibri|carlito|aptos/i.test(font) ? 0.94 : 1.01) + 12;
}

/** Column widths as they are in the file, but never too narrow for the numbers in them. */
function widthsOf(sheet: Sheet, cols: number[]): number[] {
  const covered = new Set((sheet.spans ?? []).filter((s) => s.cols > 1).map((s) => `${s.row},${s.col}`));
  return cols.map((c) => {
    const given = sheet.widths?.[c];
    let need = 0; const texts: number[] = [];
    sheet.rows.forEach((row, r) => {
      const cell = row[c];
      if (!cell?.text || covered.has(`${r},${c}`)) return;
      const w = widthOf(cell);
      if (cell.number !== undefined) need = Math.max(need, w); else texts.push(w);
    });
    if (given) return Math.max(given, need, 18);
    // Without widths in the file, most of the texts fit on one line and very long ones wrap.
    texts.sort((a, b) => a - b);
    return Math.max(40, need, Math.min(300, texts[Math.floor(texts.length * 0.95)] ?? 0));
  });
}

type Region = Span & { things: Placed[] };
/**
 * Finds the empty cells each picture lies on. They become one cell that holds the picture, so it stays where it was
 * and never covers a value. One that did cover values gets smaller, or a row of its own just above them.
 */
function regionsOf(sheet: Sheet, count: number, depth: number, width: (c: number) => number, list: Drawing[], strict: boolean): { regions: Region[]; above: Map<number, Placed[]>; losses: Loss[] } {
  const regions: Region[] = []; const above = new Map<number, Placed[]>(); const losses: Loss[] = [];
  const hiddenCol = (c: number) => Boolean(sheet.hiddenCols?.has(c)); const hiddenRow = (r: number) => Boolean(sheet.hiddenRows?.has(r));
  const [wide, tall] = [(c: number) => (hiddenCol(c) ? 0 : sheet.widths?.[c] ?? sheet.usual?.width ?? 64), (r: number) => (hiddenRow(r) ? 0 : sheet.heights?.[r] ?? sheet.usual?.height ?? 20)];
  const spans = sheet.spans ?? []; const spanAt = (r: number, c: number) => spans.find((s) => r >= s.row && r < s.row + s.rows && c >= s.col && c < s.col + s.cols);
  const filled = (r: number, c: number) => { const s = spanAt(r, c); return Boolean(sheet.rows[s?.row ?? r]?.[s?.col ?? c]?.text); };
  /** The rows or columns from `first` that `length` reaches over, without a sliver at the end. */
  const reach = (first: number, from: number, length: number, size: (i: number) => number, most: number) => { let i = first; while (i < most - 1 && size(i) - (i === first ? from : 0) <= 0) i += 1; const start = i; let left = length + (i === first ? from : 0) - size(i); while (left > 4 && i < most - 1) { i += 1; left -= size(i); } return [start, i] as const; };
  const sum = (a: number, b: number, size: (i: number) => number) => { let n = 0; for (let i = a; i <= b; i += 1) n += size(i); return n; };

  for (const d of [...list].sort((a, b) => a.row - b.row || a.col - b.col)) {
    const [c0, c1] = reach(d.col, d.dx, d.width, wide, count); const [r0, r1] = reach(d.row, d.dy, d.height, tall, depth);
    const where = `${sheet.name}, cell ${cellName(d.row, d.col)}`; const named = d.kind === 'chart' ? 'chart' : d.kind === 'words' ? 'text box' : 'picture';
    const shared = regions.find((g) => g.row <= r1 && g.row + g.rows > r0 && g.col <= c1 && g.col + g.cols > c0);
    const box = shared ? [Math.min(r0, shared.row), Math.max(r1, shared.row + shared.rows - 1), Math.min(c0, shared.col), Math.max(c1, shared.col + shared.cols - 1)] : [r0, r1, c0, c1];
    // A joined cell without words is taken as a whole.
    for (let again = true; again;) { again = false; for (const s of spans) if (s.row <= box[1] && s.row + s.rows > box[0] && s.col <= box[3] && s.col + s.cols > box[2] && !sheet.rows[s.row]?.[s.col]?.text) { const next = [Math.min(box[0], s.row), Math.max(box[1], s.row + s.rows - 1), Math.min(box[2], s.col), Math.max(box[3], s.col + s.cols - 1)]; if (next.some((v, i) => v !== box[i])) { next.forEach((v, i) => { box[i] = v; }); again = true; } } }
    const [R0, R1, C0, C1] = box; const taken = (r: number, c: number) => filled(r, c) || regions.some((g) => g !== shared && r >= g.row && r < g.row + g.rows && c >= g.col && c < g.col + g.cols);
    const room = (l: number, r: number) => sum(l, r, width);
    let best: { row: number; rows: number; col: number; cols: number; fit: number; x: number; y: number; score: number } | null = null;
    const left = d.col < C0 ? 0 : sum(C0, d.col - 1, wide) + d.dx; const top = d.row < R0 ? 0 : sum(R0, d.row - 1, tall) + d.dy;
    const depthOf = R1 - R0 + 1; const starts = shared ? 1 : Math.min(depthOf, 60);
    for (let a = 0; a < starts; a += 1) {
      const blocked = Array.from({ length: C1 - C0 + 1 }, () => false);
      for (let b = a; b < depthOf; b += 1) {
        for (let c = 0; c < blocked.length; c += 1) blocked[c] ||= taken(R0 + b, C0 + c);
        if (blocked.every(Boolean)) break;
        if (depthOf > 60 && b < depthOf - 1 && !blocked.some(Boolean)) continue;
        for (let c = 0; c < blocked.length; c += 1) {
          if (blocked[c] || (c > 0 && !blocked[c - 1])) continue;
          let e = c; while (e + 1 < blocked.length && !blocked[e + 1]) e += 1;
          // Never half of a joined cell.
          if (spans.some((s) => { const [r2, c2] = [R0 + b, C0 + e]; const hit = s.row <= r2 && s.row + s.rows > R0 + a && s.col <= c2 && s.col + s.cols > C0 + c; return hit && (s.row < R0 + a || s.row + s.rows - 1 > r2 || s.col < C0 + c || s.col + s.cols - 1 > c2); })) continue;
          if (shared && (c > 0 || e < blocked.length - 1 || b < depthOf - 1)) continue;
          const has = room(C0 + c, C0 + e); const fit = Math.min(1, has / d.width); const off = [Math.max(0, left - sum(C0, C0 + c - 1, wide)), Math.max(0, top - sum(R0, R0 + a - 1, tall))];
          const moved = [Math.max(0, sum(C0, C0 + c - 1, wide) - left) / d.width, Math.max(0, sum(R0, R0 + a - 1, tall) - top) / d.height];
          const grow = Math.max(0, d.height * fit - sum(R0 + a, R0 + b, tall)) / d.height;
          const score = fit * 10 - moved[0] * 4 - moved[1] * 4 - grow * 0.5;
          if (fit >= 0.6 && moved[0] <= 0.6 && moved[1] <= 0.6 && (!best || score > best.score + 1e-6)) best = { row: R0 + a, rows: b - a + 1, col: C0 + c, cols: e - c + 1, fit, x: Math.max(0, Math.min(off[0], has - d.width * fit)), y: off[1], score };
        }
      }
    }
    if (!best || (strict && best.fit < 0.9)) {
      if (strict) continue;
      const at = r0; above.set(at, [...(above.get(at) ?? []), { drawing: d, x: sum(0, d.col - 1, width) + d.dx, y: 0, width: d.width, height: d.height }]);
      losses.push({ what: `A ${named} lay over filled cells, so it was placed just above row ${r0 + 1}.`, where, mild: true, fix: 'Choose Preserve Original to keep it exactly where it was.' });
      continue;
    }
    if (best.fit < 0.9) losses.push({ what: `A ${named} was made ${Math.round((1 - best.fit) * 100)}% smaller, so that it doesn’t cover the cells beside it.`, where, mild: true, fix: 'Choose Preserve Original to keep its size.' });
    const placed: Placed = { drawing: d, x: best.x, y: best.y, width: d.width * best.fit, height: d.height * best.fit };
    if (shared) { for (const t of shared.things) { t.x += sum(best.col, shared.col - 1, width); t.y += sum(best.row, shared.row - 1, tall); } Object.assign(shared, { row: best.row, rows: best.rows, col: best.col, cols: best.cols }); shared.things.push(placed); } else regions.push({ row: best.row, rows: best.rows, col: best.col, cols: best.cols, things: [placed] });
  }
  return { regions, above, losses };
}

/** `drawings` also finds a place for what lies on top of the cells, or only for what lies inside a table. Those are in `placed`. */
export function planSheet(sheet: Sheet, paper: PaperName, { drawings }: { drawings?: 'all' | 'inside' } = {}): { strips: Strip[]; losses: Loss[]; placed: Set<Drawing> } {
  const used = Math.max(columnsOf(sheet), 1); let count = used; let depth = sheet.rows.length;
  const written = sheet.rows.map((row) => row.reduce((n, c) => n + (c?.text ? 1 : 0), 0));
  /** Filled rows that belong together, one of which has more than one filled cell. */
  const inTable = new Set<number>(); for (let r = 0; r < written.length; r += 1) { if (!written[r]) continue; let e = r; while (written[e + 1]) e += 1; if (written.slice(r, e + 1).some((n) => n > 1)) for (let i = r; i <= e; i += 1) inTable.add(i); r = e; }
  const list: Drawing[] = [];
  if (drawings) for (const d of sheet.drawings ?? []) {
    if (d.problem) continue;
    let [c, left] = [d.col, d.dx + d.width]; while (c < d.col + 200) { left -= sheet.hiddenCols?.has(c) ? 0 : sheet.widths?.[c] ?? sheet.usual?.width ?? 64; if (left <= 4) break; c += 1; }
    let [r, tall] = [d.row, d.dy + d.height]; while (r < d.row + 2000) { tall -= sheet.hiddenRows?.has(r) ? 0 : sheet.heights?.[r] ?? sheet.usual?.height ?? 20; if (tall <= 4) break; r += 1; }
    if (drawings === 'inside') { if (c < used && inTable.has(d.row) && inTable.has(r)) list.push(d); continue; }
    list.push(d); count = Math.max(count, c + 1); depth = Math.max(depth, r + 1);
  }
  const cols = Array.from({ length: count }, (_, i) => i).filter((i) => !sheet.hiddenCols?.has(i));
  const lines = Array.from({ length: depth }, (_, i) => i).filter((i) => !sheet.hiddenRows?.has(i));
  const all = widthsOf(sheet, cols.filter((c) => c < used)); for (const c of cols) if (c >= used) all.push(sheet.widths?.[c] ?? sheet.usual?.width ?? 64);
  const planned = new Map(cols.map((c, i) => [c, all[i]]));
  const { regions, above, losses } = drawings ? regionsOf(sheet, count, depth, (c) => planned.get(c) ?? 0, list, drawings === 'inside') : { regions: [], above: new Map<number, Placed[]>(), losses: [] };
  const [across, along] = PAPER[paper].map((v) => v - 2 * MARGIN - 1);
  const total = all.reduce((a, b) => a + b, 0);

  // A sheet that would be too small to read is cut into strips. The first column comes back on each, so rows can be told apart.
  let groups: number[][] = [cols.map((_, i) => i)];
  if (total * SMALLEST > along) {
    const room = along / 0.62; const again = cols.length > 3 && all[0] < 220;
    groups = [[]]; let filled = 0;
    all.forEach((w, i) => {
      const now = groups[groups.length - 1];
      // A picture goes over to the next part as a whole.
      const whole = Math.max(w, ...regions.filter((g) => g.col === cols[i]).map((g) => cols.reduce((n, c, k) => n + (c >= g.col && c < g.col + g.cols ? all[k] : 0), 0)).filter((n) => n < room * 0.8));
      if (now.length > (again && groups.length > 1 ? 1 : 0) && filled + whole > room) { groups.push(again ? [0] : []); filled = again ? all[0] : 0; }
      groups[groups.length - 1].push(i); filled += w;
    });
  }
  const spans: Array<Span & { things?: Placed[] }> = [...(sheet.spans ?? []).filter((s) => !regions.some((g) => s.row >= g.row && s.row < g.row + g.rows && s.col >= g.col && s.col < g.col + g.cols)), ...regions];
  const starts = new Map(spans.map((s) => [`${s.row},${s.col}`, s]));
  const taken = new Map<string, Span>(); // cells that belong to a joined one
  for (const s of spans) for (let r = s.row; r < Math.min(s.row + s.rows, depth); r += 1) for (let c = s.col; c < Math.min(s.col + s.cols, count); c += 1) if (r !== s.row || c !== s.col) taken.set(`${r},${c}`, s);

  const strips = groups.map((group, part) => {
    const own = group.map((g) => cols[g]); const widths = group.map((g) => all[g]); const last = own[own.length - 1];
    const sum = widths.reduce((a, b) => a + b, 0);
    const wide = (drawings && sheet.print?.wide) || sum > across / 0.8;
    const scale = Math.min(1, (wide ? along : across) / sum);
    const out: Omit<Strip, 'widths' | 'wide' | 'scale' | 'used' | 'head'> = { rows: [], heights: [], keep: [], table: [] }; let head = 0;
    for (const r of lines) {
      const over = above.get(r)?.filter((t) => own.includes(t.drawing.col) && (own.indexOf(t.drawing.col) > 0 || part === 0));
      if (over?.length) { out.rows.push([{ col: 0, cols: own.length, rows: 1, things: over.map((t) => ({ ...t, x: widths.slice(0, own.indexOf(t.drawing.col)).reduce((a, b) => a + b, 0) + t.drawing.dx })) }]); out.heights.push(undefined); out.keep.push(true); out.table.push(false); if (r < (sheet.head ?? 0)) head += 1; }
      const row = sheet.rows[r] ?? []; const slots: Slot[] = [];
      for (let i = 0; i < own.length; i += 1) {
        const c = own[i];
        const from = taken.get(`${r},${c}`);
        if (from) {
          // The part of a joined cell that starts in an earlier strip or a hidden column still takes up its place.
          const seen = own.includes(from.col) && !sheet.hiddenRows?.has(from.row);
          if (!seen) slots.push({ col: i, cols: 1, rows: 1, cell: row[from.col] && r === from.row ? { ...row[from.col]!, text: '', runs: undefined } : undefined });
          continue;
        }
        const span = starts.get(`${r},${c}`); const cell = row[c];
        if (span) {
          let n = 1; while (i + n < own.length && own[i + n] < c + span.cols && own[i + n] > c) n += 1;
          // In the next parts the first column comes back, but not the pictures in it.
          const things = span.things && (i > 0 || part === 0) ? span.things : undefined; const has = widths.slice(i, i + n).reduce((a, b) => a + b, 0);
          const fills = new Set<string | undefined>(); if (span.things) for (let a = span.row; a < span.row + span.rows; a += 1) for (let b = span.col; b < span.col + span.cols; b += 1) fills.add(sheet.rows[a]?.[b]?.look?.fill);
          slots.push({ cell: span.things ? (span.rows * span.cols === 1 ? cell : fills.size === 1 && [...fills][0] ? { text: '', look: { fill: [...fills][0] } } : undefined) : cell, col: i, cols: n, rows: lines.filter((l) => l >= r && l < r + span.rows).length || 1, things: things?.map((t) => { const fit = Math.min(1, has / t.width); return { ...t, width: t.width * fit, height: t.height * fit, x: Math.min(t.x, Math.max(0, has - t.width * fit)) }; }) });
          i += n - 1; continue;
        }
        // Long words run on over empty cells beside them, as they do in Excel.
        let n = 1;
        if (cell?.text && cell.number === undefined && !cell.look?.wrap && !cell.text.includes('\n') && (cell.look?.align ?? 'left') === 'left') {
          const need = widthOf(cell); let room = widths[i];
          while (room < need && i + n < own.length) { const next = row[own[i + n]]; if (next?.text || next?.look?.edges || next?.look?.fill || taken.has(`${r},${own[i + n]}`) || starts.has(`${r},${own[i + n]}`)) break; room += widths[i + n]; n += 1; }
        }
        slots.push({ cell, col: i, cols: n, rows: 1 }); i += n - 1;
      }
      out.rows.push(slots); out.heights.push(sheet.heights?.[r] ?? sheet.usual?.height); out.table.push(inTable.has(r));
      out.keep.push(regions.some((g) => r >= g.row && r < g.row + g.rows - 1 && g.col <= last && g.things.some((t) => t.height > 24)));
      if (r < (sheet.head ?? 0)) head += 1;
    }
    return { ...out, widths, head, wide, scale, used: own.filter((c) => c < used).length };
  });
  return { strips, losses, placed: new Set([...regions.flatMap((g) => g.things), ...[...above.values()].flat()].map((t) => t.drawing)) };
}

export const sideOf = (cell?: Cell) => cell?.look?.align ?? (cell?.number !== undefined ? 'right' : cell?.bool !== undefined ? 'center' : 'left');
