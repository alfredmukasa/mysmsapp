/** Reads an Excel file on the person's own device: what each cell shows, and how it looks. */
import { getFormatFromId } from 'numfmt';
import { leftOut, show, trimmed, type Book, type Cell, type Drawing, type Edge, type Look, type Loss, type PrintSetup, type Sheet, type Span } from './book';
import { applyRules, styleTable } from './conditional';
import { headRows } from './csv';
import { cellPictures, readDrawings, ruler, type Shelf } from './drawings';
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

const yes = (e: Element | undefined, name: string) => /^(1|true)$/.test(e?.getAttribute(name) ?? '');
const clean = (look: Look): Look => { (Object.keys(look) as Array<keyof Look>).forEach((k) => { if (look[k] === undefined) delete look[k]; }); return look; };
/** The sizes of paper that Excel knows by number, in pixels. */
const PAPERS: Record<number, [number, number]> = { 1: [816, 1056], 5: [816, 1344], 7: [696, 1008], 8: [1122.5, 1587.4], 9: [793.7, 1122.5], 11: [559.4, 793.7], 17: [1056, 1632] };
/** Excel's own margins, for sheets that don't say. */
const MARGINS: Record<string, number> = { left: 0.7, right: 0.7, top: 0.75, bottom: 0.75 };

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

  /* how cells look */
  const scheme = one(themeXml, 'clrScheme');
  const themed = [...(scheme?.children ?? [])].map((e) => { const c = e.firstElementChild; return (c?.getAttribute('lastClr') ?? c?.getAttribute('val') ?? '000000').toUpperCase(); });
  // Files count the first four colours in another order than the theme lists them.
  const theme = themed.length >= 4 ? [themed[1], themed[0], themed[3], themed[2], ...themed.slice(4)] : ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47'];
  const fontLook = (f: Element | undefined): Look => {
    const get = (n: string) => kids(f, n)[0];
    return { bold: on(get('b')) || undefined, italic: on(get('i')) || undefined, strike: on(get('strike')) || undefined, underline: on(get('u')) || undefined, size: num(get('sz'), 'val'), font: (get('name') ?? get('rFont'))?.getAttribute('val') ?? undefined, colour: colourIn(get('color'), theme) };
  };
  const fonts = kids(one(styleXml, 'fonts'), 'font').map(fontLook);
  const fills = kids(one(styleXml, 'fills'), 'fill').map((f) => {
    const p = one(f, 'patternFill'); const type = p?.getAttribute('patternType'); const fade = one(f, 'gradientFill');
    // Word can't fade a cell, so it gets the first of the colours.
    if (fade) return colourIn(one(fade, 'color'), theme);
    return !p || !type || type === 'none' || type === 'gray125' ? undefined : colourIn(one(p, type === 'solid' ? 'fgColor' : 'bgColor') ?? one(p, 'fgColor'), theme);
  });
  const edgesOf = (b: Element) => {
    const edges: Look['edges'] = {};
    for (const [name, to] of [['left', 'left'], ['start', 'left'], ['right', 'right'], ['end', 'right'], ['top', 'top'], ['bottom', 'bottom']] as Array<[string, Edge]>) { const e = kids(b, name)[0]; const line = LINES[e?.getAttribute('style') ?? '']; if (line) edges[to] = `${line} #${colourIn(one(e, 'color'), theme) ?? '000000'}`; }
    return Object.keys(edges).length ? edges : undefined;
  };
  const borders = kids(one(styleXml, 'borders'), 'border').map(edgesOf);
  /** What conditional formats change. */
  const changes = kids(one(styleXml, 'dxfs'), 'dxf').map((d): Look => { const fill = one(kids(d, 'fill')[0], 'patternFill'); return clean({ ...fontLook(kids(d, 'font')[0]), fill: colourIn(one(fill, 'bgColor') ?? one(fill, 'fgColor'), theme), edges: kids(d, 'border')[0] && edgesOf(kids(d, 'border')[0]) }); });
  /** The words of a cell, and their styles when they are not all the same. */
  const wordsIn = (e: Element): Pick<Cell, 'text' | 'runs'> => {
    const runs = kids(e, 'r').map((r) => ({ text: kids(r, 't').map((t) => t.textContent ?? '').join('').replace(/\r\n?/g, '\n'), look: clean(fontLook(kids(r, 'rPr')[0])) })).filter((r) => r.text);
    return { text: words(e), runs: runs.some((r) => JSON.stringify(r.look) !== JSON.stringify(runs[0].look)) ? runs : undefined };
  };
  const shared = kids(sharedXml?.documentElement, 'si').map(wordsIn);
  /** The theme by name, which drawings use. */
  const named: Record<string, string> = Object.fromEntries([...(scheme?.children ?? [])].map((e, i) => [e.localName, themed[i]]));
  const own = new Map(all(one(styleXml, 'numFmts'), 'numFmt').map((f) => [num(f, 'numFmtId')!, f.getAttribute('formatCode') ?? 'General']));
  const looks = kids(one(styleXml, 'cellXfs'), 'xf').map((x) => {
    const a = kids(x, 'alignment')[0]; const h = a?.getAttribute('horizontal'); const v = a?.getAttribute('vertical');
    const { size, font, colour, ...face } = fonts[num(x, 'fontId') ?? 0] ?? {};
    const look: Look = { ...face, size, font, colour: colour === '000000' ? undefined : colour, fill: fills[num(x, 'fillId') ?? 0], edges: borders[num(x, 'borderId') ?? 0], align: h === 'left' || h === 'right' ? h : h === 'center' || h === 'centerContinuous' ? 'center' : undefined, high: v === 'top' ? 'top' : v === 'center' ? 'middle' : undefined, wrap: /^(1|true)$/.test(a?.getAttribute('wrapText') ?? '') || undefined };
    clean(look);
    const id = num(x, 'numFmtId') ?? 0;
    return { look, format: own.get(id) ?? (id ? getFormatFromId(id, locale) : 'General') };
  });
  // The usual letter size of the file is what cells without a style have.
  const usual: Look = fonts[0] ? { size: fonts[0].size, font: fonts[0].font } : {};
  const from1904 = /^(1|true)$/.test(one(workbook, 'workbookPr')?.getAttribute('date1904') ?? '');

  /* rows that repeat on every printed page */
  const titles = new Map<number, number>();
  for (const d of all(workbook, 'definedName')) { const m = /\$(\d+):\$(\d+)\s*$/.exec(d.textContent ?? ''); if (d.getAttribute('name') === '_xlnm.Print_Titles' && m && Number(m[1]) === 1) titles.set(num(d, 'localSheetId') ?? 0, Math.min(6, Number(m[2]))); }

  const losses: Loss[] = []; const sheets: Sheet[] = []; const shelf: Shelf = new Map();
  let unsolved = 0; let charts = 0; let cells = 0; let hidden = 0;
  const say = (what: string, more: Omit<Loss, 'what'> = {}) => losses.push({ what, ...more });
  const entries = all(one(workbook, 'sheets'), 'sheet').map((entry, index) => ({ index, name: entry.getAttribute('name') ?? `Sheet${index + 1}`, link: rels.get([...entry.attributes].find((a) => a.localName === 'id' && a.name !== 'sheetId')?.value ?? ''), away: /hidden/i.test(entry.getAttribute('state') ?? '') }));
  /** Pictures that are inside cells, by sheet. */
  const inside = new Map<number, Array<{ row: number; col: number; mark: number }>>();

  const cellsOf = (xml: Document, index: number, counted = true) => {
    const rows: Sheet['rows'] = []; const hiddenRows = new Set<number>(); const hiddenCols = new Set<number>(); const widths: Array<number | undefined> = []; const heights: Array<number | undefined> = [];
    const format0 = one(xml, 'sheetFormatPr'); const pt = (v: number | undefined) => (v === undefined ? undefined : Math.round((v * 4) / 3 * 100) / 100);
    for (const c of all(one(xml, 'cols'), 'col')) {
      const [a, b] = [(num(c, 'min') ?? 1) - 1, Math.min((num(c, 'max') ?? 1) - 1, 1000)]; const w = num(c, 'width');
      for (let i = a; i <= b; i += 1) { if (yes(c, 'hidden') || w === 0) hiddenCols.add(i); else if (w) widths[i] = Math.round(w * 7 + 5); }
    }
    let r = -1;
    for (const row of all(one(xml, 'sheetData'), 'row')) {
      r = (num(row, 'r') ?? r + 2) - 1;
      if (yes(row, 'hidden') || num(row, 'ht') === 0) hiddenRows.add(r);
      heights[r] = pt(num(row, 'ht'));
      const line: Array<Cell | undefined> = [];
      let col = -1;
      for (const c of kids(row, 'c')) {
        const ref = c.getAttribute('r'); col = ref ? columnAt(ref) : col + 1;
        const type = c.getAttribute('t') ?? 'n'; const raw = kids(c, 'v')[0]?.textContent ?? '';
        const { look = {}, format = 'General' } = looks[num(c, 's') ?? 0] ?? {};
        let cell: Cell = { text: '' };
        if (type === 's') cell = { ...(shared[Number(raw)] ?? { text: '' }) };
        else if (type === 'inlineStr') cell = kids(c, 'is')[0] ? wordsIn(kids(c, 'is')[0]) : { text: '' };
        else if (type === 'e' && num(c, 'vm')) { if (counted) inside.set(index, [...(inside.get(index) ?? []), { row: r, col, mark: num(c, 'vm')! }]); }
        else if (type === 'str' || type === 'e') cell.text = raw;
        else if (type === 'b') cell = { text: raw === '1' ? 'TRUE' : 'FALSE', bool: raw === '1' };
        else if (type === 'd' && raw) { const d = new Date(raw); cell = Number.isNaN(+d) ? { text: raw } : { text: '', number: +d / 864e5 + 25569, format: format === 'General' ? 'yyyy-mm-dd' : format }; }
        else if (raw && Number.isFinite(Number(raw))) cell = { text: '', number: Number(raw) + (from1904 && /[dmy]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) ? 1462 : 0), format };
        else if (!raw && kids(c, 'f')[0] && counted) unsolved += 1;
        if (!cell.runs) delete cell.runs;
        if (cell.number !== undefined) cell.text = show(cell.format!, cell.number, locale);
        const colour = cell.number !== undefined && cell.number < 0 && /;[^;]*\[red\]/i.test(cell.format!) ? 'FF0000' : look.colour;
        cell.look = colour === look.colour ? look : { ...look, colour };
        if (cell.text || look.fill || look.edges) { line[col] = cell; if (cell.text && counted) cells += 1; }
      }
      if (cells > MOST_CELLS) throw new Error('This workbook is too large to convert here. Split it into smaller files first.');
      if (line.length) rows[r] = line;
    }
    for (let i = 0; i < rows.length; i += 1) rows[i] ??= [];
    const wide = num(format0, 'defaultColWidth');
    return { rows, hiddenRows, hiddenCols, widths, heights, wide: wide ? Math.round(wide * 7 + 5) : undefined, usual: { width: wide ? Math.round(wide * 7 + 5) : 64, height: pt(num(format0, 'defaultRowHeight')) ?? 20 } };
  };

  /* Charts often don't keep a copy of their numbers, so they are looked up in the cells. */
  const read = new Map<number, { rows: Sheet['rows']; hiddenRows: Set<number>; hiddenCols: Set<number> }>();
  const lookUp = async (formula: string): Promise<Array<{ text: string; number?: number }>> => {
    const name = formula.trim(); const meant = all(workbook, 'definedName').find((d) => d.getAttribute('name') === name)?.textContent ?? name;
    const m = /^(?:'((?:[^']|'')+)'|([^'!]+))!(\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?)$/.exec(meant.replace(/^\(|\)$/g, '').split(/,(?=[^,]*!)/)[0]); if (!m) return [];
    const entry = entries.find((e) => e.name === (m[1]?.replace(/''/g, "'") ?? m[2])); if (!entry?.link) return [];
    if (!read.has(entry.index)) { const xml = await partOf(zip, entry.link.target); if (!xml) return []; read.set(entry.index, cellsOf(xml, entry.index, false)); }
    const { rows, hiddenRows, hiddenCols } = read.get(entry.index)!; const s = rangeOf(m[3]); const out: Array<{ text: string; number?: number }> = [];
    for (let r = s.row; r < s.row + Math.min(s.rows, 5000); r += 1) for (let c = s.col; c < s.col + Math.min(s.cols, 500); c += 1) if ((!hiddenRows.has(r) && !hiddenCols.has(c)) || entry.away) out.push({ text: rows[r]?.[c]?.text ?? '', number: rows[r]?.[c]?.number });
    return out;
  };

  const waiting: Array<() => Promise<void>> = [];
  for (const { index, name, link, away } of entries) {
    if (!link || link.type !== 'worksheet') { if (link?.type === 'chartsheet' && !away) { charts += 1; say(`The sheet “${name}” holds only a chart, which was left out.`, { where: name, fix: 'In Excel, move the chart onto a sheet with cells and convert again.' }); } continue; }
    if (away) { hidden += 1; continue; }
    const xml = await partOf(zip, link.target);
    if (!xml) { say(`The sheet “${name}” is damaged and was left out.`, { where: name }); continue; }
    const parts = await linksOf(zip, link.target);
    const { rows, hiddenRows, hiddenCols, widths, heights, wide, usual: sizes } = cellsOf(xml, index);
    read.set(index, { rows, hiddenRows, hiddenCols });
    for (const l of all(one(xml, 'hyperlinks'), 'hyperlink')) {
      const to = parts.get([...l.attributes].find((a) => a.localName === 'id')?.value ?? '')?.target; const at = rangeOf(l.getAttribute('ref') ?? 'A1'); const cell = rows[at.row]?.[at.col];
      if (to && cell && /^(https?|mailto):/i.test(to)) cell.link = to;
    }
    for (const t of parts.values()) if (t.type === 'table') { const table = await partOf(zip, t.target); if (table && !styleTable(table, rows, theme, tinted, rangeOf)) say(`A table on “${name}” has a style we don’t know, so some of its colours may be missing.`, { where: name, mild: true }); }
    const skipped = applyRules(xml, rows, changes, (e) => colourIn(e, theme), rangeOf);
    if (skipped) say(`${skipped === 1 ? 'One colour rule' : `${skipped} colour rules`} on “${name}” could not be worked out, so some cells may miss a colour, bar or icon.`, { where: name, fix: 'Choose Preserve Original only if the colours are right in the comparison. Otherwise save the sheet as PDF in Excel.' });
    for (let i = 0; i < rows.length; i += 1) rows[i] ??= [];
    const pane = one(xml, 'pane'); const frozen = pane && /frozen/i.test(pane.getAttribute('state') ?? '') ? num(pane, 'ySplit') ?? 0 : 0;
    const sheet = trimmed({ name, rows, widths: Array.from({ length: widths.length }, (_, i) => widths[i] ?? wide), heights, usual: sizes, spans: all(one(xml, 'mergeCells'), 'mergeCell').map((m) => rangeOf(m.getAttribute('ref') ?? 'A1')), hiddenRows, hiddenCols });
    if (one(xml, 'sheetView')?.getAttribute('showGridLines') === '0') sheet.grid = false;
    sheet.head = titles.get(index) ?? (frozen > 0 && frozen <= 6 ? frozen : headRows(sheet.rows));
    sheet.print = printOf(xml, all(workbook, 'definedName').find((d) => d.getAttribute('name') === '_xlnm.Print_Area' && num(d, 'localSheetId') === index)?.textContent ?? '');
    sheet.print.repeat = titles.get(index);
    if ([...parts.values()].some((p) => p.type === 'vmlDrawing') && one(xml, 'legacyDrawingHF')) say(`A picture in the page header or footer of “${name}” is not included.`, { where: name, fix: 'Place the picture on the sheet itself and convert again.' });
    // Only now is everything measured that the places of pictures depend on.
    waiting.push(async () => {
      const place = ruler((c) => (hiddenCols.has(c) ? 0 : widths[c] ?? sizes.width), (r) => (hiddenRows.has(r) ? 0 : heights[r] ?? sizes.height));
      const drawings: Drawing[] = [];
      for (const p of parts.values()) if (p.type === 'drawing') drawings.push(...await readDrawings(zip, p.target, place, named, lookUp, shelf));
      if (inside.has(index)) {
        const find = await cellPictures(zip, main, shelf);
        for (const { row, col, mark } of inside.get(index)!) {
          const { picture, part, alt, problem } = await find(mark); const [w, h] = [place.left(col + 1) - place.left(col), place.top(row + 1) - place.top(row)];
          const fit = picture ? Math.min(w / picture.width, h / picture.height) : 1;
          drawings.push({ kind: 'picture', row, col, dx: picture ? (w - picture.width * fit) / 2 : 0, dy: picture ? (h - picture.height * fit) / 2 : 0, width: picture ? picture.width * fit : w, height: picture ? picture.height * fit : h, name: '', alt, part, picture, problem, inCell: true });
        }
      }
      // What lies wholly on hidden rows or columns is hidden too.
      const seen = drawings.filter((d) => d.problem || (d.width > 0.5 && d.height > 0.5));
      if (seen.length) sheet.drawings = seen;
      if (sheet.rows.length || seen.some((d) => !d.problem)) sheets.push(sheet);
    });
  }
  for (const next of waiting) await next();
  if (!sheets.length) throw new Error(hidden ? 'All the filled sheets in this workbook are hidden. Unhide them in Excel, save, and try again.' : charts ? 'This workbook holds only charts, which we can’t convert yet.' : 'This workbook is empty.');
  for (const s of sheets) for (const row of s.rows) for (const c of row) if (c) { if (!c.look?.size) c.look = { ...usual, ...c.look }; }

  if (hidden) say(`${hidden === 1 ? 'One hidden sheet was' : `${hidden} hidden sheets were`} left out.`, { mild: true, fix: 'Unhide it in Excel first if you need it.' });
  if (unsolved) say(`${unsolved === 1 ? 'One formula has' : `${unsolved} formulas have`} no saved answer, so ${unsolved === 1 ? 'its cell is' : 'their cells are'} empty. Open the file in Excel, save it, and convert it again.`);
  const book: Book = { sheets, notes: [], losses };
  losses.push(...leftOut(book));
  return { ...book, notes: losses.map((l) => l.what) };
}

/** How the sheet is meant to be printed. */
function printOf(xml: Document, area: string): PrintSetup {
  const page = one(xml, 'pageSetup'); const edge = one(xml, 'pageMargins'); const options = one(xml, 'printOptions');
  const inch = (n: string) => Math.round((num(edge, n) ?? MARGINS[n]) * 96);
  const breaks = (n: string) => all(one(xml, n), 'brk').map((b) => num(b, 'id') ?? 0).filter((v) => v > 0);
  return {
    areas: area.split(/,(?=(?:'(?:[^']|'')+'|[^'!,]+)!)/).map((a) => /!(\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?)$/.exec(a.trim())?.[1]).filter((a): a is string => Boolean(a)).map(rangeOf),
    wide: page?.getAttribute('orientation') === 'landscape' ? true : page?.getAttribute('orientation') === 'portrait' ? false : undefined,
    scale: num(page, 'scale'), fit: yes(one(xml, 'pageSetUpPr'), 'fitToPage') ? { across: num(page, 'fitToWidth') ?? 1, down: num(page, 'fitToHeight') ?? 1 } : undefined,
    paper: PAPERS[num(page, 'paperSize') ?? 0], margins: edge ? { top: inch('top'), right: inch('right'), bottom: inch('bottom'), left: inch('left') } : undefined,
    rows: breaks('rowBreaks'), cols: breaks('colBreaks'), centred: yes(options, 'horizontalCentered') || undefined, grid: yes(options, 'gridLines') || undefined,
    header: one(xml, 'oddHeader')?.textContent || undefined, footer: one(xml, 'oddFooter')?.textContent || undefined,
  };
}
