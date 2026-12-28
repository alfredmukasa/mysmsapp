/** Excel or CSV to a Word file with real tables that can be edited. */
import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, Packer, PageOrientation, Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, UnderlineType,
  VerticalAlign, WidthType, type IBorderOptions, type ISectionOptions,
} from 'docx';
import { MARGIN, PAPER, type PaperName } from '../paperSize';
import { cellsIn, type Book, type Cell, type Edge } from './book';
import { planSheet, sideOf } from './plan';

const MOST = 40_000;
const twips = (px: number) => Math.round(px * 15);
const STYLES: Record<string, (typeof BorderStyle)[keyof typeof BorderStyle]> = { solid: BorderStyle.SINGLE, dotted: BorderStyle.DOTTED, dashed: BorderStyle.DASHED, double: BorderStyle.DOUBLE };
const borderOf = (css: string): IBorderOptions => { const [, px = '1', style = 'solid', colour = '000000'] = /^(\d)px (\w+) #(\w{6})/.exec(css) ?? []; return { style: STYLES[style] ?? BorderStyle.SINGLE, size: Number(px) * 6, color: colour }; };

function wordsOf(cell: Cell, scale: number): Paragraph[] {
  const look = cell.look ?? {};
  const runs = (text: string) => new TextRun({
    text, bold: look.bold, italics: look.italic, strike: look.strike, color: look.colour ?? (cell.link ? '0563C1' : undefined), font: look.font ?? 'Calibri',
    size: Math.max(10, Math.round((look.size ?? 11) * scale * 2)), underline: look.underline || cell.link ? { type: UnderlineType.SINGLE } : undefined,
  });
  const alignment = { left: AlignmentType.LEFT, right: AlignmentType.RIGHT, center: AlignmentType.CENTER }[sideOf(cell)];
  return cell.text.split('\n').map((line) => new Paragraph({ alignment, spacing: { before: 0, after: 0 }, children: cell.link ? [new ExternalHyperlink({ link: cell.link, children: [runs(line)] })] : [runs(line)] }));
}

export async function bookToWord(book: Book, { paper, title }: { paper: PaperName; title: string }): Promise<{ blob: Blob; notes: string[] }> {
  if (book.sheets.reduce((n, s) => n + cellsIn(s), 0) > MOST) throw new Error('This has more than 40,000 filled cells, which Word can’t handle well. Save it as PDF or CSV instead.');
  const notes = [...book.notes];
  const sections: ISectionOptions[] = [];
  let cut = false;
  for (const sheet of book.sheets) {
    const framed = sheet.rows.some((r) => r.some((c) => c?.look?.edges));
    const strips = planSheet(sheet, paper);
    cut ||= strips.length > 1;
    strips.forEach((strip, n) => {
      const [w, h] = PAPER[paper];
      const line: IBorderOptions = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' }; const none: IBorderOptions = { style: BorderStyle.NONE, size: 0, color: 'auto' };
      const around = framed ? none : line;
      const rows = strip.rows.map((slots, r) => new TableRow({
        tableHeader: r < strip.head, cantSplit: true,
        children: slots.map(({ cell, cols, rows: down, col }) => new TableCell({
          columnSpan: cols > 1 ? cols : undefined, rowSpan: down > 1 ? down : undefined,
          width: { size: twips(strip.widths.slice(col, col + cols).reduce((a, b) => a + b, 0) * strip.scale), type: WidthType.DXA },
          margins: { left: Math.round(70 * strip.scale), right: Math.round(70 * strip.scale), top: 30, bottom: 20 },
          verticalAlign: { top: VerticalAlign.TOP, middle: VerticalAlign.CENTER, bottom: VerticalAlign.BOTTOM }[cell?.look?.high ?? 'bottom'],
          shading: cell?.look?.fill && cell.look.fill !== 'FFFFFF' ? { type: ShadingType.CLEAR, color: 'auto', fill: cell.look.fill } : undefined,
          borders: cell?.look?.edges ? Object.fromEntries((Object.entries(cell.look.edges) as Array<[Edge, string]>).map(([side, css]) => [side, borderOf(css)])) : undefined,
          children: cell?.text ? wordsOf(cell, strip.scale) : [new Paragraph({ spacing: { before: 0, after: 0 }, children: [new TextRun({ text: '', size: Math.max(10, Math.round(22 * strip.scale)) })] })],
        })),
      })).filter((_, i) => strip.rows[i].length);
      const name = strips.length > 1 ? `${sheet.name} (part ${n + 1} of ${strips.length})` : sheet.name;
      sections.push({
        properties: { page: { size: { width: twips(w), height: twips(h), orientation: strip.wide ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT }, margin: { top: twips(MARGIN), bottom: twips(MARGIN), left: twips(MARGIN), right: twips(MARGIN) } } },
        children: [
          ...(book.sheets.length > 1 || strips.length > 1 ? [new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { after: 120 }, children: [new TextRun({ text: name, bold: true, color: '000000', font: 'Calibri', size: 26 })] })] : []),
          new Table({
            layout: TableLayoutType.FIXED, columnWidths: strip.widths.map((v) => twips(v * strip.scale)), width: { size: twips(strip.widths.reduce((a, b) => a + b, 0) * strip.scale), type: WidthType.DXA },
            borders: { top: around, bottom: around, left: around, right: around, insideHorizontal: around, insideVertical: around }, rows,
          }),
          new Paragraph({ spacing: { before: 0, after: 0 }, children: [] }),
        ],
      });
    });
  }
  if (book.sheets.some((s) => s.hiddenCols?.size || s.hiddenRows?.size)) notes.push('Hidden rows and columns were left out.');
  if (cut) notes.push('The sheet is too wide for one page, so it was cut into parts. The first column is repeated in each.');
  const doc = new Document({ title, styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } }, sections });
  return { blob: await Packer.toBlob(doc), notes };
}
