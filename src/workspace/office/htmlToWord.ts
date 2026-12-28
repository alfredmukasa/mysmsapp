/** Makes an editable Word file of a letter that the browser has laid out: paragraphs, lists, links, pictures and tables. */
import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, ImageRun, LevelFormat, Packer, Paragraph, ShadingType, Table, TableCell, TableLayoutType, TableRow, TextRun, UnderlineType, WidthType,
  type IParagraphOptions, type ParagraphChild,
} from 'docx';
import { MARGIN, PAPER, type PaperName } from '../paperSize';
import { numbersOf } from './mailPage';

const twips = (px: number) => Math.round(px * 15);
type Block = Paragraph | Table;
type Place = { left: number; list?: { ordered: boolean; level: number; instance: number; reference?: string }; quote?: boolean };

const hexOf = (css: string) => { const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(css); return !m || m[4] === '0' ? undefined : [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('').toUpperCase(); };
const fontOf = (css: string) => { const first = css.split(',')[0].trim().replace(/^["']|["']$/g, ''); return /^(sans-serif|system-ui|-apple-system|blinkmacsystemfont|ui-sans-serif)$/i.test(first) ? 'Arial' : /^(serif|ui-serif)$/i.test(first) ? 'Times New Roman' : /^(monospace|ui-monospace)$/i.test(first) ? 'Courier New' : first || 'Calibri'; };
const isBlock = (e: Element) => !/^(inline|inline-block|inline-flex|inline-table|contents|none)/.test(getComputedStyle(e).display);

/** A table that holds facts, not one that only puts things side by side. */
function holdsFacts(t: HTMLTableElement): boolean {
  const rows = [...t.rows].filter((r) => r.cells.length);
  if (rows.length < 2 || t.querySelector('table') || rows.filter((r) => r.cells.length > 1).length < rows.length / 2) return false;
  const cells = rows.flatMap((r) => [...r.cells]);
  return Boolean(t.querySelector('th')) || Number(t.getAttribute('border')) > 0 || cells.filter((c) => { const s = getComputedStyle(c); return parseFloat(s.borderBottomWidth) > 0 && s.borderBottomStyle !== 'none'; }).length > cells.length / 2;
}

class Writer {
  private lists = 0;
  /** Lists that don't start at 1, or count with other signs. */
  readonly counts: Array<{ reference: string; level: number; start: number; format: (typeof LevelFormat)[keyof typeof LevelFormat] }> = [];
  constructor(private widest: number) {}

  private async picture(img: HTMLImageElement): Promise<ParagraphChild | null> {
    if (!img.naturalWidth) return null;
    const box = img.getBoundingClientRect(); const w = Math.min(box.width || img.naturalWidth, this.widest); const h = (w / (box.width || img.naturalWidth)) * (box.height || img.naturalHeight);
    if (w < 2 || h < 2) return null;
    let data = await (await fetch(img.src)).arrayBuffer(); const b = new Uint8Array(data);
    let type: 'jpg' | 'png' = b[0] === 0xff ? 'jpg' : 'png';
    if (b[0] !== 0xff && b[0] !== 0x89) {
      const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight }); c.getContext('2d')!.drawImage(img, 0, 0);
      data = await (await fetch(c.toDataURL('image/png'))).arrayBuffer(); type = 'png';
    }
    return new ImageRun({ type, data, transformation: { width: Math.round(w), height: Math.round(h) } });
  }

  /** Words, links and pictures that follow each other on a line. */
  private async inline(node: Node, into: ParagraphChild[], state: { space: boolean }, link = ''): Promise<void> {
    if (node instanceof HTMLBRElement) { into.push(new TextRun({ break: 1 })); state.space = true; return; }
    if (node instanceof HTMLImageElement) { const p = await this.picture(node); if (p) { into.push(p); state.space = false; } return; }
    if (node instanceof HTMLElement) {
      const to = node instanceof HTMLAnchorElement && /^(https?|mailto):/i.test(node.getAttribute('href') ?? '') ? node.getAttribute('href')! : '';
      if (!to || link) { for (const c of [...node.childNodes]) await this.inline(c, into, state, link); return; }
      const own: ParagraphChild[] = [];
      for (const c of [...node.childNodes]) await this.inline(c, own, state, to);
      if (own.length) into.push(new ExternalHyperlink({ link: to, children: own }));
      return;
    }
    if (!(node instanceof Text) || !node.parentElement) return;
    const cs = getComputedStyle(node.parentElement);
    const keeps = /^pre/.test(cs.whiteSpace) || /preserve/.test(cs.whiteSpace);
    let text = node.data.replace(/\u00AD/g, '');
    if (!keeps) { text = text.replace(/[ \t\r\n\f]+/g, ' '); if (state.space) text = text.replace(/^ /, ''); }
    if (!text) return;
    state.space = !keeps && text.endsWith(' ');
    let [underline, strike] = [false, false];
    for (let e: Element | null = node.parentElement; e && !isBlock(e); e = e.parentElement) { const line = getComputedStyle(e).textDecorationLine; underline ||= line.includes('underline'); strike ||= line.includes('line-through'); }
    const back = isBlock(node.parentElement) ? undefined : hexOf(cs.backgroundColor);
    text.split('\n').forEach((line, i) => into.push(new TextRun({
      text: cs.textTransform === 'uppercase' ? line.toUpperCase() : line, break: i ? 1 : undefined, bold: Number(cs.fontWeight) >= 600, italics: cs.fontStyle !== 'normal', strike,
      underline: underline ? { type: UnderlineType.SINGLE } : undefined, color: hexOf(cs.color) ?? '000000', font: fontOf(cs.fontFamily), size: Math.max(8, Math.round(parseFloat(cs.fontSize) * 1.5)),
      superScript: cs.verticalAlign === 'super' || undefined, subScript: cs.verticalAlign === 'sub' || undefined, shading: back && back !== 'FFFFFF' ? { type: ShadingType.CLEAR, color: 'auto', fill: back } : undefined,
    })));
  }

  private paragraph(el: HTMLElement, children: ParagraphChild[], place: Place, edge: { first: boolean; last: boolean }): Paragraph {
    const cs = getComputedStyle(el); const heading = /^h([1-6])$/.exec(el.localName)?.[1];
    const space = (v: string) => Math.min(480, Math.max(0, twips(parseFloat(v) || 0)));
    const options: IParagraphOptions = {
      children, alignment: /center/.test(cs.textAlign) ? AlignmentType.CENTER : /right|end/.test(cs.textAlign) ? AlignmentType.RIGHT : cs.textAlign === 'justify' ? AlignmentType.JUSTIFIED : undefined,
      heading: heading ? [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6][Number(heading) - 1] : undefined,
      spacing: { before: edge.first ? space(cs.marginTop) : 0, after: edge.last ? space(cs.marginBottom) : 0 }, bidirectional: cs.direction === 'rtl' || undefined,
      indent: place.left && !place.list ? { left: twips(place.left) } : undefined,
      numbering: place.list ? { reference: place.list.reference ?? (place.list.ordered ? 'numbers' : 'dots'), level: Math.min(place.list.level, 5), instance: place.list.instance } : undefined,
      border: place.quote ? { left: { style: BorderStyle.SINGLE, size: 12, color: 'CCCCCC', space: 8 } } : undefined,
    };
    return new Paragraph(options);
  }

  async table(t: HTMLTableElement, place: Place): Promise<Table> {
    const wide = Math.min(this.widest - place.left, t.getBoundingClientRect().width);
    const rows: TableRow[] = [];
    for (const r of t.rows) {
      const cells: TableCell[] = [];
      for (const c of r.cells) {
        const cs = getComputedStyle(c); const inside = await this.blocks(c, { left: 0 });
        const fill = hexOf(cs.backgroundColor) ?? hexOf(getComputedStyle(r).backgroundColor);
        cells.push(new TableCell({ columnSpan: c.colSpan > 1 ? c.colSpan : undefined, rowSpan: c.rowSpan > 1 ? c.rowSpan : undefined, width: { size: twips(c.getBoundingClientRect().width), type: WidthType.DXA }, margins: { left: 80, right: 80, top: 30, bottom: 30 }, shading: fill && fill !== 'FFFFFF' ? { type: ShadingType.CLEAR, color: 'auto', fill } : undefined, children: inside.length ? inside : [new Paragraph({})] }));
      }
      if (cells.length) rows.push(new TableRow({ children: cells, cantSplit: true, tableHeader: r.parentElement?.localName === 'thead' || undefined }));
    }
    const line = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' };
    return new Table({ rows, layout: TableLayoutType.AUTOFIT, width: { size: twips(wide), type: WidthType.DXA }, indent: place.left ? { size: twips(place.left), type: WidthType.DXA } : undefined, borders: { top: line, bottom: line, left: line, right: line, insideHorizontal: line, insideVertical: line } });
  }

  async blocks(el: HTMLElement, place: Place): Promise<Block[]> {
    const out: Block[] = []; let line: ParagraphChild[] = []; let state = { space: true }; let here = place; let first = true;
    const flush = (last: boolean) => {
      if (line.length) { out.push(this.paragraph(el, line, here, { first, last })); first = false; if (here.list) here = { ...here, list: undefined, left: 24 * (here.list.level + 1) }; }
      line = []; state = { space: true };
    };
    // Parts inside a link or a span can be blocks too.
    const visit = async (node: Node): Promise<void> => {
      if (!(node instanceof HTMLElement)) { await this.inline(node, line, state); return; }
      if (getComputedStyle(node).display === 'none') return;
      if (!isBlock(node) && !(node.localName !== 'a' && [...node.querySelectorAll('*')].some(isBlock))) { await this.inline(node, line, state); return; }
      if (!isBlock(node)) { for (const c of [...node.childNodes]) await visit(c); return; }
      flush(false);
      if (node instanceof HTMLHRElement) { out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'BFBFBF', space: 1 } }, spacing: { after: 120 } })); return; }
      if (node instanceof HTMLTableElement) {
        if (holdsFacts(node)) { out.push(await this.table(node, here), new Paragraph({ spacing: { before: 0, after: 0 } })); return; }
        for (const row of node.rows) for (const cell of row.cells) out.push(...(await this.blocks(cell, here)));
        return;
      }
      if (/^[uo]l$/.test(node.localName)) {
        const level = place.list ? place.list.level + 1 : Math.round(here.left / 24) && el.localName === 'li' ? Math.round(here.left / 24) : 0; this.lists += 1; let instance = this.lists;
        const ordered = node.localName === 'ol'; const numbers = numbersOf(node); let next = 1; let reference: string | undefined;
        const kind = ordered && node.firstElementChild ? getComputedStyle(node.firstElementChild).listStyleType : '';
        const format = /^lower-(alpha|latin)$/.test(kind) ? LevelFormat.LOWER_LETTER : /^upper-(alpha|latin)$/.test(kind) ? LevelFormat.UPPER_LETTER : kind === 'lower-roman' ? LevelFormat.LOWER_ROMAN : kind === 'upper-roman' ? LevelFormat.UPPER_ROMAN : LevelFormat.DECIMAL;
        for (const li of [...node.children] as HTMLElement[]) {
          const n = numbers.get(li);
          // The numbers of a contract have to stay the numbers the writer gave.
          if (ordered && n !== undefined && n >= 0 && (n !== next || (!reference && format !== LevelFormat.DECIMAL) || (!reference && level > 0))) {
            this.lists += 1; instance = this.lists; reference = `count-${this.counts.length}`; this.counts.push({ reference, level: Math.min(level, 5), start: n, format });
          }
          if (n !== undefined) next = n + 1;
          out.push(...(await this.blocks(li, li.localName === 'li' ? { left: here.left, list: { ordered, level, instance, reference } } : here)));
        }
        return;
      }
      const quote = node.localName === 'blockquote';
      out.push(...(await this.blocks(node, quote ? { left: here.left + 18, quote: true } : here.list ? here : { ...here })));
      if (here.list) here = { ...here, list: undefined, left: 24 * (here.list.level + 1) };
    };
    for (const node of [...el.childNodes]) await visit(node);
    // An empty line written as an empty paragraph stays an empty line.
    if (!line.length && !out.length && el.localName === 'p') out.push(new Paragraph({}));
    flush(true);
    return out;
  }
}

export async function wordFrom({ title, heading, lines, body, paper, width }: { title: string; heading: string; lines: Array<[string, string]>; body: HTMLElement; paper: PaperName; width: number }): Promise<Blob> {
  const writer = new Writer(width);
  const said = (text: string, more = {}) => new TextRun({ text, font: 'Calibri', size: 21, ...more });
  const top: Paragraph[] = [
    new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { after: 140 }, children: [said(heading, { bold: true, size: 33, color: '000000' })] }),
    ...lines.map(([label, value], i) => new Paragraph({ indent: { left: 1440, hanging: 1440 }, tabStops: [{ type: 'left', position: 1440 }], spacing: { before: 0, after: i === lines.length - 1 ? 200 : 20 }, border: i === lines.length - 1 ? { bottom: { style: BorderStyle.SINGLE, size: 6, color: '999999', space: 8 } } : undefined, children: [said(label, { color: '666666' }), said(`\t${value}`)] })),
  ];
  const levels = (ordered: boolean) => Array.from({ length: 6 }, (_, level) => ({ level, format: ordered ? [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][level % 3] : LevelFormat.BULLET, text: ordered ? `%${level + 1}.` : ['•', '◦', '▪'][level % 3], alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360 * (level + 1) + 180, hanging: 300 } } } }));
  const content = await writer.blocks(body, { left: 0 });
  const [w, h] = PAPER[paper];
  const doc = new Document({
    title, styles: { default: { document: { run: { font: 'Calibri', size: 21 } } } }, numbering: { config: [{ reference: 'dots', levels: levels(false) }, { reference: 'numbers', levels: levels(true) }, ...writer.counts.map((c) => ({ reference: c.reference, levels: levels(true).map((l) => (l.level === c.level ? { ...l, start: c.start, format: c.format } : l)) }))] },
    sections: [{ properties: { page: { size: { width: twips(w), height: twips(h) }, margin: { top: twips(MARGIN), bottom: twips(MARGIN), left: twips(MARGIN), right: twips(MARGIN) } } }, children: [...top, ...content] }],
  });
  return Packer.toBlob(doc);
}
