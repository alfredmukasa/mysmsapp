/** Takes the tables out of a Word file, so they can become an Excel file. */
import { withNumbers, type Book, type Cell, type Look, type Sheet, type Span } from './book';
import { all, kids, one, openOffice, partOf } from './unzip';

const attr = (e: Element | undefined, name: string) => (e ? [...e.attributes].find((a) => a.localName === name)?.value : undefined);
const isOn = (e: Element | undefined) => Boolean(e) && !/^(0|false|off|none)$/.test(attr(e, 'val') ?? '1');

/** What a paragraph says. Text that was deleted while tracking changes, moved away or hidden is not part of it. */
function said(p: Element): { text: string; bold: boolean } {
  let text = ''; let bold = 0;
  for (const e of p.getElementsByTagNameNS('*', '*')) {
    if (!/^(t|tab|br|cr|noBreakHyphen)$/.test(e.localName) || e.parentElement?.localName !== 'r') continue;
    if ([...ancestors(e, p)].some((a) => /^(del|moveFrom|txbxContent)$/.test(a.localName))) continue;
    const props = kids(e.parentElement, 'rPr')[0];
    if (isOn(kids(props, 'vanish')[0])) continue;
    const piece = e.localName === 't' ? e.textContent ?? '' : e.localName === 'tab' ? ' ' : e.localName === 'noBreakHyphen' ? '-' : '\n';
    text += piece; if (isOn(kids(props, 'b')[0])) bold += piece.length;
  }
  return { text: text.trim(), bold: text.trim().length > 0 && bold >= text.trim().length };
}
function* ancestors(e: Element, stop: Element) { for (let a = e.parentElement; a && a !== stop; a = a.parentElement) yield a; }

function tableOf(tbl: Element): Pick<Sheet, 'rows' | 'spans' | 'widths' | 'head'> {
  const rows: Sheet['rows'] = []; const spans: Span[] = []; const open = new Map<number, Span>(); let head = 0;
  const trs = all(tbl, 'tr').filter((t) => [...ancestors(t, tbl)].every((a) => a.localName !== 'tbl'));
  trs.forEach((tr) => {
    const props = kids(tr, 'trPr')[0];
    if (kids(props, 'del')[0]) return; // a row deleted while tracking changes
    let col = Number(attr(kids(props, 'gridBefore')[0], 'val') ?? 0);
    const heading = isOn(kids(props, 'tblHeader')[0]);
    if (heading && head === rows.length) head += 1;
    const line: Array<Cell | undefined> = [];
    const cells = all(tr, 'tc').filter((t) => [...ancestors(t, tr)].every((a) => a.localName !== 'tbl'));
    for (const tc of cells) {
      const own = kids(tc, 'tcPr')[0]; const cols = Math.max(1, Number(attr(kids(own, 'gridSpan')[0], 'val') ?? 1));
      const merge = kids(own, 'vMerge')[0]; const down = merge && attr(merge, 'val') !== 'restart' ? open.get(col) : undefined;
      if (down) { down.rows = rows.length - down.row + 1; col += cols; continue; }
      const parts = all(tc, 'p').map(said);
      const look: Look = {};
      if (heading || (parts.some((p) => p.text) && parts.every((p) => p.bold || !p.text))) look.bold = true;
      const fill = attr(kids(own, 'shd')[0], 'fill'); if (fill && /^[0-9a-f]{6}$/i.test(fill) && !/^f{6}$/i.test(fill)) look.fill = fill.toUpperCase();
      const side = attr(one(kids(tc, 'p')[0], 'jc'), 'val'); if (side === 'center') look.align = 'center'; else if (side === 'right' || side === 'end') look.align = 'right';
      line[col] = { text: parts.map((p) => p.text).filter((t, i, list) => t || (i > 0 && i < list.length - 1)).join('\n').trim(), look };
      if (merge || cols > 1) { const span = { row: rows.length, col, rows: 1, cols }; spans.push(span); if (merge) open.set(col, span); }
      if (!merge) open.delete(col);
      col += cols;
    }
    rows.push(Array.from({ length: line.length }, (_, i) => line[i]));
  });
  const widths = kids(kids(tbl, 'tblGrid')[0], 'gridCol').map((g) => Math.round(Number(attr(g, 'w') ?? 0) / 15) || undefined);
  const first = rows[0]?.filter((c) => c?.text) ?? [];
  return { rows, spans: spans.filter((s) => s.rows * s.cols > 1), widths, head: head || (rows.length > 1 && first.length && first.every((c) => c!.look?.bold) ? 1 : 0) };
}

/** Paragraphs and tables in the order they come, also inside content controls. */
function* parts(from: Element): Generator<Element> {
  for (const c of from.children) { if (c.localName === 'p' || c.localName === 'tbl') yield c; else if (/^(sdt|sdtContent|ins|customXml|smartTag)$/.test(c.localName)) yield* parts(c); }
}

export type Take = 'tables' | 'all';
export async function docxToBook(file: Blob, take: Take): Promise<Book> {
  const zip = await openOffice(file, 'Word', 'word/document.xml');
  const body = one(await partOf(zip, 'word/document.xml'), 'body');
  if (!body) throw new Error('This Word file can’t be read. It may be damaged.');
  const list = [...parts(body)];
  const tables = list.filter((e) => e.localName === 'tbl');
  if (take === 'tables' && tables.length) {
    let title = '';
    const sheets: Sheet[] = [];
    for (const e of list) {
      if (e.localName === 'p') { const { text } = said(e); if (text) title = text.length <= 60 ? text : ''; continue; }
      const table = tableOf(e);
      if (table.rows.some((r) => r.some((c) => c?.text))) sheets.push({ ...table, name: title || `Table ${sheets.length + 1}` });
      title = '';
    }
    if (sheets.length) return { sheets: sheets.map((s) => ({ ...s, rows: withNumbers(s.rows) })), notes: list.some((e) => e.localName === 'p' && said(e).text) ? ['Only the tables are in the Excel file. Choose “Everything” in Settings to keep the text around them too.'] : [] };
  }
  const rows: Sheet['rows'] = []; const spans: Span[] = [];
  for (const e of list) {
    if (e.localName === 'p') { const { text, bold } = said(e); if (text) rows.push([{ text, look: bold ? { bold: true } : {} }]); continue; }
    const table = tableOf(e); const at = rows.length ? rows.push([]) : 0;
    spans.push(...(table.spans ?? []).map((s) => ({ ...s, row: s.row + at })));
    rows.push(...table.rows, []);
  }
  if (!rows.some((r) => r.some((c) => c?.text))) throw new Error('There are no words in this Word file.');
  return { sheets: [{ name: 'Document', rows: withNumbers(rows), spans }], notes: tables.length ? [] : ['No tables were found, so each paragraph is on a row of its own.'] };
}
