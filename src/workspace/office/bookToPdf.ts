/** Excel or CSV to PDF: the same colours, lines and joined cells, with the headings on every page. */
import { FontShelf } from '../pdf/fonts';
import { openStage } from '../pdf/paper';
import { print, settle, type Part } from '../pdf/print';
import { MARGIN, PAPER, type PaperName } from '../paperSize';
import { cellsIn, type Book } from './book';
import { planSheet, sideOf, type Strip } from './plan';

const MOST = 120_000;
/** Names of fonts come from the file, so only plain ones are used. */
const fontOf = (name?: string) => (name && /^[\w -]+$/.test(name) ? `"${name}"` : 'Calibri');

function tableOf(strip: Strip, grid: boolean): HTMLTableElement {
  const table = document.createElement('table');
  table.style.cssText = `border-collapse:collapse;table-layout:fixed;width:${strip.widths.reduce((a, b) => a + b, 0)}px;border-spacing:0`;
  const group = table.appendChild(document.createElement('colgroup'));
  for (const w of strip.widths) group.appendChild(document.createElement('col')).style.width = `${w}px`;
  const head = table.appendChild(document.createElement('thead')); const body = table.appendChild(document.createElement('tbody'));
  strip.rows.forEach((row, r) => {
    const tr = (r < strip.head ? head : body).appendChild(document.createElement('tr'));
    for (const { cell, cols, rows } of row) {
      const td = tr.appendChild(document.createElement('td'));
      if (cols > 1) td.colSpan = cols;
      if (rows > 1) td.rowSpan = rows;
      const look = cell?.look ?? {};
      const css = [`height:${Math.round((look.size ?? 11) * 1.5)}px`, 'padding:1px 4px', cell?.number === undefined ? 'white-space:pre-wrap' : 'white-space:pre', 'overflow-wrap:anywhere', 'line-height:1.22', `vertical-align:${look.high ?? 'bottom'}`, `text-align:${sideOf(cell)}`, `font-family:${fontOf(look.font)}`, `font-size:${look.size ?? 11}pt`];
      if (look.bold) css.push('font-weight:700');
      if (look.italic) css.push('font-style:italic');
      if (look.colour) css.push(`color:#${look.colour}`);
      if (look.fill && look.fill !== 'FFFFFF') css.push(`background-color:#${look.fill}`);
      if (grid) css.push('border:1px solid #d5d5d5');
      for (const [side, line] of Object.entries(look.edges ?? {})) css.push(`border-${side}:${line}`);
      td.style.cssText = css.join(';');
      if (!cell?.text) continue;
      let into: HTMLElement = td;
      if (cell.link) { const a = td.appendChild(document.createElement('a')); a.href = cell.link; a.style.cssText = `color:${look.colour ? `#${look.colour}` : '#0563c1'};text-decoration:underline`; into = a; }
      else if (look.underline || look.strike) { into = td.appendChild(document.createElement('span')); into.style.textDecoration = [look.underline && 'underline', look.strike && 'line-through'].filter(Boolean).join(' '); }
      into.textContent = cell.text;
    }
  });
  if (!head.children.length) head.remove();
  return table;
}

export type Lines = 'light' | 'file';
export async function bookToPdf(book: Book, { paper, lines, title }: { paper: PaperName; lines: Lines; title: string }, onProgress?: (pct: number) => void): Promise<{ bytes: Uint8Array; pages: number; notes: string[] }> {
  if (book.sheets.reduce((n, s) => n + cellsIn(s), 0) > MOST) throw new Error('This has more than 120,000 filled cells, which would make a PDF of thousands of pages. Keep the part you need, or save it as Excel or CSV.');
  const notes = [...book.notes];
  const { shadow, stage, close } = openStage('position:relative;font-family:Calibri;font-size:11pt;color:#000;width:20000px');
  shadow.append(stage);
  const shelf = new FontShelf();
  try {
    onProgress?.(8);
    const parts: Part[] = []; let cut = false;
    for (const sheet of book.sheets) {
      const framed = sheet.rows.some((r) => r.some((c) => c?.look?.edges));
      const strips = planSheet(sheet, paper);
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
        const table = tableOf(strip, lines === 'light' && !framed);
        el.append(table);
        parts.push({ el, wide: strip.wide, scale: strip.scale, head: table.tHead ?? undefined, keep: 'tr' });
      });
    }
    if (book.sheets.some((s) => s.hiddenCols?.size || s.hiddenRows?.size)) notes.push('Hidden rows and columns were left out.');
    if (cut) notes.push('The sheet is too wide for one page, so it was cut into parts that go side by side. The first column is repeated on each.');
    const { strange } = await settle(stage, shelf);
    if (strange > 4000) throw new Error('This sheet is written mostly in an alphabet our PDF fonts don’t have yet, such as Arabic, Chinese or Hindi. Word or Excel will keep it.');
    if (strange) notes.push('Words in some alphabets, such as Arabic or Chinese, are shown as pictures, so they can’t be searched or copied.');
    onProgress?.(40);
    return { ...(await print(stage, shelf, parts, { paper, title }, onProgress)), notes };
  } finally { close(); shelf.clear(); }
}
