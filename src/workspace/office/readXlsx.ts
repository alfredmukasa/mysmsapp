/** Reads an Excel file on the person's own device: what each cell shows, and how it looks. */
import { getFormatFromId } from 'numfmt';
import { show, trimmed, type Book, type Cell, type Edge, type Look, type Sheet, type Span } from './book';
import { headRows } from './csv';
import { all, kids, linksOf, one, openOffice, partOf } from './unzip';

const MOST_CELLS = 1_500_000;
const num = (e: Element | undefined, name: string) => { const v = e?.getAttribute(name); return v === null || v === undefined || v === '' ? undefined : Number(v); };
const on = (e: Element | undefined) => Boolean(e) && !/^(0|false|none)$/.test(e!.getAttribute('val') ?? '1');

/* ---- colours ---- */

const INDEXED = '000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333'.split(' ');
function tinted(hex: string, tint: number): string {
  if (!tint) return hex;
  const part = (i: number) => { const v = parseInt(hex.slice(i, i + 2), 16); return Math.round(tint < 0 ? v * (1 + tint) : v + (255 - v) * tint); };
  return [0, 2, 4].map((i) => Math.min(255, Math.max(0, part(i))).toString(16).padStart(2, '0')).join('').toUpperCase();
}
const colourIn = (e: Element | undefined, theme: string[]): string | undefined => {
  if (!e) return undefined;
  const rgb = e.getAttribute('rgb'); const t = num(e, 'theme'); const i = num(e, 'indexed');
  const base = rgb && /^[0-9a-f]{6,8}$/i.test(rgb) ? rgb.slice(-6).toUpperCase() : t !== undefined ? theme[t] : i !== undefined ? INDEXED[i] : undefined;
  return base && tinted(base, num(e, 'tint') ?? 0);
};

const LINES: Record<string, string> = { thin: '1px solid', hair: '1px dotted', dotted: '1px dotted', dashed: '1px dashed', dashDot: '1px dashed', dashDotDot: '1px dashed', medium: '2px solid', mediumDashed: '2px dashed', mediumDashDot: '2px dashed', mediumDashDotDot: '2px dashed', slantDashDot: '2px dashed', thick: '3px solid', double: '3px double' };

/* ---- places like B12 ---- */

const columnAt = (ref: string) => { let n = 0; for (const c of ref) { const v = c.charCodeAt(0) - 64; if (v < 1 || v > 26) break; n = n * 26 + v; } return n - 1; };
const rowAt = (ref: string) => Number(/\d+/.exec(ref)?.[0] ?? 1) - 1;
function rangeOf(ref: string): Span {
  const [a, b = a] = ref.replace(/\$/g, '').split(':');
  const [r0, c0, r1, c1] = [rowAt(a), columnAt(a), rowAt(b), columnAt(b)];
  return { row: Math.min(r0, r1), col: Math.min(c0, c1), rows: Math.abs(r1 - r0) + 1, cols: Math.abs(c1 - c0) + 1 };
}

/** Text with pieces in different styles, without the reading aids of Asian languages. */
const words = (e: Element) => (kids(e, 'r').length ? kids(e, 'r').flatMap((r) => kids(r, 't')) : kids(e, 't')).map((t) => t.textContent ?? '').join('').replace(/_x([0-9A-F]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\r\n?/g, '\n');

export async function readXlsx(file: Blob): Promise<Book> {
  const zip = await openOffice(file, 'Excel', '[Content_Types].xml');
  const main = all(await partOf(zip, '_rels/.rels'), 'Relationship').find((r) => r.getAttribute('Type')?.endsWith('/officeDocument'))?.getAttribute('Target')?.replace(/^\//, '') ?? 'xl/workbook.xml';
  const workbook = await partOf(zip, main);
  if (!workbook) throw new Error('This is not an Excel file we can read. It may be damaged.');
  const rels = await linksOf(zip, main);
  const find = (type: string) => [...rels.values()].find((r) => r.type === type && !r.outside)?.target;
  const locale = typeof navigator === 'undefined' ? 'en-US' : navigator.language;

  const [sharedXml, styleXml, themeXml] = await Promise.all(['sharedStrings', 'styles', 'theme'].map((t) => partOf(zip, find(t) ?? '?')));
  const shared = kids(sharedXml?.documentElement, 'si').map(words);

  /* how cells look */
  const scheme = one(themeXml, 'clrScheme');
  const themed = [...(scheme?.children ?? [])].map((e) => { const c = e.firstElementChild; return (c?.getAttribute('lastClr') ?? c?.getAttribute('val') ?? '000000').toUpperCase(); });
  // Files count the first four colours in another order than the theme lists them.
  const theme = themed.length >= 4 ? [themed[1], themed[0], themed[3], themed[2], ...themed.slice(4)] : ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47'];
  const fonts = kids(one(styleXml, 'fonts'), 'font').map((f): Look => {
    const get = (n: string) => kids(f, n)[0];
    return { bold: on(get('b')) || undefined, italic: on(get('i')) || undefined, strike: on(get('strike')) || undefined, underline: on(get('u')) || undefined, size: num(get('sz'), 'val'), font: get('name')?.getAttribute('val') ?? undefined, colour: colourIn(get('color'), theme) };
  });
  const fills = kids(one(styleXml, 'fills'), 'fill').map((f) => { const p = one(f, 'patternFill'); const type = p?.getAttribute('patternType'); return !p || !type || type === 'none' || type === 'gray125' ? undefined : colourIn(one(p, type === 'solid' ? 'fgColor' : 'bgColor') ?? one(p, 'fgColor'), theme); });
  const borders = kids(one(styleXml, 'borders'), 'border').map((b) => {
    const edges: Look['edges'] = {};
    for (const [name, to] of [['left', 'left'], ['start', 'left'], ['right', 'right'], ['end', 'right'], ['top', 'top'], ['bottom', 'bottom']] as Array<[string, Edge]>) { const e = kids(b, name)[0]; const line = LINES[e?.getAttribute('style') ?? '']; if (line) edges[to] = `${line} #${colourIn(one(e, 'color'), theme) ?? '000000'}`; }
    return Object.keys(edges).length ? edges : undefined;
  });
  const own = new Map(all(one(styleXml, 'numFmts'), 'numFmt').map((f) => [num(f, 'numFmtId')!, f.getAttribute('formatCode') ?? 'General']));
  const looks = kids(one(styleXml, 'cellXfs'), 'xf').map((x) => {
    const a = kids(x, 'alignment')[0]; const h = a?.getAttribute('horizontal'); const v = a?.getAttribute('vertical');
    const { size, font, colour, ...face } = fonts[num(x, 'fontId') ?? 0] ?? {};
    const look: Look = { ...face, size, font, colour: colour === '000000' ? undefined : colour, fill: fills[num(x, 'fillId') ?? 0], edges: borders[num(x, 'borderId') ?? 0], align: h === 'left' || h === 'right' ? h : h === 'center' || h === 'centerContinuous' ? 'center' : undefined, high: v === 'top' ? 'top' : v === 'center' ? 'middle' : undefined, wrap: /^(1|true)$/.test(a?.getAttribute('wrapText') ?? '') || undefined };
    (Object.keys(look) as Array<keyof Look>).forEach((k) => { if (look[k] === undefined) delete look[k]; });
    const id = num(x, 'numFmtId') ?? 0;
    return { look, format: own.get(id) ?? (id ? getFormatFromId(id, locale) : 'General') };
  });
  // The usual letter size of the file is what cells without a style have.
  const usual: Look = fonts[0] ? { size: fonts[0].size, font: fonts[0].font } : {};
  const from1904 = /^(1|true)$/.test(one(workbook, 'workbookPr')?.getAttribute('date1904') ?? '');

  /* rows that repeat on every printed page */
  const titles = new Map<number, number>();
  for (const d of all(workbook, 'definedName')) { const m = /\$(\d+):\$(\d+)\s*$/.exec(d.textContent ?? ''); if (d.getAttribute('name') === '_xlnm.Print_Titles' && m && Number(m[1]) === 1) titles.set(num(d, 'localSheetId') ?? 0, Math.min(6, Number(m[2]))); }

  const notes: string[] = []; const sheets: Sheet[] = [];
  let unsolved = 0; let pictures = 0; let charts = 0; let cells = 0; let hidden = 0;
  for (const [index, entry] of all(one(workbook, 'sheets'), 'sheet').entries()) {
    const id = [...entry.attributes].find((a) => a.localName === 'id' && a.name !== 'sheetId')?.value ?? '';
    const link = rels.get(id);
    if (!link || link.type !== 'worksheet') { if (link?.type === 'chartsheet') charts += 1; continue; }
    if (/hidden/i.test(entry.getAttribute('state') ?? '')) { hidden += 1; continue; }
    const xml = await partOf(zip, link.target);
    if (!xml) { notes.push(`The sheet “${entry.getAttribute('name')}” is damaged and was left out.`); continue; }
    const parts = await linksOf(zip, link.target);
    for (const p of parts.values()) if (p.type === 'drawing') { for (const d of (await linksOf(zip, p.target)).values()) { if (d.type === 'image') pictures += 1; else if (/chart/i.test(d.type)) charts += 1; } }

    const rows: Sheet['rows'] = []; const hiddenRows = new Set<number>(); const hiddenCols = new Set<number>(); const widths: Array<number | undefined> = [];
    const usualWidth = num(one(xml, 'sheetFormatPr'), 'defaultColWidth');
    for (const c of all(one(xml, 'cols'), 'col')) {
      const [a, b] = [(num(c, 'min') ?? 1) - 1, Math.min((num(c, 'max') ?? 1) - 1, 1000)]; const w = num(c, 'width');
      for (let i = a; i <= b; i += 1) { if (/^(1|true)$/.test(c.getAttribute('hidden') ?? '') || w === 0) hiddenCols.add(i); else if (w) widths[i] = Math.round(w * 7 + 5); }
    }
    let r = -1;
    for (const row of all(one(xml, 'sheetData'), 'row')) {
      r = (num(row, 'r') ?? r + 2) - 1;
      if (/^(1|true)$/.test(row.getAttribute('hidden') ?? '')) hiddenRows.add(r);
      const line: Array<Cell | undefined> = [];
      let col = -1;
      for (const c of kids(row, 'c')) {
        const ref = c.getAttribute('r'); col = ref ? columnAt(ref) : col + 1;
        const type = c.getAttribute('t') ?? 'n'; const raw = kids(c, 'v')[0]?.textContent ?? '';
        const { look = {}, format = 'General' } = looks[num(c, 's') ?? 0] ?? {};
        let cell: Cell = { text: '' };
        if (type === 's') cell.text = shared[Number(raw)] ?? '';
        else if (type === 'inlineStr') cell.text = kids(c, 'is')[0] ? words(kids(c, 'is')[0]) : '';
        else if (type === 'str' || type === 'e') cell.text = raw;
        else if (type === 'b') cell = { text: raw === '1' ? 'TRUE' : 'FALSE', bool: raw === '1' };
        else if (type === 'd' && raw) { const d = new Date(raw); cell = Number.isNaN(+d) ? { text: raw } : { text: '', number: +d / 864e5 + 25569, format: format === 'General' ? 'yyyy-mm-dd' : format }; }
        else if (raw && Number.isFinite(Number(raw))) cell = { text: '', number: Number(raw) + (from1904 && /[dmy]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) ? 1462 : 0), format };
        else if (!raw && kids(c, 'f')[0]) unsolved += 1;
        if (cell.number !== undefined) cell.text = show(cell.format!, cell.number, locale);
        const colour = cell.number !== undefined && cell.number < 0 && /;[^;]*\[red\]/i.test(cell.format!) ? 'FF0000' : look.colour;
        cell.look = colour === look.colour ? look : { ...look, colour };
        if (cell.text || look.fill || look.edges) { line[col] = cell; if (cell.text) cells += 1; }
      }
      if (cells > MOST_CELLS) throw new Error('This workbook is too large to convert here. Split it into smaller files first.');
      if (line.length) rows[r] = line;
    }
    for (let i = 0; i < rows.length; i += 1) rows[i] ??= [];
    for (const l of all(one(xml, 'hyperlinks'), 'hyperlink')) {
      const to = parts.get([...l.attributes].find((a) => a.localName === 'id')?.value ?? '')?.target; const at = rangeOf(l.getAttribute('ref') ?? 'A1'); const cell = rows[at.row]?.[at.col];
      if (to && cell && /^(https?|mailto):/i.test(to)) cell.link = to;
    }
    const pane = one(xml, 'pane'); const frozen = pane && /frozen/i.test(pane.getAttribute('state') ?? '') ? num(pane, 'ySplit') ?? 0 : 0;
    const sheet = trimmed({ name: entry.getAttribute('name') ?? `Sheet${index + 1}`, rows, widths: Array.from({ length: widths.length }, (_, i) => widths[i] ?? (usualWidth ? Math.round(usualWidth * 7 + 5) : undefined)), spans: all(one(xml, 'mergeCells'), 'mergeCell').map((m) => rangeOf(m.getAttribute('ref') ?? 'A1')), hiddenRows, hiddenCols });
    sheet.head = titles.get(index) ?? (frozen > 0 && frozen <= 6 ? frozen : headRows(sheet.rows));
    if (sheet.rows.length) sheets.push(sheet);
  }
  if (!sheets.length) throw new Error(hidden ? 'All the filled sheets in this workbook are hidden. Unhide them in Excel, save, and try again.' : charts ? 'This workbook holds only charts, which we can’t convert yet.' : 'This workbook is empty.');
  for (const s of sheets) for (const row of s.rows) for (const c of row) if (c) { if (!c.look?.size) c.look = { ...usual, ...c.look }; }

  if (hidden) notes.push(`${hidden === 1 ? 'One hidden sheet was' : `${hidden} hidden sheets were`} left out.`);
  if (charts || pictures) notes.push(`${[charts && `${charts} chart${charts === 1 ? '' : 's'}`, pictures && `${pictures} picture${pictures === 1 ? '' : 's'}`].filter(Boolean).join(' and ')} ${charts + pictures === 1 ? 'is' : 'are'} not included. Only the cells are.`);
  if (unsolved) notes.push(`${unsolved === 1 ? 'One formula has' : `${unsolved} formulas have`} no saved answer, so ${unsolved === 1 ? 'its cell is' : 'their cells are'} empty. Open the file in Excel, save it, and convert it again.`);
  return { sheets, notes };
}
