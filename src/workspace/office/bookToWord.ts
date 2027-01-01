/** Excel or CSV to a Word file with real tables that can be edited, and the pictures and charts where they were. */
import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, Footer, Header, HeadingLevel, HeightRule, HorizontalPositionRelativeFrom, ImageRun, Packer, PageNumber, PageOrientation, Paragraph, ShadingType, Tab, Table, TableCell, TableLayoutType,
  TableRow, TabStopType, TextRun, TextWrappingType, UnderlineType, VerticalAlign, VerticalPositionRelativeFrom, WidthType, type IBorderOptions, type IFloating, type ISectionOptions, type ParagraphChild,
} from 'docx';
import { MARGIN, PAPER, type PaperName } from '../paperSize';
import { bandOf, type Band } from './band';
import { cellsIn, type Book, type Cell, type Drawing, type Edge, type Look, type Loss, type Sheet } from './book';
import { NAMES, paintChart, type Chart } from './chart';
import { planSheet, sideOf, type Placed, type Strip } from './plan';
import type { Expected } from '../quality/check';
import { printOf } from '../quality/inspect';
import { usable, type Picture } from './picture';

const MOST = 40_000;
const twips = (px: number) => Math.round(px * 15);
const STYLES: Record<string, (typeof BorderStyle)[keyof typeof BorderStyle]> = { solid: BorderStyle.SINGLE, dotted: BorderStyle.DOTTED, dashed: BorderStyle.DASHED, double: BorderStyle.DOUBLE };
const borderOf = (css: string): IBorderOptions => { const [, px = '1', style = 'solid', colour = '000000'] = /^(\d)px (\w+) #(\w{6})/.exec(css) ?? []; return { style: STYLES[style] ?? BorderStyle.SINGLE, size: Number(px) * 6, color: colour }; };
const SIDES = { left: AlignmentType.LEFT, right: AlignmentType.RIGHT, center: AlignmentType.CENTER };
const LIGHT: IBorderOptions = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' }; const NONE: IBorderOptions = { style: BorderStyle.NONE, size: 0, color: 'auto' };

/** The words of a cell, one list for each line, with every piece in its own style. */
function linesOf(cell: Cell, scale: number): ParagraphChild[][] {
  const run = (text: string, look: Look) => new TextRun({
    text, bold: look.bold, italics: look.italic, strike: look.strike, color: look.colour ?? (cell.link ? '0563C1' : undefined), font: look.font ?? 'Calibri',
    size: Math.max(10, Math.round((look.size ?? 11) * scale * 2)), underline: look.underline || cell.link ? { type: UnderlineType.SINGLE } : undefined,
  });
  const lines: ParagraphChild[][] = [[]];
  for (const piece of cell.runs ?? [{ text: cell.text, look: {} }]) piece.text.split('\n').forEach((text, i) => { if (i) lines.push([]); if (text || !cell.runs) lines[lines.length - 1].push(run(text, { ...cell.look, ...piece.look })); });
  return cell.link ? lines.map((children) => [new ExternalHyperlink({ link: cell.link!, children })]) : lines;
}

/* ---- pictures and charts ---- */

type Charts = typeof import('docx/charts');
/** A live chart that opens in Word with its numbers, so it can still be changed. */
function chartRun({ ChartRun }: Charts, c: Chart, width: number, height: number, alt: string, name: string, floating?: IFloating): ParagraphChild {
  const common = { title: c.title, legend: c.legend ? { position: c.legend } : false as const, transformation: { width, height }, altText: { name, description: alt, title: c.title ?? '' }, floating };
  const axis = (title?: string) => (title ? { title } : {}); const up = { ...axis(c.up), gridlines: c.grid, minimum: c.min, maximum: c.max, ...(c.format && c.format !== 'General' ? { numberFormat: c.format } : {}) };
  const labels = (on?: boolean) => (on ? { value: true } : undefined);
  if (c.kind === 'scatter') return new ChartRun({ ...common, type: 'scatter', series: c.series.map((s) => ({ name: s.name, points: s.values.flatMap((y, i) => (y === null ? [] : [{ x: s.x?.[i] ?? i + 1, y }])), color: s.colour, markers: s.markers })), lines: c.series.some((s) => s.line) ? 'straight' : 'none', xAxis: axis(c.across), yAxis: up });
  if (c.kind === 'pie' || c.kind === 'doughnut') return new ChartRun({ ...common, type: c.kind, categories: c.categories, series: c.series.map((s) => ({ name: s.name, values: s.values.map((v) => v ?? 0), colors: s.colours })), dataLabels: c.series.some((s) => s.labels) ? { percentage: true } : undefined } as ConstructorParameters<Charts['ChartRun']>[0]);
  const mixed = new Set(c.series.map((s) => s.kind)).size > 1;
  return new ChartRun({
    ...common, type: c.kind, categories: c.categories, stacking: c.stacking, categoryAxis: axis(c.across), valueAxis: up, markers: c.series.some((s) => s.markers),
    series: c.series.map((s) => ({ name: s.name, values: s.values, color: s.colour, colors: s.colours, smooth: s.smooth, dataLabels: labels(s.labels), ...(mixed && s.kind !== 'bar' ? { type: s.kind } : {}), ...(s.second ? { axis: 'secondary' } : {}) })),
  } as ConstructorParameters<Charts['ChartRun']>[0]);
}

const pngOf = async (canvas: HTMLCanvasElement) => new Uint8Array(await (await new Promise<Blob>((ok, no) => { canvas.toBlob((b) => (b ? ok(b) : no(new Error('This browser could not draw a chart.'))), 'image/png'); })).arrayBuffer());
/** The same picture as a fresh PNG, with its cut-off edges really gone. */
const redrawn = (p: Picture) => usable(p.data, { turn: 360, crop: p.crop }).catch(() => null);
const altOf = (d: Drawing) => d.alt || (d.chart ? [NAMES[d.chart.kind], d.chart.title].filter(Boolean).join(': ') : 'Picture');

export type WordMode = 'smart' | 'editable';
export type WordMade = { blob: Blob; losses: Loss[]; /** What the file has to hold, to be looked for afterwards. */ expected: Expected[]; /** The sheet each section comes from. */ sections: string[]; tables: number };
/** `plain` names pictures and charts that didn't arrive the first time. They are drawn again and put in as ordinary PNG pictures. */
export async function bookToWord(book: Book, { paper, title, mode = 'smart', plain }: { paper: PaperName; title: string; mode?: WordMode; plain?: Set<string> }): Promise<WordMade> {
  if (book.sheets.reduce((n, s) => n + cellsIn(s), 0) > MOST) throw new Error('This has more than 40,000 filled cells, which Word can’t handle well. Save it as PDF or CSV instead.');
  const losses: Loss[] = [...(book.losses ?? [])];
  const live = book.sheets.some((s) => s.drawings?.some((d) => d.chart)) ? await import('docx/charts') : null;
  let things = 0; let here = ''; let tables = 0; const expected: Expected[] = []; const from: string[] = []; const used = new Set<string>();
  /** A picture or chart as a piece of a line, or floating beside the words. */
  const show = async (d: Drawing, width: number, height: number, floating?: IFloating): Promise<ParagraphChild | null> => {
    if (!d.chart && !d.picture) return null;
    things += 1; const base = d.name || `${d.kind === 'chart' ? 'Chart' : 'Picture'} ${things}`; let name = base; for (let n = 2; used.has(name); n += 1) name = `${base} (${n})`; used.add(name); const alt = altOf(d);
    const due: Expected = { name, where: here, kind: d.chart ? 'chart' : 'picture', width, height }; expected.push(due);
    if (d.chart) {
      try { if (plain?.has(name)) throw new Error(); return chartRun(live!, d.chart, width, height, alt, name, floating); } catch {
        losses.push({ what: 'A chart was saved as a picture, because Word can’t hold this kind as a live chart.', where: here, mild: true }); due.drawn = true;
        return new ImageRun({ type: 'png', data: await pngOf(paintChart(d.chart, d.width, d.height)), transformation: { width, height }, altText: { name, description: alt, title: '' }, floating });
      }
    }
    const again = plain?.has(name) ? await redrawn(d.picture!) : null; const { data, type, crop } = again ?? d.picture!; due.print = printOf(data); const cut = crop && { left: crop.left * 100, top: crop.top * 100, right: crop.right * 100, bottom: crop.bottom * 100 };
    return new ImageRun({ type, data, transformation: { width, height }, crop: cut, altText: { name, description: alt, title: '' }, floating });
  };

  /** What lies in one slot of the grid: pictures under or beside each other, where they were. */
  const filling = async (list: Placed[], scale: number, keepNext: boolean): Promise<Paragraph[]> => {
    const out: Paragraph[] = []; let bottom = 0;
    for (const t of [...list].sort((a, b) => a.y - b.y || a.x - b.x)) {
      const before = Math.max(0, twips((t.y - bottom) * scale)); const indent = { left: twips(t.x * scale) };
      if (t.drawing.words) { const { lines, look } = t.drawing.words; lines.forEach((text, i) => out.push(new Paragraph({ keepNext, alignment: SIDES[look.align ?? 'left'], indent, spacing: { before: i ? 0 : before, after: 0 }, shading: look.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: look.fill } : undefined, children: linesOf({ text, look }, scale)[0] }))); }
      else { const run = await show(t.drawing, t.width * scale, t.height * scale); if (run) out.push(new Paragraph({ keepNext, indent, spacing: { before, after: 0 }, children: [run] })); }
      bottom = Math.max(bottom, t.y + t.height);
    }
    return out;
  };

  const tableOf = async (strip: Strip, from: number, to: number, [first, last]: [number, number], sheet: Sheet, framed: boolean) => {
    const plain = framed || sheet.grid === false; const widths = strip.widths.slice(first, last + 1); const { scale } = strip;
    // Word repeats headings only when nothing in them reaches into the rows below.
    const crossing = strip.rows.slice(0, strip.head).some((slots, r) => slots.some((s) => r + s.rows > strip.head)); const head = from === 0 && !crossing ? strip.head : 0;
    const rows: TableRow[] = [];
    for (let r = from; r <= to; r += 1) {
      const slots = strip.rows[r].filter((s) => s.col <= last && s.col + s.cols > first); if (!slots.length) continue;
      const height = strip.heights[r]; const gap = height ? 0 : undefined; const keepNext = strip.keep[r] || undefined;
      const children: TableCell[] = [];
      for (const { cell, cols, rows: down, col, things: on } of slots) {
        const start = Math.max(col, first); const over = Math.min(col + cols, last + 1) - start;
        const lines = !plain && strip.table[r] && start < strip.used ? LIGHT : NONE;
        const own = cell?.look?.edges ? Object.fromEntries((Object.entries(cell.look.edges) as Array<[Edge, string]>).map(([side, css]) => [side, borderOf(css)])) : undefined;
        children.push(new TableCell({
          columnSpan: over > 1 ? over : undefined, rowSpan: down > 1 ? Math.min(down, to - r + 1) : undefined,
          width: { size: twips(strip.widths.slice(start, start + over).reduce((a, b) => a + b, 0) * scale), type: WidthType.DXA },
          margins: on ? { left: 0, right: 0, top: 0, bottom: 0 } : { left: Math.round(70 * scale), right: Math.round(70 * scale), top: gap ?? 30, bottom: gap ?? 20 },
          verticalAlign: on ? VerticalAlign.TOP : { top: VerticalAlign.TOP, middle: VerticalAlign.CENTER, bottom: VerticalAlign.BOTTOM }[cell?.look?.high ?? 'bottom'],
          shading: cell?.look?.fill && cell.look.fill !== 'FFFFFF' ? { type: ShadingType.CLEAR, color: 'auto', fill: cell.look.fill } : undefined,
          borders: lines === LIGHT ? { top: LIGHT, bottom: LIGHT, left: LIGHT, right: LIGHT, ...own } : own,
          children: on ? await filling(on, scale, Boolean(keepNext)) : cell?.text ? linesOf(cell, scale).map((runs) => new Paragraph({ keepNext, alignment: SIDES[sideOf(cell)], spacing: { before: 0, after: 0 }, children: runs }))
            : [new Paragraph({ keepNext, spacing: { before: 0, after: 0 }, children: [new TextRun({ text: '', size: Math.max(10, Math.round(22 * scale)) })] })],
        }));
      }
      rows.push(new TableRow({ tableHeader: r < head, cantSplit: true, height: height ? { value: twips(height * scale), rule: HeightRule.ATLEAST } : undefined, children }));
    }
    tables += 1;
    return new Table({
      layout: TableLayoutType.FIXED, columnWidths: widths.map((v) => twips(v * scale)), width: { size: twips(widths.reduce((a, b) => a + b, 0) * scale), type: WidthType.DXA },
      borders: { top: NONE, bottom: NONE, left: NONE, right: NONE, insideHorizontal: NONE, insideVertical: NONE }, rows,
    });
  };
  const gapOf = (px: number) => new Paragraph({ spacing: { before: 0, after: 0, line: Math.max(20, twips(px)), lineRule: 'exact' }, children: [] });

  /**
   * Words on their own become headings and paragraphs, tables become separate tables, and pictures float where
   * they were, so each can be moved and changed by itself.
   */
  const flow = async (strip: Strip, sheet: Sheet, framed: boolean, loose: Drawing[]): Promise<Array<Paragraph | Table>> => {
    const out: Array<Paragraph | Table> = []; const { scale, rows, heights } = strip;
    const tall = (r: number) => heights[r] ?? 20; const usual = Math.max(11, ...[sheet.rows.flat().map((c) => c?.look?.size ?? 11)].map((l) => l.sort((a, b) => a - b)[Math.floor(l.length / 2)] ?? 11));
    const lines = sheet.rows.map((_, i) => i).filter((i) => !sheet.hiddenRows?.has(i)); const topOf = (r: number) => lines.slice(0, Math.max(0, lines.findIndex((l) => l >= r) < 0 ? lines.length : lines.findIndex((l) => l >= r))).reduce((n, _, i) => n + tall(i), 0);
    const leftOf = (d: Drawing) => strip.widths.slice(0, Math.min(d.col, strip.widths.length)).reduce((a, b) => a + b, 0) + Math.max(0, d.col - strip.widths.length) * (sheet.usual?.width ?? 64) + d.dx;
    type Block = { table: boolean; from: number; to: number; top: number; bottom: number; things: Drawing[] };
    const blocks: Block[] = []; let y = 0;
    rows.forEach((slots, r) => {
      const words = slots.some((s) => s.cell?.text || s.things || (strip.table[r] && s.cell?.look?.fill)); const last = blocks[blocks.length - 1];
      if (words) { if (last?.table && strip.table[r] && last.to === r - 1) { last.to = r; last.bottom = y + tall(r); } else blocks.push({ table: strip.table[r], from: r, to: r, top: y, bottom: y + tall(r), things: [] }); }
      y += tall(r);
    });
    // Each picture goes with the words it starts beside. One that lies beside a table goes just before or after it.
    for (const d of [...loose].sort((a, b) => a.row - b.row || a.col - b.col)) {
      const top = topOf(d.row) + d.dy; const bottom = top + d.height; const table = blocks.find((b) => b.table && b.top < bottom - 4 && b.bottom > top + 4);
      const host = blocks.filter((b) => !b.table && b.top <= top + 4 && !blocks.some((t) => t.table && t.top >= b.top && t.top < top)).pop();
      if (host && !table && d.kind !== 'words') { host.things.push(d); continue; }
      const at = blocks.findIndex((b) => (table ? (top <= table.top + 4 && d.kind === 'picture' ? b === table : b.top >= table.bottom) : b.top >= top)); blocks.splice(at < 0 ? blocks.length : at, 0, { table: false, from: -1, to: -1, top, bottom, things: [d] });
    }
    let end = 0;
    for (const b of blocks) {
      const space = Math.max(0, Math.min(400, b.top - end)) * scale;
      if (b.from < 0) {
        out.push(...await filling(b.things.map((d) => { const x = Math.min(leftOf(d), Math.max(0, (strip.wide ? PAPER[paper][1] : PAPER[paper][0]) - 2 * MARGIN - d.width * scale) / scale); return { drawing: d, x, y: space / scale, width: d.width, height: d.height }; }), scale, false));
      } else if (b.table) {
        if (space || out[out.length - 1] instanceof Table) out.push(gapOf(Math.max(4, space)));
        const used = rows.slice(b.from, b.to + 1).flat().filter((s) => s.cell?.text || s.things || s.cell?.look?.fill || s.cell?.look?.edges);
        out.push(await tableOf(strip, b.from, b.to, [Math.min(...used.map((s) => s.col)), Math.min(strip.used - 1, Math.max(...used.map((s) => (s.cell?.text && s.rows === 1 && !sheet.spans?.length ? s.col : s.col + s.cols - 1))))], sheet, framed));
      } else {
        const slots = rows[b.from].filter((s) => s.cell?.text);
        for (const [n, s] of slots.entries()) {
          const cell = s.cell!; const look = cell.look ?? {}; const left = strip.widths.slice(0, s.col).reduce((a, w) => a + w, 0) * scale; const heading = cell.text.length < 90 && !cell.text.includes('\n') && ((look.size ?? 11) >= usual * 1.25 || (look.bold && b.from < 3)) && !cell.link;
          const floats: ParagraphChild[] = [];
          if (!n) for (const d of b.things) {
            const run = await show(d, d.width * scale, d.height * scale, {
              horizontalPosition: { relative: HorizontalPositionRelativeFrom.COLUMN, offset: Math.round(leftOf(d) * scale * 9525) }, verticalPosition: { relative: VerticalPositionRelativeFrom.PARAGRAPH, offset: Math.round(Math.max(0, topOf(d.row) + d.dy - b.top) * scale * 9525) },
              wrap: { type: TextWrappingType.SQUARE }, allowOverlap: false, margins: { left: 76200, right: 76200, top: 0, bottom: 0 }, layoutInCell: true,
            });
            if (run) floats.push(run);
          }
          linesOf(cell, scale).forEach((runs, i) => out.push(new Paragraph({
            heading: heading ? (b.from < 2 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2) : undefined, alignment: SIDES[sideOf(cell)], indent: { left: sideOf(cell) === 'left' ? twips(left) : 0 }, spacing: { before: i || n ? 0 : twips(space), after: 0 },
            shading: look.fill && look.fill !== 'FFFFFF' ? { type: ShadingType.CLEAR, color: 'auto', fill: look.fill } : undefined, children: [...(i ? [] : floats), ...runs],
          })));
        }
      }
      // What follows starts below the pictures, as it did.
      const floor = b.from >= 0 ? Math.max(0, ...b.things.map((d) => topOf(d.row) + d.dy + d.height + 8)) : 0; const next = blocks[blocks.indexOf(b) + 1];
      end = b.bottom; if (floor > end && (!next || next.top < floor)) { out.push(gapOf((floor - end) * scale)); end = Math.max(end, next ? next.top : floor); }
    }
    return out;
  };

  const sections: ISectionOptions[] = [];
  let cut = false;
  for (const sheet of book.sheets) {
    here = sheet.name; const framed = sheet.rows.some((r) => r.some((c) => c?.look?.edges));
    const { strips, losses: moved, placed } = planSheet(sheet, paper, { drawings: mode === 'smart' ? 'all' : 'inside' });
    losses.push(...moved); cut ||= strips.length > 1;
    const bands = { header: bandOf(sheet.print?.header, { file: title, sheet: sheet.name }), footer: bandOf(sheet.print?.footer, { file: title, sheet: sheet.name }) };
    for (const [n, strip] of strips.entries()) {
      from.push(sheet.name);
      const [w, h] = PAPER[paper]; const room = (strip.wide ? h : w) - 2 * MARGIN;
      const name = strips.length > 1 ? `${sheet.name} (part ${n + 1} of ${strips.length})` : sheet.name;
      sections.push({
        properties: { page: { size: { width: twips(w), height: twips(h), orientation: strip.wide ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT }, margin: { top: twips(MARGIN), bottom: twips(MARGIN), left: twips(MARGIN), right: twips(MARGIN), header: twips(20), footer: twips(20) } } },
        headers: { default: new Header({ children: bands.header ? [lineOf(bands.header, room)] : [] }) }, footers: { default: new Footer({ children: bands.footer ? [lineOf(bands.footer, room)] : [] }) },
        children: [
          ...(book.sheets.length > 1 || strips.length > 1 ? [new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { after: 120 }, children: [new TextRun({ text: name, bold: true, color: '000000', font: 'Calibri', size: 26 })] })] : []),
          ...(mode === 'smart' ? [await tableOf(strip, 0, strip.rows.length - 1, [0, strip.widths.length - 1], sheet, framed)] : await flow(strip, sheet, framed, n ? [] : (sheet.drawings ?? []).filter((d) => !d.problem && !placed.has(d)))),
          new Paragraph({ spacing: { before: 0, after: 0, line: 20, lineRule: 'exact' }, children: [] }),
        ],
      });
    }
  }
  if (!sections.some((s) => s.headers?.default && book.sheets.some((b) => b.print?.header || b.print?.footer))) for (const s of sections as Array<{ headers?: unknown; footers?: unknown }>) { delete s.headers; delete s.footers; }
  const away = book.sheets.filter((s) => s.hiddenCols?.size || s.hiddenRows?.size);
  if (away.length) losses.push({ what: 'Hidden rows and columns were left out.', where: away.map((s) => s.name).join(', '), mild: true });
  if (cut) losses.push({ what: 'The sheet is too wide for one page, so it was cut into parts. The first column is repeated in each.', mild: true });
  const doc = new Document({ title, styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } }, sections });
  return { blob: await Packer.toBlob(doc), losses, expected, sections: from, tables };
}

/** A page line with something on the left, in the middle and on the right. */
function lineOf(band: Band, room: number): Paragraph {
  const pieces = (side: keyof Band) => band[side].map((p) => ('page' in p ? new TextRun({ size: 18, children: [p.page === 'number' ? PageNumber.CURRENT : PageNumber.TOTAL_PAGES] }) : new TextRun({ size: 18, text: p.text.replace(/\n/g, ' ') })));
  const tab = () => new TextRun({ size: 18, children: [new Tab()] });
  return new Paragraph({ spacing: { before: 0, after: 0 }, tabStops: [{ type: TabStopType.CENTER, position: twips(room / 2) }, { type: TabStopType.RIGHT, position: twips(room) }], children: [...pieces('left'), tab(), ...pieces('center'), tab(), ...pieces('right')] });
}
