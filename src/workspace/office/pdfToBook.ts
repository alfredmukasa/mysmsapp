/** Finds the tables in a PDF and makes sheets of them. */
import { readLayout, words, type Block, type Table } from '../pdf/layout';
import { readPdf } from '../pdf/pdfjs';
import { commaDecimals, withNumbers, type Book, type Cell, type Look, type Sheet, type Span } from './book';

type Found = { rows: Sheet['rows']; spans: Span[]; edges: number[]; widths: number[]; ruled: boolean; pages: [number, number]; bottom: number; bold: boolean };

function fromTable(t: Table, page: number, shift: number): Found {
  const rows: Sheet['rows'] = Array.from({ length: t.heights.length }, () => []);
  const spans: Span[] = [];
  for (const c of t.cells) {
    const runs = c.lines.flatMap((l) => l.runs);
    const text = c.lines.map(words).join(' ').replace(/\s+/g, ' ').trim();
    const look: Look = {};
    if (runs.length && runs.every((r) => r.bold)) look.bold = true;
    if (c.fill && c.fill !== 'FFFFFF') look.fill = c.fill;
    const ink = runs[0]?.colour; if (ink && ink !== '000000' && runs.every((r) => r.colour === ink)) look.colour = ink;
    if (t.ruled && !c.bare) { const line = `1px solid #${t.ink ?? '000000'}`; look.edges = { top: line, right: c.open?.[1] ? undefined : line, bottom: line, left: c.open?.[0] ? undefined : line }; }
    const link = runs.find((r) => r.link)?.link;
    if (text || look.fill || look.edges) rows[c.row][c.col] = { text, look, link: runs.every((r) => r.link === link) ? link : undefined } satisfies Cell;
    if (c.rows * c.cols > 1) spans.push({ row: c.row + shift, col: c.col, rows: c.rows, cols: c.cols });
  }
  const edges = [t.x]; for (const w of t.widths) edges.push(edges[edges.length - 1] + w);
  return { rows, spans, edges, widths: t.widths.map((w) => Math.round((w * 96) / 72)), ruled: t.ruled, pages: [page, page], bottom: t.bottom, bold: false };
}

const line = (row?: Array<Cell | undefined>) => (row ?? []).map((c) => c?.text ?? '').join('|').toLowerCase();
/** Two pieces of one table: the same number of columns in the same places. */
const fits = (a: Found, b: Found) => a.edges.length === b.edges.length && a.ruled === b.ruled && a.edges.every((x, i) => Math.abs(x - b.edges[i]) < (a.ruled ? 5 : 26));

export type Sheets = 'each' | 'one';
export async function pdfToBook(file: Blob, sheets: Sheets, onProgress?: (pct: number) => void): Promise<Book & { tables: number }> {
  const doc = await readPdf(file);
  const found: Found[] = []; let scans = 0; const pages = doc.numPages;
  try {
    for (let n = 1; n <= pages; n += 1) {
      const page = await doc.getPage(n);
      const { blocks, scan, height } = await readLayout(page);
      page.cleanup();
      if (scan) scans += 1;
      let between: Block[] = []; let first = true;
      for (const b of [...blocks].sort((p, q) => p.top - q.top)) {
        if (b.kind !== 'table') { if (b.kind === 'text') between.push(b); continue; }
        const last = found[found.length - 1];
        const next = fromTable(b, n, 0);
        const extra = between.flatMap((t) => (t.kind === 'text' ? t.lines : []));
        const overPage = last && first && last.pages[1] === n - 1 && last.bottom > height * 0.55 && b.top < height * 0.5;
        const sameBit = last && !first && last.pages[1] === n && extra.length <= 1;
        if (last && (overPage || sameBit) && fits(last, next)) {
          // The headings a table repeats on every page are kept once.
          let again = 0;
          while (again < 6 && again < next.rows.length - 1 && line(next.rows[again]) && line(next.rows[again]) === line(last.rows[again])) again += 1;
          if (sameBit && extra.length) last.rows.push([{ text: words(extra[0]), look: {} }]);
          const at = last.rows.length - again;
          last.rows.push(...next.rows.slice(again));
          last.spans.push(...next.spans.filter((s) => s.row >= again).map((s) => ({ ...s, row: s.row + at })));
          last.pages[1] = n; last.bottom = b.bottom;
        } else found.push(next);
        between = []; first = false;
      }
      onProgress?.(Math.round((n / pages) * 90));
    }
  } finally { void doc.destroy(); }
  const real = found.filter((f) => f.rows.reduce((n, r) => n + r.filter((c) => c?.text).length, 0) > 2);
  if (!real.length) {
    throw new Error(scans === pages ? 'This PDF is a scan, a picture of the page, so its tables can’t be read yet. Choose Text to read its words.' : 'No tables were found in this PDF. Choose Word or Text to take out its words.');
  }
  const comma = commaDecimals(real.flatMap((f) => f.rows.flatMap((r) => r.map((c) => c?.text ?? ''))));
  const made = real.map((f, i): Sheet => {
    const top = f.rows[0]?.filter((c) => c?.text) ?? [];
    return { name: `Table ${i + 1}${pages > 1 ? ` (page ${f.pages[0] === f.pages[1] ? f.pages[0] : f.pages.join('-')})` : ''}`, rows: withNumbers(f.rows, comma), spans: f.spans, widths: f.widths, head: f.rows.length > 1 && top.length > 1 && top.every((c) => !/^[-(]?[\d.,$€£]+\)?$/.test(c!.text)) ? 1 : 0 };
  });
  const notes = ['Check the figures against the PDF before you rely on them.'];
  if (scans) notes.push(`${scans === 1 ? 'One page is' : `${scans} pages are`} a scan, so ${scans === 1 ? 'it was' : 'they were'} skipped.`);
  if (sheets === 'one' && made.length > 1) {
    const all: Sheet = { name: 'Tables', rows: [], spans: [], widths: [] };
    made.forEach((s) => { const at = all.rows.length; all.rows.push(...s.rows, []); all.spans!.push(...(s.spans ?? []).map((x) => ({ ...x, row: x.row + at }))); s.widths?.forEach((w, i) => { all.widths![i] = Math.max(all.widths![i] ?? 0, w ?? 0); }); });
    return { sheets: [all], notes, tables: made.length };
  }
  return { sheets: made, notes, tables: made.length };
}
