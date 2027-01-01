/** Excel or CSV to PDF: the same colours, lines and joined cells, with the headings on every page. */
import { FontShelf } from '../pdf/fonts';
import { openStage } from '../pdf/paper';
import { print, settle, type Part } from '../pdf/print';
import { MARGIN, PAPER, type PaperName } from '../paperSize';
import { cellsIn, type Book, type Cell, type Drawing, type Look, type Loss } from './book';
import { paintChart } from './chart';
import { blobOf } from './picture';
import { planSheet, sideOf, type Strip } from './plan';

const MOST = 120_000;
/** Names of fonts come from the file, so only plain ones are used. */
export const fontOf = (name?: string) => (name && /^[\w -]+$/.test(name) ? `"${name}"` : 'Calibri');

/** Pictures as they are and charts as drawings, as addresses an `<img>` can show. The stage gives them back when it closes. */
export async function shownAs(d: Drawing): Promise<string | null> {
  if (d.picture) return URL.createObjectURL(blobOf(d.picture));
  if (!d.chart) return null;
  const canvas = paintChart(d.chart, d.width, d.height);
  return new Promise((ok, no) => { canvas.toBlob((b) => (b ? ok(URL.createObjectURL(b)) : no(new Error('This browser could not draw a chart.'))), 'image/png'); });
}
/** A drawing in a box of this size. What is cropped away in the file is not shown here either. */
export function drawnIn(d: Drawing, url: string | null, width: number, height: number): HTMLElement {
  const box = document.createElement('div'); box.style.cssText = `position:relative;width:${width}px;height:${height}px;white-space:normal`;
  if (d.words) { box.style.backgroundColor = d.words.look.fill ? `#${d.words.look.fill}` : 'transparent'; box.style.padding = '0'; for (const line of d.words.lines) { const p = box.appendChild(document.createElement('p')); p.style.cssText = `margin:0;padding:1px 6px;${cssOf(d.words.look)};text-align:${d.words.look.align ?? 'left'}`; p.textContent = line; } return box; }
  if (!url) return box;
  const { left = 0, top = 0, right = 0, bottom = 0 } = d.picture?.crop ?? {}; const [w, h] = [width / (1 - left - right), height / (1 - top - bottom)];
  const img = box.appendChild(document.createElement('img')); img.src = url; img.alt = d.alt;
  img.style.cssText = `position:absolute;display:block;left:${-left * w}px;top:${-top * h}px;width:${w}px;height:${h}px;max-width:none${left || top || right || bottom ? `;clip-path:inset(${top * 100}% ${right * 100}% ${bottom * 100}% ${left * 100}%)` : ''}`;
  return box;
}

export function cssOf(look: Look): string {
  const css = [`font-family:${fontOf(look.font)}`, `font-size:${look.size ?? 11}pt`];
  if (look.bold) css.push('font-weight:700'); if (look.italic) css.push('font-style:italic'); if (look.colour) css.push(`color:#${look.colour}`);
  return css.join(';');
}
/** The words of a cell, with their links, lines and mixed styles. */
export function writeCell(into: HTMLElement, cell: Cell) {
  const look = cell.look ?? {};
  for (const piece of cell.runs ?? [{ text: cell.text, look: null }]) {
    const own = { ...look, ...piece.look }; const line = [own.underline && 'underline', own.strike && 'line-through'].filter(Boolean).join(' '); let to: HTMLElement = into;
    if (cell.link) { const a = to.appendChild(document.createElement('a')); a.href = cell.link; a.style.cssText = `color:${own.colour ? `#${own.colour}` : '#0563c1'};text-decoration:underline`; to = a; }
    else if (line || piece.look) { to = to.appendChild(document.createElement('span')); if (piece.look) to.style.cssText = cssOf(own); if (line) to.style.textDecoration = line; }
    if (piece.look && cell.link) { to.style.cssText += `;${cssOf(own)}`; }
    to.append(piece.text);
  }
}

function tableOf(strip: Strip, grid: boolean, urls: Map<Drawing, string | null>): HTMLTableElement {
  const table = document.createElement('table');
  table.style.cssText = `border-collapse:collapse;table-layout:fixed;width:${strip.widths.reduce((a, b) => a + b, 0)}px;border-spacing:0`;
  const group = table.appendChild(document.createElement('colgroup'));
  for (const w of strip.widths) group.appendChild(document.createElement('col')).style.width = `${w}px`;
  // A picture that reaches from the heading into the rows below would tear the table apart, so then nothing is repeated.
  const heads = strip.rows.slice(0, strip.head).some((row, r) => row.some((s) => r + s.rows > strip.head)) ? 0 : strip.head;
  const head = table.appendChild(document.createElement('thead')); const body = table.appendChild(document.createElement('tbody'));
  strip.rows.forEach((row, r) => {
    const tr = (r < heads ? head : body).appendChild(document.createElement('tr'));
    for (const { cell, cols, rows, col, things } of row) {
      const td = tr.appendChild(document.createElement('td'));
      if (cols > 1) td.colSpan = cols;
      if (rows > 1) td.rowSpan = rows;
      const look = cell?.look ?? {};
      const tall = strip.heights[r]; const css = [`height:${tall && rows === 1 ? Math.max(1, tall - 2) : Math.round((look.size ?? 11) * 1.5)}px`, things ? 'padding:0' : 'padding:1px 4px', cell?.number === undefined ? 'white-space:pre-wrap' : 'white-space:pre', 'overflow-wrap:anywhere', 'line-height:1.22', `vertical-align:${things ? 'top' : look.high ?? 'bottom'}`, `text-align:${sideOf(cell)}`, cssOf(look)];
      if (look.fill && look.fill !== 'FFFFFF') css.push(`background-color:#${look.fill}`);
      if (grid && !things && col < strip.used && strip.table[r]) css.push('border:1px solid #d5d5d5');
      for (const [side, line] of Object.entries(look.edges ?? {})) css.push(`border-${side}:${line}`);
      td.style.cssText = css.join(';');
      if (things) { let end = 0; for (const t of [...things].sort((a, b) => a.y - b.y)) { const box = td.appendChild(drawnIn(t.drawing, urls.get(t.drawing) ?? null, t.width, t.height)); box.style.margin = `${Math.max(0, t.y - end)}px 0 0 ${t.x}px`; end = Math.max(end, t.y + t.height); } }
      else if (cell?.text) writeCell(td, cell);
    }
  });
  if (!head.children.length) head.remove();
  return table;
}

export type Lines = 'light' | 'file';
export async function bookToPdf(book: Book, { paper, lines, title }: { paper: PaperName; lines: Lines; title: string }, onProgress?: (pct: number) => void): Promise<{ bytes: Uint8Array; pages: number; notes: string[]; losses: Loss[] }> {
  if (book.sheets.reduce((n, s) => n + cellsIn(s), 0) > MOST) throw new Error('This has more than 120,000 filled cells, which would make a PDF of thousands of pages. Keep the part you need, or save it as Excel or CSV.');
  const losses: Loss[] = [...(book.losses ?? [])];
  const { shadow, stage, close } = openStage('position:relative;font-family:Calibri;font-size:11pt;color:#000;width:20000px');
  shadow.append(stage);
  const shelf = new FontShelf();
  try {
    onProgress?.(8);
    const parts: Part[] = []; let cut = false;
    for (const sheet of book.sheets) {
      const framed = sheet.rows.some((r) => r.some((c) => c?.look?.edges));
      const { strips, losses: moved } = planSheet(sheet, paper, { drawings: 'all' });
      losses.push(...moved);
      const urls = new Map<Drawing, string | null>(); for (const d of sheet.drawings ?? []) if (!d.problem) urls.set(d, await shownAs(d));
      cut ||= strips.length > 1;
      strips.forEach((strip, i) => {
        const el = stage.appendChild(document.createElement('div'));
        const width = (PAPER[paper][strip.wide ? 1 : 0] - 2 * MARGIN) / strip.scale;
        el.style.cssText = `width:${width}px`;
        if (book.sheets.length > 1 || strips.length > 1) {
          const name = el.appendChild(document.createElement('p'));
          name.className = 'heading';
          name.style.cssText = `margin:0 0 ${8 / strip.scale}px;font-weight:700;font-size:${13 / strip.scale}pt`;
          name.textContent = strips.length > 1 ? `${sheet.name} (part ${i + 1} of ${strips.length})` : sheet.name;
        }
        const table = tableOf(strip, lines === 'light' && !framed && sheet.grid !== false, urls);
        el.append(table);
        parts.push({ el, wide: strip.wide, scale: strip.scale, head: table.tHead ?? undefined, keep: 'tr' });
      });
    }
    if (book.sheets.some((s) => s.hiddenCols?.size || s.hiddenRows?.size)) losses.push({ what: 'Hidden rows and columns were left out.', mild: true });
    if (cut) losses.push({ what: 'The sheet is too wide for one page, so it was cut into parts that go side by side. The first column is repeated on each.', mild: true });
    const { strange } = await settle(stage, shelf);
    if (strange > 4000) throw new Error('This sheet is written mostly in an alphabet our PDF fonts don’t have yet, such as Arabic, Chinese or Hindi. Word or Excel will keep it.');
    if (strange) losses.push({ what: 'Words in some alphabets, such as Arabic or Chinese, are shown as pictures, so they can’t be searched or copied.', mild: true });
    onProgress?.(40);
    return { ...(await print(stage, shelf, parts, { paper, title }, onProgress)), notes: losses.map((l) => l.what), losses };
  } finally { close(); shelf.clear(); }
}
