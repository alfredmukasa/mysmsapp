/**
 * The pages a workbook has when it is printed: every cell, picture and chart in its own place, with the print areas,
 * page breaks, sizes and margins the file asks for. Exact copies and the comparison use it.
 */
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument } from 'pdf-lib';
import { FontShelf } from '../pdf/fonts';
import { PT, Painter, openStage, read, type Look as Ink } from '../pdf/paper';
import { settle } from '../pdf/print';
import { PAPER, type PaperName } from '../paperSize';
import { bandOf } from './band';
import { cellName, cellsIn, columnsOf, type Book, type Cell, type Drawing, type Loss, type Sheet, type Span } from './book';
import { cssOf, drawnIn, shownAs, writeCell } from './bookToPdf';
import { sideOf, widthOf } from './plan';

const MOST_CELLS = 40_000; const MOST_PAGES = 200;
const USUAL = { top: 72, right: 67, bottom: 72, left: 67 };
const sum = (list: number[], from = 0, to = list.length) => { let n = 0; for (let i = from; i < to; i += 1) n += list[i]; return n; };

type Grid = { widths: number[]; heights: number[]; /** Where each column and row starts. */ x: number[]; y: number[] };
function gridOf(sheet: Sheet): Grid & { cols: number; rows: number } {
  const wide = (c: number) => (sheet.hiddenCols?.has(c) ? 0 : sheet.widths?.[c] ?? sheet.usual?.width ?? widest(sheet, c));
  const tall = (r: number) => (sheet.hiddenRows?.has(r) ? 0 : sheet.heights?.[r] ?? sheet.usual?.height ?? 20);
  let [cols, rows] = [Math.max(1, columnsOf(sheet)), Math.max(1, sheet.rows.length)];
  for (const d of sheet.drawings ?? []) {
    if (d.problem) continue;
    let [c, left] = [d.col, d.dx + d.width]; while (c < d.col + 200 && (left -= wide(c)) > 0.5) c += 1;
    let [r, over] = [d.row, d.dy + d.height]; while (r < d.row + 3000 && (over -= tall(r)) > 0.5) r += 1;
    cols = Math.max(cols, c + 1); rows = Math.max(rows, r + 1);
  }
  const widths = Array.from({ length: cols }, (_, c) => wide(c)); const heights = Array.from({ length: rows }, (_, r) => tall(r));

  return { cols, rows, widths, heights, x: running(widths), y: running(heights) };
}
const running = (list: number[]) => { const out = [0]; for (const v of list) out.push(out[out.length - 1] + v); return out; };
/** For files that don't say how wide their columns are, such as CSV. */
const widest = (sheet: Sheet, c: number) => Math.min(300, Math.max(40, ...sheet.rows.slice(0, 400).map((r) => (r[c]?.text ? widthOf(r[c]!) : 0))));

/** Cuts a length into pages, at the breaks the file asks for and otherwise where a page is full. A picture goes over whole when it can. */
function cuts(sizes: number[], from: number, to: number, room: number, wanted: number[], blocks: Array<[number, number]>): Array<[number, number]> {
  const out: Array<[number, number]> = []; let start = from; let used = 0;
  for (let i = from; i < to; i += 1) {
    if (i > start && (wanted.includes(i) || used + sizes[i] > room + 0.5)) {
      let at = i;
      if (!wanted.includes(i)) { const block = blocks.filter(([a, b]) => a > start && a < i && b > i && sum(sizes, a, b) <= room).sort((p, q) => p[0] - q[0])[0]; if (block) [at] = block; }
      out.push([start, at]); start = at; used = sum(sizes, at, i);
    }
    used += sizes[i];
  }
  if (start < to) out.push([start, to]);
  return out;
}

export async function sheetPages(book: Book, { paper, title }: { paper: PaperName; title: string }, onProgress?: (pct: number) => void): Promise<{ bytes: Uint8Array; pages: number; names: string[]; losses: Loss[]; /** Words that a narrow column cuts off, as they do in the sheet itself: what it says, and what can be seen of it. */ short: Map<string, Map<string, string>> }> {
  if (book.sheets.reduce((n, s) => n + cellsIn(s), 0) > MOST_CELLS) throw new Error('This has more than 40,000 filled cells, which is too much for an exact copy. Choose Smart Conversion, or save it as PDF.');
  const losses: Loss[] = []; const names: string[] = []; const short = new Map<string, Map<string, string>>();
  const { shadow, stage, close } = openStage('position:relative;font-family:Calibri;font-size:11pt;color:#000;width:20000px'); shadow.append(stage);
  const shelf = new FontShelf();
  try {
    const plans: Array<{ el: HTMLElement; width: number; height: number; scale: number }> = [];
    const todo: Array<{ sheet: Sheet; grid: Grid; cols: [number, number]; rows: [number, number]; repeat: number; size: [number, number]; margin: typeof USUAL; scale: number; urls: Map<Drawing, string | null> }> = [];
    for (const sheet of book.sheets) {
      const grid = gridOf(sheet); const set = sheet.print; const urls = new Map<Drawing, string | null>();
      for (const d of sheet.drawings ?? []) if (!d.problem) urls.set(d, await shownAs(d));
      const whole: Span = { row: 0, col: 0, rows: grid.rows, cols: grid.cols }; const areas = set?.areas.length ? set.areas.map((a) => ({ row: a.row, col: a.col, rows: Math.min(a.rows, Math.max(1, grid.rows - a.row)), cols: Math.min(a.cols, Math.max(1, grid.cols - a.col)) })) : [whole];
      const inside = (r: number, c: number) => areas.some((a) => r >= a.row && r < a.row + a.rows && c >= a.col && c < a.col + a.cols);
      if (set?.areas.length) {
        const cells = sheet.rows.reduce((n, row, r) => n + row.reduce((m, c, i) => m + (c?.text && !sheet.hiddenRows?.has(r) && !sheet.hiddenCols?.has(i) && !inside(r, i) ? 1 : 0), 0), 0); const things = (sheet.drawings ?? []).filter((d) => !d.problem && !inside(d.row, d.col));
        if (cells || things.length) losses.push({ what: `The print area of “${sheet.name}” leaves out ${[cells && `${cells} filled ${cells === 1 ? 'cell' : 'cells'}`, things.length && `${things.length} ${things.length === 1 ? 'picture or chart' : 'pictures or charts'}`].filter(Boolean).join(' and ')}.`, where: things.length ? `${sheet.name}, cell ${cellName(things[0].row, things[0].col)}` : sheet.name, fix: 'In Excel, clear the print area, or choose Smart Conversion to keep everything.' });
      }
      for (const area of areas) {
        const total = sum(grid.widths, area.col, area.col + area.cols); const margin = set?.margins ?? USUAL;
        const base = set?.paper ?? PAPER[paper]; const sideways = set?.wide ?? total > (base[0] - margin.left - margin.right) * 1.25; const size: [number, number] = sideways ? [base[1], base[0]] : [base[0], base[1]];
        const [w, h] = [size[0] - margin.left - margin.right, size[1] - margin.top - margin.bottom]; const deep = sum(grid.heights, area.row, area.row + area.rows);
        let scale = Math.min(4, Math.max(0.1, (set?.scale ?? 100) / 100)); const plain = !set || !(set.fit || set.scale || set.paper || set.wide !== undefined || set.areas.length || set.rows.length || set.cols.length);
        if (set?.fit) scale = Math.max(0.1, Math.min(1, set.fit.across ? (w * set.fit.across) / total : 1, set.fit.down ? (h * set.fit.down) / deep : 1));
        // Without any wish about printing in the file, all columns go on one page as long as people can still read them.
        else if (plain && total > w && w / total >= 0.5) { scale = w / total; if (scale < 0.97) losses.push({ what: `Made smaller (${Math.round(scale * 100)}%) so that all columns fit on one page.`, where: sheet.name, fix: 'To decide this yourself, set the scale in Excel.', mild: true }); }
        const over = (sheet.drawings ?? []).filter((d) => !d.problem).map((d) => { const reach = (starts: number[], from: number, px: number) => { let i = from; while (i < starts.length - 1 && starts[i + 1] < px - 1) i += 1; return i + 1; }; return { cols: [d.col, reach(grid.x, d.col, grid.x[d.col] + d.dx + d.width)] as [number, number], rows: [d.row, reach(grid.y, d.row, grid.y[d.row] + d.dy + d.height)] as [number, number] }; });
        const repeat = set?.repeat && area.row < set.repeat ? set.repeat : 0; const again = repeat ? sum(grid.heights, area.row, repeat) : 0;
        const acrossPages = cuts(grid.widths, area.col, area.col + area.cols, w / scale, set?.cols ?? [], over.map((o) => o.cols)); const downPages = cuts(grid.heights, area.row, area.row + area.rows, h / scale - again, set?.rows ?? [], over.map((o) => o.rows));
        if (todo.length + acrossPages.length * downPages.length > MOST_PAGES) throw new Error(`An exact copy of this workbook would have more than ${MOST_PAGES} pages. Choose Smart Conversion, or keep only the part you need.`);
        for (const cols of acrossPages) for (const rows of downPages) {
          // Pages with nothing on them are not printed.
          const filled = sheet.rows.slice(rows[0], rows[1]).some((r) => r.slice(cols[0], cols[1]).some((c) => c && (c.text || c.look?.fill || c.look?.edges))) || over.some((o) => o.cols[0] < cols[1] && o.cols[1] > cols[0] && o.rows[0] < rows[1] && o.rows[1] > rows[0]);
          if (filled) { todo.push({ sheet, grid, cols, rows, repeat: rows[0] >= repeat ? repeat : 0, size, margin, scale, urls }); names.push(sheet.name); }
        }
      }
    }
    for (const t of todo) { const el = pageOf(t, title, todo.indexOf(t) + 1, todo.length, (full, seen) => { const own = short.get(t.sheet.name) ?? new Map<string, string>(); short.set(t.sheet.name, own.set(full, seen)); }); stage.append(el); plans.push({ el, width: t.size[0], height: t.size[1], scale: t.scale }); }
    for (const [name, own] of short) losses.push({ what: `${own.size === 1 ? 'One piece of text is' : `${own.size} pieces of text are`} cut off by a narrow column, as in the sheet.`, where: name, fix: 'Make the column wider, or choose Smart Conversion.', mild: true });
    onProgress?.(15);
    const { strange } = await settle(stage, shelf);
    if (strange) losses.push({ what: 'Some letters are drawn with another font.', mild: true });
    onProgress?.(30);
    const doc = await PDFDocument.create(); doc.registerFontkit(fontkit); doc.setTitle(title); const painter = new Painter(doc, shelf); const cache = new Map<Element, Ink>();
    for (const [i, p] of plans.entries()) {
      const page = doc.addPage([(p.width / p.scale) * PT, (p.height / p.scale) * PT]); const box = p.el.getBoundingClientRect();
      // What lies on top of the cells is drawn after them, so it covers what it covers in the workbook.
      for (const layer of p.el.children) await painter.paint(page, read(layer, new DOMRect(box.left, box.top, 0, 0), cache), { shift: 0, from: 0, to: p.height / p.scale, number: i + 1, count: plans.length });
      if (p.scale !== 1) page.scale(p.scale, p.scale);
      p.el.remove(); onProgress?.(30 + Math.round(((i + 1) / plans.length) * 60));
      if (i % 5 === 4) await new Promise((r) => { setTimeout(r); });
    }
    return { bytes: await doc.save(), pages: plans.length, names, losses, short };
  } finally { close(); shelf.clear(); }
}

function pageOf({ sheet, grid, cols, rows, repeat, size, margin, scale, urls }: { sheet: Sheet; grid: Grid; cols: [number, number]; rows: [number, number]; repeat: number; size: [number, number]; margin: typeof USUAL; scale: number; urls: Map<Drawing, string | null> }, title: string, number: number, count: number, cutOff: (full: string, seen: string) => void): HTMLElement {
  const [W, H] = [size[0] / scale, size[1] / scale]; const el = document.createElement('div'); el.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${H}px`;
  const shown = sum(grid.widths, cols[0], cols[1]); const again = repeat ? sum(grid.heights, 0, repeat) : 0;
  const left = sheet.print?.centred ? (W - shown) / 2 : margin.left / scale; const top = margin.top / scale;
  const [under, over] = [0, 1].map(() => { const d = el.appendChild(document.createElement('div')); d.style.cssText = 'position:absolute;inset:0'; return d; });
  const add = (css: string, to: HTMLElement = under) => { const d = to.appendChild(document.createElement('div')); d.style.cssText = `position:absolute;box-sizing:border-box;${css}`; return d; };
  const spans = sheet.spans ?? []; const inSpan = new Map<string, Span>(); for (const s of spans) for (let r = Math.max(s.row, rows[0] - 1); r < Math.min(s.row + s.rows, rows[1]); r += 1) for (let c = s.col; c < Math.min(s.col + s.cols, grid.widths.length); c += 1) inSpan.set(`${r},${c}`, s);
  for (const s of spans) if (s.row < repeat) for (let r = s.row; r < repeat; r += 1) for (let c = s.col; c < Math.min(s.col + s.cols, grid.widths.length); c += 1) inSpan.set(`${r},${c}`, s);
  const cellBox = (r: number, c: number, y0: number, limit: [number, number]) => {
    const span = inSpan.get(`${r},${c}`); if (span && (Math.max(span.row, limit[0]) !== r || Math.max(span.col, cols[0]) !== c)) return;
    const own = span ?? { row: r, col: c, rows: 1, cols: 1 }; const cell: Cell | undefined = sheet.rows[own.row]?.[own.col]; const look = cell?.look ?? {};
    const x = grid.x[c] - grid.x[cols[0]] + left; const width = sum(grid.widths, c, Math.min(own.col + own.cols, cols[1])); const height = sum(grid.heights, r, Math.min(own.row + own.rows, limit[1])); if (!width || !height) return;
    const y = grid.y[r] - grid.y[limit[0]] + y0; const css = [`left:${x}px`, `top:${y}px`, `width:${width}px`, `height:${height}px`];
    if (look.fill) css.push(`background-color:#${look.fill}`); if (sheet.print?.grid) css.push('border:1px solid #bfbfbf'); for (const [side, line] of Object.entries(look.edges ?? {})) css.push(`border-${side}:${line}`);
    if (look.fill || look.edges || sheet.print?.grid) {
      const box = add(css.join(';')); const beside = (row: number, col: number) => row < limit[1] && col < cols[1] && sheet.rows[row]?.[col]?.look?.fill === look.fill;
      // Neighbours of the same colour overlap a hair, so no light line shows between them.
      if (look.fill && !look.edges && !sheet.print?.grid) { if (beside(own.row, own.col + own.cols)) box.style.width = `${width + 0.7}px`; if (beside(own.row + own.rows, own.col)) box.style.height = `${height + 0.7}px`; }
    }
    if (!cell?.text) return;
    const side = sideOf(cell); const wrap = Boolean(look.wrap) || cell.text.includes('\n'); let [a, b] = [x, x + width]; let words = cell;
    if (!wrap && cell.number === undefined) {
      // Long words run on over empty cells, and stop where the next filled one starts.
      const need = widthOf(cell) - 8; const free = (i: number) => i >= 0 && i < grid.widths.length && !sheet.rows[r]?.[i]?.text && !inSpan.has(`${r},${i}`);
      if (side !== 'right') { let i = own.col + own.cols; while (b - a < need && i < cols[1] && free(i)) { b += grid.widths[i]; i += 1; } if (i >= grid.widths.length) b = Math.max(b, Math.min(W, a + need)); }
      if (side !== 'left') { let i = own.col - 1; while (b - a < need && i >= cols[0] && free(i)) { a -= grid.widths[i]; i -= 1; } }
      if (b - a < need - 1 && !cell.runs) { let n = Math.max(1, Math.floor((cell.text.length * (b - a)) / need)); while (n > 1 && widthOf({ ...cell, text: cell.text.slice(0, n) }) - 8 > b - a) n -= 1; words = { ...cell, text: cell.text.slice(0, n) }; cutOff(cell.text, words.text); }
    }
    const box = add([`left:${a}px`, `top:${y}px`, `width:${b - a}px`, `height:${height}px`, 'display:flex', 'flex-direction:column', `justify-content:${{ top: 'flex-start', middle: 'center', bottom: 'flex-end' }[look.high ?? 'bottom']}`, 'padding:0 3px', 'line-height:1.22', `text-align:${side}`, `white-space:${wrap ? 'pre-wrap' : 'pre'}`, cssOf(look)].join(';'));
    writeCell(box.appendChild(document.createElement('div')), words);
  };
  const band = (from: number, to: number, y0: number) => { for (let r = from; r < to; r += 1) if (grid.heights[r]) for (let c = cols[0]; c < cols[1]; c += 1) if (grid.widths[c] && (sheet.rows[r]?.[c] || inSpan.has(`${r},${c}`) || sheet.print?.grid)) cellBox(r, c, y0, [from, to]); };
  if (repeat) band(0, repeat, top);
  band(rows[0], rows[1], top + again);
  for (const d of sheet.drawings ?? []) {
    if (d.problem) continue;
    const x = grid.x[d.col] + d.dx - grid.x[cols[0]]; const y = grid.y[d.row] + d.dy - grid.y[rows[0]]; const high = sum(grid.heights, rows[0], rows[1]);
    if (x >= shown || y >= high || x + d.width <= 0 || y + d.height <= 0) continue;
    const box = add(`left:${left + x}px;top:${top + again + y}px;width:${d.width}px;height:${d.height}px`, over); box.append(drawnIn(d, urls.get(d) ?? null, d.width, d.height));
    // The part that belongs to another page is cut away.
    const cut = { l: Math.max(0, -x), t: Math.max(0, -y), r: Math.max(0, x + d.width - shown - 1), b: Math.max(0, y + d.height - high - 1) }; const img = box.querySelector('img');
    if (img && (cut.l || cut.t || cut.r || cut.b) && !d.picture?.crop) img.style.clipPath = `inset(${(cut.t / d.height) * 100}% ${(cut.r / d.width) * 100}% ${(cut.b / d.height) * 100}% ${(cut.l / d.width) * 100}%)`;
  }
  for (const [code, y] of [[sheet.print?.header, margin.top * 0.45], [sheet.print?.footer, size[1] - margin.bottom * 0.62]] as const) {
    const parts = bandOf(code, { file: title, sheet: sheet.name }); if (!parts) continue;
    for (const side of ['left', 'center', 'right'] as const) { const words = parts[side].map((p) => ('page' in p ? String(p.page === 'number' ? number : count) : p.text)).join(''); if (words.trim()) add(`left:${margin.left / scale}px;right:${margin.right / scale}px;top:${y / scale}px;text-align:${side};font-size:${10 / scale}pt;white-space:pre`).textContent = words; }
  }
  return el;
}
