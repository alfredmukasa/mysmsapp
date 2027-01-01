/** PDF to a real Word file, made on the person's own device: headings, tables, lists, pictures and links. */
import {
  AlignmentType, BorderStyle, Column, ColumnBreak, LeaderType, HorizontalPositionRelativeFrom, SectionType, TextWrappingSide, TextWrappingType, VerticalAlignTable, VerticalPositionRelativeFrom, Document, ExternalHyperlink, Footer, Header, HeadingLevel, ImageRun, LevelFormat, LineRuleType, Packer, PageNumber, PageOrientation,
  Paragraph, ShadingType, TabStopType, Table as WordTable, TableCell, TableLayoutType, TableRow, TextRun, UnderlineType, WidthType, type IFloating, type IParagraphOptions, type ISectionOptions, type ParagraphChild,
} from 'docx';
import type { Loss } from '../office/book';
import { usable } from '../office/picture';
import type { Expected } from '../quality/check';
import { printOf } from '../quality/inspect';
import { MARKER, readLayout, segments, words, type Band, type Cell, type Line, type PageLayout, type Picture, type Run, type Table, type TextBlock } from './layout';
import { readPdf } from './pdfjs';

const twip = (pt: number) => Math.round(pt * 20);
type Para = { /** In the header or footer: it may reach further out than the text of the page. */ loose?: boolean; lines: Line[]; left: number; right: number; bounds: { left: number; right: number }; marker?: string; /** Only an ordinary space after the marker. */ close?: boolean; textX: number; gap: number; lead: number; after?: number; /** Pictures that stand beside or behind it. */ floats?: Picture[]; col?: { band: Band; index: number } };
/** Holds pictures on a page that has no words to hold them. */
type Hook = { hook: Picture[] };
const same = (a: Run, b: Run) => a.font === b.font && a.size === b.size && a.bold === b.bold && a.italic === b.italic && a.colour === b.colour && a.link === b.link && a.underline === b.underline && a.strike === b.strike && a.raised === b.raised && a.on === b.on && a.marked === b.marked;
/** Dots or a line that fill the space up to something, as in a contents page or “Name: ______”. */
const FILL = /(?:[.·…]\s?){6,}|_{5,}/;
const markerOf = (l: Line): { text: string; textX: number; close: boolean } | null => {
  const first = l.runs[0]; const second = l.runs[1];
  if (!first) return null;
  if (second && MARKER.test(first.text.trim()) && second.x - first.right > first.size * 0.2) return { text: first.text.trim(), textX: second.x, close: second.x - first.right < first.size * 0.35 };
  const m = /^(\S+)\s+\S/.exec(first.text);
  if (m && MARKER.test(m[1]) && !/^[a-zA-Z]\.$/.test(m[1])) return { text: m[1], textX: first.x + (first.right - first.x) * ((m[1].length + 1) / first.text.length), close: true };
  return null;
};
const middle = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;

/** Lines into paragraphs, by spacing, indents and where a line stops short. */
function paragraphs(lines: Line[], bounds: { left: number; right: number }, beside: Picture[] = []): Para[] {
  /** Where a line has to stop: at the edge, or at the picture beside it. */
  const end = (l: Line) => Math.min(bounds.right, ...beside.filter((p) => p.x >= l.right - 2 && p.top < l.bottom && p.bottom > l.top).map((p) => p.x - 6));
  const begin = (l: Line) => Math.max(bounds.left, ...beside.filter((p) => p.right <= l.x + 2 && p.top < l.bottom && p.bottom > l.top).map((p) => p.right));
  const steps = lines.slice(1).map((l, i) => (l.base - lines[i].base) / l.size).filter((v) => v > 0.7 && v < 2.2);
  const usual = steps.length ? Math.min(middle(steps), 1.7) : 1.2;
  const out: Para[] = [];
  for (const l of lines) {
    const p = out[out.length - 1]; const prev = p?.lines[p.lines.length - 1];
    const mark = markerOf(l);
    const fills = (x: Line) => x.runs.some((r) => FILL.test(r.text));
    let fresh = !p || !prev || Boolean(mark) || fills(l) || fills(prev);
    if (p && prev && !fresh) {
      const step = (l.base - prev.base) / l.size;
      const first = (l.runs[0].right - l.runs[0].x) * ((l.runs[0].text.split(' ')[0].length + 1) / Math.max(1, l.runs[0].text.length));
      fresh = Math.abs(l.size - prev.size) > 0.8 || step > usual * 1.22 || step <= 0
        || prev.right + first + l.size * 0.3 < end(prev) - l.size * 0.4 // there was room for the next word, so the writer pressed Enter
        || l.runs.every((r) => r.bold) !== prev.runs.every((r) => r.bold)
        || (Math.abs(begin(l) - begin(prev)) < 1 && Math.abs(l.x - prev.x) > 1.5 && Math.min(l.x, prev.x) - bounds.left > (bounds.right - bounds.left) * 0.25) // lines set to the right, each on its own
        || (Math.abs(begin(l) - begin(prev)) < 1 && (prev.x - l.x > l.size * 6 || l.x - p.textX > l.size * 0.9 || (p.lines.length > 1 && p.textX - l.x > l.size * 0.9)));
      if (!fresh && p.lines.length === 1 && (!p.marker || p.close)) p.textX = l.x;
    }
    if (fresh) out.push({ lines: [l], left: l.x, right: l.right, bounds, marker: mark?.text, close: mark?.close && /[\da-zA-Z]/.test(mark.text), textX: mark?.textX ?? l.x, gap: prev ? l.top - prev.bottom : 0, lead: usual });
    else { p!.lines.push(l); p!.left = Math.min(p!.left, l.x); p!.right = Math.max(p!.right, l.right); }
  }
  return out;
}

type Context = { body: number; font: string; heads: number[]; vocabulary: Set<string> };

function runOptions(r: Run) {
  return {
    font: r.font, size: Math.round((r.full ?? r.size) * 2), bold: r.bold || undefined, italics: r.italic || undefined, color: r.colour === '000000' ? undefined : r.colour,
    shading: r.on || r.marked ? { type: ShadingType.CLEAR, color: 'auto', fill: r.on ?? r.marked } : undefined,
    underline: r.underline ? { type: UnderlineType.SINGLE } : undefined, strike: r.strike || undefined, superScript: r.raised === 'super' || undefined, subScript: r.raised === 'sub' || undefined, rightToLeft: r.rtl || undefined,
  };
}

/** Text of a paragraph, with neighbours that look alike joined and wide gaps kept as tabs. */
function inline(p: Para, ctx: Context, skipMarker: boolean, pageNumbers?: (text: string) => Array<string | typeof PageNumber.CURRENT> | null) {
  const pieces: Array<Run & { tab?: boolean }> = [];
  const stops: Array<{ type: (typeof TabStopType)[keyof typeof TabStopType]; position: number; leader?: (typeof LeaderType)[keyof typeof LeaderType] }> = [];
  const tight = p.marker !== undefined && p.close;
  p.lines.forEach((l, n) => {
    const segs = n === 0 && !p.marker ? segments(l, 1.8) : [l];
    segs.forEach((seg, s) => {
      if (s > 0) {
        const last = s === segs.length - 1 && Math.abs(seg.right - p.bounds.right) < l.size;
        const centre = segs.length === 3 && s === 1 && Math.abs((seg.x + seg.right) / 2 - (p.bounds.left + p.bounds.right) / 2) < l.size;
        stops.push(last ? { type: TabStopType.RIGHT, position: twip(p.bounds.right - p.bounds.left) } : centre ? { type: TabStopType.CENTER, position: twip((p.bounds.right - p.bounds.left) / 2) } : { type: TabStopType.LEFT, position: twip(seg.x - p.bounds.left) });
      }
      let edge: number | null = null;
      seg.runs.forEach((r, i) => {
        let { text } = r;
        if (n === 0 && s === 0 && i === 0 && p.marker) {
          const rest = text.slice(text.indexOf(p.marker) + p.marker.length).trimStart();
          if (!skipMarker) { if (tight) pieces.push({ ...r, text: `${p.marker} ` }); else pieces.push({ ...r, text: p.marker }, { ...r, text: '', tab: true, underline: false }); }
          edge = null;
          if (!rest) return;
          text = rest;
        } else if (s > 0 && i === 0) pieces.push({ ...r, text: '', tab: true, underline: false });
        else if (i === 0 && n > 0) {
          const before = pieces[pieces.length - 1];
          const cut = /(\p{L}+)[-\u00AD]$/u.exec(before?.text ?? ''); const next = /^\p{Ll}+/u.exec(text);
          // Join a word split at the line end only when the whole word appears elsewhere in the file.
          if (before && cut && next && (before.text.endsWith('\u00AD') || ctx.vocabulary.has((cut[1] + next[0]).toLowerCase()))) before.text = before.text.slice(0, -1);
          else if (before && !cut && !/\s$/.test(before.text) && !/^[\u3000-\u9fff\uff00-\uffef]/.test(text)) text = ` ${text}`;
        } else if (edge !== null && Math.abs(r.x - edge) > r.size * 0.16) {
          const before = pieces[pieces.length - 1];
          if (before && !/\s$/.test(before.text) && !/^\s/.test(text)) { if (before.underline && !r.underline) text = ` ${text}`; else before.text += ' '; }
        }
        edge = r.right;
        const fill = FILL.exec(text);
        if (fill) {
          const after = text.slice(fill.index + fill[0].length).trimStart(); const next = seg.runs[i + 1];
          const toEnd = Math.abs(seg.right - p.bounds.right) < l.size * 1.5 && !seg.runs.slice(i + 1).some((o) => FILL.test(o.text));
          const x = after ? r.right - ((r.right - r.x) * after.length) / r.text.length : next ? next.x : r.right;
          stops.push({ type: toEnd ? TabStopType.RIGHT : TabStopType.LEFT, position: twip((toEnd ? p.bounds.right : x) - p.bounds.left), leader: /_/.test(fill[0]) ? LeaderType.UNDERSCORE : LeaderType.DOT });
          const begin = text.slice(0, fill.index).trimEnd();
          if (begin) pieces.push({ ...r, text: begin });
          pieces.push({ ...r, text: '', tab: true, underline: false });
          if (after) pieces.push({ ...r, text: after });
          return;
        }
        const last = pieces[pieces.length - 1];
        if (last && !last.tab && same(last, r)) last.text += text; else pieces.push({ ...r, text });
      });
    });
  });
  const children = pieces.filter((r) => r.tab || r.text).map((r) => {
    if (r.tab) return new TextRun({ ...runOptions(r), text: '\t' });
    const numbered = pageNumbers?.(r.text);
    const run = new TextRun(numbered ? { ...runOptions(r), children: numbered } : { ...runOptions(r), text: r.text });
    return r.link ? new ExternalHyperlink({ link: r.link, children: [run] }) : run;
  });
  return { children, stops };
}

function toParagraph(p: Para, ctx: Context, extra: Partial<IParagraphOptions> = {}, pageNumbers?: Parameters<typeof inline>[3], /** Comes before the words. */ held: ParagraphChild[] = []): Paragraph {
  const first = p.lines[0]; const { bounds } = p; const wide = bounds.right - bounds.left;
  const bullet = Boolean(p.marker && !/[\da-zA-Z]/.test(p.marker));
  const { children, stops } = inline(p, ctx, bullet, pageNumbers);
  const size = first.size;
  const text = p.lines.map(words).join(' ');
  const tabbed = stops.length > 0;
  const leftGap = Math.min(...p.lines.map((l) => l.x)) - bounds.left; const rightGap = bounds.right - Math.max(...p.lines.map((l) => l.right));
  const middled = p.lines.every((l) => Math.abs((l.x - bounds.left) - (bounds.right - l.right)) < Math.max(3, size * 0.5));
  const rtl = first.runs.filter((r) => r.rtl).length > first.runs.length / 2;
  let alignment: IParagraphOptions['alignment'];
  if (!p.marker && !tabbed) {
    if (middled && leftGap > size * 1.2) alignment = AlignmentType.CENTER;
    else if (rightGap < 2 && leftGap > wide * 0.25 && p.lines.every((l) => bounds.right - l.right < 2)) alignment = rtl ? undefined : AlignmentType.RIGHT;
  }
  if (!alignment && p.lines.length > 2 && p.lines.slice(0, -1).every((l) => bounds.right - l.right < 6 && Math.abs(l.right - p.lines[0].right) < 2.6)) alignment = AlignmentType.JUSTIFIED;
  const plainIndent = alignment === AlignmentType.CENTER || alignment === AlignmentType.RIGHT || rtl;
  const over = p.loose ? Math.min(0, rightGap) : 0; const left = plainIndent ? 0 : Math.max(p.loose ? -bounds.left : 0, (p.close && p.lines.length === 1 ? first.x : p.textX) - bounds.left);
  const start = plainIndent ? 0 : first.x - bounds.left - left;
  const rank = !p.marker || p.lines.length <= 2 ? ctx.heads.indexOf(size) : -1;
  const heading = rank >= 0 && rank < 4 && p.lines.length <= 3 && text.length < 160 && /\p{L}/u.test(text) ? [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4][rank] : undefined;
  const lead = p.lines.length > 1 ? middle(p.lines.slice(1).map((l, i) => l.base - p.lines[i].base)) : 0;
  return new Paragraph({
    children: [...held, ...children], alignment, heading, bidirectional: rtl || undefined,
    tabStops: tabbed ? stops : p.marker && !bullet && !p.close ? [{ type: TabStopType.LEFT, position: twip(left) }] : undefined,
    numbering: bullet ? { reference: 'bullets', level: 0 } : undefined,
    indent: Math.abs(left) > 1 || Math.abs(start) > 1 || over < -1 ? { left: twip(left), ...(over < -1 ? { right: twip(over - 1) } : {}), ...(start < -1 ? { hanging: twip(-start) } : start > 1 ? { firstLine: twip(start) } : {}) } : undefined,
    spacing: { before: twip(Math.max(0, Math.min(p.floats ? 400 : p.after === undefined ? 60 : 400, p.gap - size * Math.max(0, p.lead - 1)))), after: twip(Math.min(300, p.after ?? 0)), ...(lead > size * 1.3 ? { line: twip(lead), lineRule: LineRuleType.AT_LEAST } : {}) },
    ...extra,
  });
}

const line = (color = '7F7F7F', weight = 0.5) => ({ style: BorderStyle.SINGLE, size: Math.max(2, Math.min(48, Math.round(weight * 8))), color });
const none = { style: BorderStyle.NONE, size: 0, color: 'auto' };

function toTable(t: Table, ctx: Context, left: number, shot: Shot): WordTable {
  // A long table repeats its first row on every page, but only when that row really is a heading.
  const row = (n: number) => t.cells.filter((c) => c.row === n);
  const bold = (n: number) => { const runs = row(n).flatMap((c) => c.lines.flatMap((l) => l.runs)); return runs.length > 0 && runs.every((r) => r.bold); };
  const repeatHeader = t.heights.length > 5 && ((bold(0) && !bold(1)) || Boolean(row(0)[0]?.fill && row(0)[0].fill !== row(1)[0]?.fill && row(0)[0].fill !== row(2)[0]?.fill));
  const b = t.ruled && (t.ink || !t.panel) ? line(t.ink, t.weight) : none;
  const rows = t.heights.map((height, r) => {
    const cells = t.cells.filter((c) => c.row === r).sort((a, b) => a.col - b.col).map((c) => {
      const pad = t.ruled ? 5.4 : 2;
      const bounds = { left: c.box.x0 + Math.min(pad, Math.max(0, Math.min(...c.lines.map((l) => l.x), Infinity) - c.box.x0)), right: c.box.x1 - pad };
      const paras = paragraphs(c.lines, bounds);
      // In a table without lines, a column of numbers lines up on its right edge.
      // Its name may still stand on the left.
      const column = (t.ruled && !c.bare && !c.open) || !c.lines.length ? [] : t.cells.filter((o) => o.col === c.col && o.lines.length && Math.abs(o.lines[0].right - c.lines[0].right) < 2); const others = t.cells.filter((o) => o.col === c.col && o.lines.length).length - column.length;
      const rightish = column.length > 1 && column.length + others > 2 && others < 2 && Math.max(...column.map((o) => o.lines[0].x)) - Math.min(...column.map((o) => o.lines[0].x)) > 4;
      const pictures = (c.pictures ?? []).map((p) => { const fit = Math.min(1, (c.box.x1 - c.box.x0 - pad) / (p.right - p.x)); const gap = [p.x - c.box.x0, c.box.x1 - p.right]; return { top: p.top, el: new Paragraph({ alignment: Math.abs(gap[0] - gap[1]) < 8 && gap[0] > 8 ? AlignmentType.CENTER : gap[1] < 8 && gap[0] > 20 ? AlignmentType.RIGHT : undefined, children: [shot(p, fit)] }) }; });
      const over = pictures.filter((p) => !c.lines.length || p.top <= c.lines[0].top).map((p) => p.el); const below = pictures.filter((p) => !over.includes(p.el)).map((p) => p.el);
      return new TableCell({
        children: paras.length || pictures.length ? [...over, ...paras.map((p) => {
          const l = p.lines[0]; const room = bounds.right - bounds.left;
          const lgap = l.x - bounds.left; const rgap = bounds.right - l.right;
          const alignment = rightish || (t.ruled && lgap > l.size && rgap < Math.max(3, lgap * 0.35)) ? AlignmentType.RIGHT : t.ruled && lgap > l.size * 0.8 && Math.abs(lgap - rgap) < Math.max(3, room * 0.06) ? AlignmentType.CENTER : undefined;
          return toParagraph({ ...p, gap: 0 }, { ...ctx, heads: [] }, alignment ? { alignment, indent: undefined } : p.marker ? {} : { indent: undefined });
        }), ...below] : [new Paragraph({ children: [] })],
        columnSpan: c.cols > 1 ? c.cols : undefined, rowSpan: c.rows > 1 ? c.rows : undefined,
        width: { size: twip(c.box.x1 - c.box.x0), type: WidthType.DXA },
        borders: t.under ? { top: r === 0 && t.under[0] ? line(t.under[0]) : none, bottom: t.under[r + 1] ? line(t.under[r + 1]) : none, left: none, right: none } : t.cells.some((o) => o.bare || o.open) ? (c.bare ? { top: none, bottom: none, left: none, right: none } : { top: b, bottom: b, left: c.open?.[0] ? none : b, right: c.open?.[1] ? none : b }) : undefined,
        shading: c.fill ? { type: ShadingType.CLEAR, color: 'auto', fill: c.fill } : undefined, verticalAlign: high(c),
      });
    });
    return new TableRow({ children: cells, height: { value: twip(height), rule: 'atLeast' }, tableHeader: repeatHeader && r === 0 ? true : undefined, cantSplit: height < 200 });
  });
  return new WordTable({
    rows, columnWidths: t.widths.map(twip), width: { size: twip(t.right - t.x), type: WidthType.DXA }, layout: TableLayoutType.FIXED,
    indent: { size: twip(Math.max(0, t.x - left)), type: WidthType.DXA },
    borders: { top: b, bottom: b, left: b, right: b, insideHorizontal: b, insideVertical: b }, margins: { left: twip(t.ruled ? 5.4 : 2), right: twip(t.ruled ? 5.4 : 2) },
  });
}

/** Whether the words stand at the top, in the middle or at the bottom of their cell. */
function high(c: Cell) {
  const all = [...c.lines.map((l) => ({ top: l.top, bottom: l.bottom })), ...(c.pictures ?? [])]; if (!all.length) return undefined;
  const over = Math.min(...all.map((a) => a.top)) - c.box.y0; const under = c.box.y1 - Math.max(...all.map((a) => a.bottom)); const size = c.lines[0]?.size ?? 10;
  return Math.abs(over - under) < Math.max(4, size * 0.5) && over > 1 ? VerticalAlignTable.CENTER : over > under + size * 0.5 ? VerticalAlignTable.BOTTOM : undefined;
}

/** Puts a picture in the file under its own name, so it can be found again when the file is checked. */
type Shot = (p: Picture, fit?: number, floating?: IFloating) => ParagraphChild;
const emu = (pt: number) => Math.round(pt * 12700);
/** Kept in its place beside the words, or under them. `from` is the height the place is counted from; without it, that is the top of the page. */
const floatOf = (p: Picture, from: number | null, behind: boolean, loose = behind): IFloating => ({
  horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: emu(p.x) }, verticalPosition: { relative: from === null ? VerticalPositionRelativeFrom.PAGE : VerticalPositionRelativeFrom.PARAGRAPH, offset: emu(p.top - (from ?? 0)) },
  wrap: loose ? { type: TextWrappingType.NONE } : { type: TextWrappingType.SQUARE, side: TextWrappingSide.BOTH_SIDES }, margins: { top: 0, bottom: 0, left: emu(6), right: emu(6) }, behindDocument: behind, allowOverlap: true, layoutInCell: true,
});
/** Too small to hold anything but pictures that have their own place. */
const hookOf = (children: ParagraphChild[], extra: Partial<IParagraphOptions> = {}) => new Paragraph({ spacing: { before: 0, after: 0, line: 20, lineRule: LineRuleType.EXACT }, children, ...extra });

const toPicture = (p: Picture, bounds: { left: number; right: number }, shot: Shot, before = 3, extra: Partial<IParagraphOptions> = {}, first: ParagraphChild[] = []) => {
  const room = bounds.right - bounds.left; const wide = p.right - p.x; const fit = Math.min(1, Math.max(room, 100) / wide);
  const mid = Math.abs((p.x - bounds.left) - (bounds.right - p.right)) < 12 && p.x - bounds.left > 12;
  const ends = !mid && bounds.right - p.right < 6 && p.x - bounds.left > 40;
  return new Paragraph({
    indent: !mid && !ends && p.x - bounds.left > 4 ? { left: twip(Math.min(p.x - bounds.left, Math.max(0, room - wide * fit))) } : undefined,
    alignment: mid ? AlignmentType.CENTER : ends ? AlignmentType.RIGHT : undefined, spacing: { before: twip(before), after: 60 }, children: [...first, shot(p, fit)], ...extra,
  });
};

/* ---- headers and footers ---- */

type Repeat = { zone: 'top' | 'bottom'; key: string; at: number };
/** Lines that come back in the same place on most pages, whatever number they carry. */
function repeats(pages: PageLayout[]): Repeat[] {
  if (pages.length < 2) return [];
  const seen = new Map<string, Repeat & { pages: Set<number> }>();
  pages.forEach((p, n) => {
    for (const b of p.blocks) if (b.kind === 'text') for (const l of b.lines) {
      const zone = l.bottom < p.height * 0.12 ? 'top' : l.top > p.height * 0.88 ? 'bottom' : null;
      if (!zone) continue;
      const key = words(l).replace(/\d+/g, '#').trim(); const at = zone === 'top' ? l.base : p.height - l.base;
      const id = `${zone}|${key}|${Math.round(at / 4)}`;
      const known = seen.get(id) ?? seen.get(`${zone}|${key}|${Math.round(at / 4) + 1}`) ?? seen.get(`${zone}|${key}|${Math.round(at / 4) - 1}`);
      if (known) known.pages.add(n); else seen.set(id, { zone, key, at, pages: new Set([n]) });
    }
  });
  return [...seen.values()].filter((r) => r.pages.size >= Math.max(2, Math.ceil((pages.length - 1) * 0.6)));
}

export type WordMade = {
  blob: Blob; text: string; pages: number; losses: Loss[]; /** What the file has to hold, to be looked for afterwards. */ expected: Expected[]; tables: number;
  /** Fonts of the PDF, and the ones used for them. */ fonts: Map<string, string>; /** Words that are part of a picture now. */ drawnWords: string[]; /** Pages that are one picture, and pages whose words were read from a picture. */ scans: number[]; read: number[];
};
/** `plain` names pictures that didn't arrive the first time. They are put in again as ordinary PNG pictures. */
export async function pdfToWord(file: File, { mode = 'smart', onProgress, signal, plain: simple }: { mode?: 'smart' | 'editable'; onProgress?: (pct: number) => void; signal?: AbortSignal; plain?: Set<string> } = {}): Promise<WordMade> {
  const pdf = await readPdf(file); const reader = mode === 'editable' ? (await import('../ocr')).placeReader() : null;
  try {
    const pages: PageLayout[] = []; const losses: Loss[] = []; const expected: Expected[] = []; let blind = false;
    const ocr = reader ? async (c: HTMLCanvasElement) => { try { return await reader.read(c); } catch { blind = true; return []; } } : undefined;
    for (let n = 1; n <= pdf.numPages; n += 1) {
      const page = await pdf.getPage(n);
      signal?.throwIfAborted();
      pages.push(await readLayout(page, { editable: mode === 'editable', ocr }));
      page.cleanup();
      onProgress?.(Math.round((n / pdf.numPages) * 80));
    }
    if (pages.every((p) => !p.scan && !p.blocks.length)) throw new Error('This PDF has nothing on its pages that we can find.');
    pages.forEach((p, i) => {
      const where = `Page ${i + 1}`;
      if (p.scan) losses.push({ what: 'This page is a picture, such as a scan, so its words can’t be edited.', where, fix: mode === 'smart' ? 'Choose Fully Editable to read the words from the picture.' : blind ? 'The words could not be read on this device just now. Try again, or type them over.' : 'No words were found in the picture.' });
      if (p.read === 'now') losses.push({ what: 'The words on this page were read from a picture. Check them against the original.', where, mild: !p.unsure?.length });
      if (p.read === 'before') losses.push({ what: 'This page is a scan. The words that came with it were used, and may have mistakes.', where, mild: true });
      if (p.unsure?.length) losses.push({ what: `${p.unsure.length === 1 ? 'One word was' : `${p.unsure.length} words were`} hard to read: ${p.unsure.slice(0, 8).map((w) => `“${w}”`).join(', ')}${p.unsure.length > 8 ? '…' : ''}`, where });
      losses.push(...p.losses);
    });
    if (pages.some((p) => p.signed)) losses.push({ what: 'This PDF is signed digitally. A picture of the signature can be kept, but the Word file itself is not signed.', fix: 'Keep the PDF as proof.' });
    const swapped = new Map(pages.flatMap((p) => [...p.fonts])); let tables = 0;
    if (simple) for (const p of pages) for (const q of [...(p.scan ? [p.scan] : []), ...p.blocks.flatMap((b): Picture[] => (b.kind === 'picture' ? [b] : b.kind === 'table' ? b.cells.flatMap((c) => c.pictures ?? []) : []))]) if (q.type !== 'png') { const again = await usable(q.data, { turn: 360 }).catch(() => null); if (again) { q.data = again.data; q.type = 'png'; } }

    /* what the document normally looks like */
    const sizes = new Map<number, number>(); const fonts = new Map<string, number>(); const vocabulary = new Set<string>();
    const everyLine = pages.flatMap((p) => p.blocks.flatMap((b) => (b.kind === 'text' ? b.lines : b.kind === 'table' ? b.cells.flatMap((c) => c.lines) : [])));
    for (const l of everyLine) for (const r of l.runs) {
      sizes.set(r.size, (sizes.get(r.size) ?? 0) + r.text.length); fonts.set(r.font, (fonts.get(r.font) ?? 0) + r.text.length);
      for (const w of r.text.toLowerCase().match(/\p{L}{4,}/gu) ?? []) vocabulary.add(w);
    }
    const top = <T,>(m: Map<T, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const body = top(sizes) ?? 11; const font = top(fonts) ?? 'Calibri';
    const total = [...sizes.values()].reduce((a, b) => a + b, 0);
    const heads = [...sizes.entries()].filter(([s, n]) => s > body * 1.12 && n < total * 0.3).map(([s]) => s).sort((a, b) => b - a);
    const ctx: Context = { body, font, heads, vocabulary };

    /* headers and footers */
    const back = repeats(pages);
    const isRepeat = (l: Line, p: PageLayout) => back.find((r) => r.key === words(l).replace(/\d+/g, '#').trim() && Math.abs(r.at - (r.zone === 'top' ? l.base : p.height - l.base)) < 9 && (r.zone === 'top' ? l.bottom < p.height * 0.12 : l.top > p.height * 0.88));
    const edges: Array<{ zone: Repeat['zone']; l: Line; page: number }> = [];
    pages.forEach((p, n) => {
      for (const b of p.blocks) if (b.kind === 'text') b.lines = b.lines.filter((l) => { const r = isRepeat(l, p); if (r) edges.push({ zone: r.zone, l, page: n }); return !r; });
      p.blocks = p.blocks.filter((b) => b.kind !== 'text' || b.lines.length);
      for (const b of p.blocks) if (b.kind === 'text') { b.top = b.lines[0].top; b.bottom = b.lines[b.lines.length - 1].bottom; }
    });
    /* a logo or watermark that is on every page goes in the header once */
    const everywhere: Picture[] = [];
    if (pages.length > 1) for (const first of pages[0].blocks.filter((b): b is Picture => b.kind === 'picture')) {
      if (!first.behind && first.bottom > pages[0].height * 0.16 && first.top < pages[0].height * 0.86) continue;
      const twins = pages.map((p) => p.blocks.find((b): b is Picture => b.kind === 'picture' && b.what === first.what && Math.abs(b.x - first.x) < 1 && Math.abs(b.top - first.top) < 1 && Math.abs(b.right - first.right) < 1 && Math.abs(b.bottom - first.bottom) < 1 && Math.abs(b.data.length - first.data.length) < 60));
      if (twins.every(Boolean) && pages.every((p) => Math.abs(p.width - pages[0].width) < 3 && Math.abs(p.height - pages[0].height) < 3)) { everywhere.push(first); pages.forEach((p, n) => { p.blocks = p.blocks.filter((b) => b !== twins[n]); }); }
    }
    const shotOn = (page: number | 'all'): Shot => (p, fit = 1, floating) => {
      const where = page === 'all' ? 'Every page' : `Page ${page + 1}`; const name = `${where}, picture ${expected.filter((e) => e.where === where).length + 1}`;
      expected.push({ name, where, kind: 'picture', times: page === 'all' ? pages.length : 1, box: { x0: p.x, y0: p.top, x1: p.right, y1: p.bottom }, width: p.right - p.x, height: p.bottom - p.top, print: printOf(p.data), look: p.what ?? 'photo' });
      return new ImageRun({ type: p.type, data: p.data, transformation: { width: Math.round((p.right - p.x) * fit * 96 / 72 * 10) / 10, height: Math.round((p.bottom - p.top) * fit * 96 / 72 * 10) / 10 }, altText: { name, title: '', description: { photo: 'Picture', drawing: 'Drawing', words: 'Slanted text', stamp: 'Stamp or signature', background: 'Background' }[p.what ?? 'photo'] }, floating });
    };
    const margins = pages.map((p) => {
      const parts = p.blocks.filter((b) => b.kind !== 'picture' || !b.behind).map((b) => ({ left: b.kind === 'text' ? Math.min(...b.lines.map((l) => l.x)) : b.x, right: b.kind === 'text' ? Math.max(...b.lines.map((l) => l.right)) : b.right, top: b.top, bottom: b.bottom })).filter((b) => b.top < p.height);
      return { left: Math.min(...parts.map((b) => b.left), p.width * 0.4), right: Math.max(...parts.map((b) => b.right), p.width * 0.6), top: Math.min(...parts.map((b) => b.top), p.height * 0.4), bottom: Math.max(...parts.map((b) => b.bottom), 0) };
    });

    /* one Word section for each run of pages with the same shape */
    const groups: number[][] = [];
    pages.forEach((p, i) => { const g = groups[groups.length - 1]; const q = g && pages[g[0]]; if (q && Math.abs(q.width - p.width) < 3 && Math.abs(q.height - p.height) < 3) g.push(i); else groups.push([i]); });
    const plain: string[] = [];
    const sections: ISectionOptions[] = groups.flatMap((group): ISectionOptions[] => {
      const shape = pages[group[0]];
      const bounds = { left: Math.max(18, Math.min(...group.map((i) => margins[i].left))), right: Math.min(shape.width - 18, Math.max(...group.map((i) => margins[i].right))) };
      const topMargin = Math.max(18, Math.min(...group.map((i) => margins[i].top)));
      const lowest = Math.max(...group.map((i) => margins[i].bottom));
      type Piece = { block: Table | Picture | Para | Hook | 'break' | 'column'; page: number; col?: { band: Band; index: number } };
      const pieces: Piece[] = [];
      group.forEach((i, n) => {
        const p = pages[i];
        // Pictures with words beside or over them keep their place. All others stand between the paragraphs.
        const extent = (b: TextBlock | Table) => (b.kind === 'text' ? b.lines : [b]); type Col = { col?: { band: Band; index: number } }; const along = (q: Picture & Col, b: (TextBlock | Table) & Col) => extent(b).some((l) => Math.min(l.bottom, q.bottom) - Math.max(l.top, q.top) > Math.min(4, (q.bottom - q.top) / 2) && !(b.col && q.col && b.col.index !== q.col.index));
        const solid = p.blocks.filter((b): b is (TextBlock | Table) & { col?: { band: Band; index: number } } => b.kind !== 'picture');
        const floats = p.blocks.filter((b): b is Picture => b.kind === 'picture' && (Boolean(b.behind) || solid.some((o) => along(b, o)))); const beside = floats.filter((f) => !f.behind);
        const own: Piece[] = p.scan ? [{ page: i, block: { hook: [p.scan] } }] : p.blocks.filter((b) => !floats.includes(b as Picture)).flatMap((b): Piece[] => {
          const col = mode === 'smart' ? b.col : undefined; if (b.kind !== 'text') return [{ block: b, page: i, col }];
          const column = b.col && b.col.band.columns[b.col.index];
          return paragraphs(b.lines, column ?? (b.right - b.left > (bounds.right - bounds.left) * 0.55 || b.lines.length < 3 ? bounds : { left: b.left, right: b.right }), beside).map((block) => ({ block, page: i, col }));
        });
        for (const f of floats) {
          // It holds on to the first words beside it, so they move together.
          const paras = own.flatMap((o) => (typeof o.block === 'object' && 'lines' in o.block ? [o.block] : []));
          const home = f.behind ? paras[0] : paras.find((q) => q.lines.some((l) => Math.min(l.bottom, f.bottom) - Math.max(l.top, f.top) > 3));
          if (home) (home.floats ??= []).push(f);
          else { const at = own.findIndex((o) => typeof o.block === 'object' && 'kind' in o.block && o.block.bottom > f.top); own.splice(Math.max(0, at), 0, { block: { hook: [f] }, page: i, col: own[Math.max(0, at)]?.col }); }
        }
        const lastPiece = pieces[pieces.length - 1]; const last = lastPiece?.block; const head = own[0]?.block; const firstCol = own[0]?.col;
        const sameBand = (a?: { band: Band }, b?: { band: Band }) => Boolean(a && b && a.band.columns.length === b.band.columns.length && a.band.columns.every((c, k) => Math.abs(c.left - b.band.columns[k].left) < 6));
        let started = false;
        if (n > 0 && lastPiece?.col && sameBand(lastPiece.col, firstCol)) started = true;
        else if (n > 0 && last && typeof last === 'object' && head && typeof head === 'object') {
          const early = margins[group[n - 1]].bottom < topMargin + (Math.max(lowest, shape.height * 0.88) - topMargin) * 0.86;
          const text = (b: typeof last): b is Para => 'lines' in b;
          if ('kind' in last && 'kind' in head && last.kind === 'table' && head.kind === 'table' && (!early || mode === 'editable') && last.widths.length === head.widths.length && last.widths.every((w, k) => Math.abs(w - head.widths[k]) < 5) && head.top < topMargin + 30) {
            // The same table carries on: join it, and drop the header row if it was printed again.
            const read = (t: Table, r: number) => t.cells.filter((c) => c.row === r).map((c) => c.lines.map(words).join(' ')).join('|');
            let skip = read(last, 0) === read(head, 0) && head.heights.length > 1 ? 1 : 0; const base = last.heights.length;
            // A row that was cut by the end of the page goes back together.
            const cut = head.cells.filter((c) => c.row === skip); const end = last.cells.filter((c) => c.row + c.rows === base);
            const partner = (c: Cell) => end.find((e) => e.col === c.col && e.cols === c.cols);
            if (last.ruled && cut.every(partner) && cut.some((c) => c.lines.length) && !cut.find((c) => c.col === 0)?.lines.length && partner(cut[0])?.lines.length) {
              for (const c of cut) { const to = partner(c)!; const tail = to.lines[to.lines.length - 1]; const move = tail && c.lines[0] ? tail.base + tail.size * 1.2 - c.lines[0].base : 0; to.lines.push(...c.lines.map((l) => ({ ...l, base: l.base + move, top: l.top + move, bottom: l.bottom + move }))); }
              skip += 1;
            }
            last.cells.push(...head.cells.filter((c) => c.row >= skip).map((c) => ({ ...c, row: c.row - skip + base })));
            last.heights.push(...head.heights.slice(skip)); own.shift(); started = true;
          } else if (text(last) && text(head) && !head.marker && !early) {
            const tail = last.lines[last.lines.length - 1]; const next = head.lines[0];
            const flows = tail.size === next.size && !/[.!?:;]["”’)]?$/.test(words(tail)) && /^[\p{Ll}\d(“"]/u.test(words(next)) && tail.right > last.bounds.right - tail.size * 6;
            if (flows && !head.floats) { last.lines.push(...head.lines.map((l) => ({ ...l }))); own.shift(); }
            started = true;
          }
          if (!started && (early || p.scan || pages[group[n - 1]].scan || ('kind' in last && last.kind === 'picture' && last.bottom - last.top > shape.height * 0.6))) pieces.push({ block: 'break', page: i });
        }
        // The next column starts where the one before it ends.
        own.forEach((o) => {
          const prev = pieces[pieces.length - 1];
          if (o.col && prev?.col && sameBand(prev.col, o.col) && (prev.col.index !== o.col.index || prev.page !== o.page)) pieces.push({ block: 'column', page: o.page, col: o.col });
          pieces.push(o);
        });
      });

      /* a stretch of the page that runs in columns is a section of its own */
      const chunks: Array<{ band?: Band; children: Array<Paragraph | WordTable> }> = [{ band: pieces[0]?.col?.band, children: [] }];
      let breakNext = false; let columnNext = false;
      const topOf = (b: Piece['block']) => (typeof b !== 'object' ? null : 'hook' in b ? null : 'kind' in b ? b.top : b.lines[0].top); const endOf = (b: Piece['block']) => (typeof b !== 'object' ? null : 'hook' in b ? null : 'kind' in b ? b.bottom : b.lines[b.lines.length - 1].bottom);
      pieces.forEach(({ block, page, col }, k) => {
        if (block === 'break') { breakNext = true; return; }
        if (block === 'column') { columnNext = true; return; }
        const shot = shotOn(page);
        let chunk = chunks[chunks.length - 1]; const column = col?.band.columns[col.index]; const room = column ?? bounds;
        if (Boolean(col) !== Boolean(chunk.band) || (col && chunk.band && col.band !== chunk.band && (col.band.columns.length !== chunk.band.columns.length || col.band.columns.some((c, i) => Math.abs(c.left - chunk.band!.columns[i].left) >= 6)))) { chunk = { band: col?.band, children: [] }; chunks.push(chunk); }
        const { children } = chunk; const start: ParagraphChild[] = columnNext ? [new ColumnBreak()] : []; const turn = breakNext; const fresh = turn ? { pageBreakBefore: true } : {}; breakNext = false; columnNext = false;
        // How far it is below what comes before it on the same page.
        const before = [...pieces.slice(0, k)].reverse().find((o) => o.page !== page || endOf(o.block) !== null || typeof o.block === 'string'); const own = topOf(block);
        // The first thing on a page is measured from where the page starts.
        const first = !before || before.block === 'break'; const above = own === null ? 0 : first ? Math.min(400, Math.max(0, own - topMargin)) : before.page !== page || typeof before.block === 'string' ? 0 : Math.max(0, own - endOf(before.block)!);
        const spacer = (more = {}) => new Paragraph({ spacing: { before: 0, after: 0, line: twip(above), lineRule: LineRuleType.EXACT }, children: [], ...more });
        if ('hook' in block) { if (start.length) children.push(hookOf(start)); children.push(hookOf(block.hook.map((p) => shot(p, 1, floatOf(p, null, Boolean(p.behind), true))), fresh)); return; }
        if ('kind' in block) {
          if (block.kind === 'picture') { children.push(toPicture(block, room, shot, Math.max(3, Math.min(200, above)), fresh, start)); return; }
          if (start.length || (turn && above <= 3)) children.push(hookOf(start, fresh)); else if (first && above > 3) children.push(spacer(fresh));
          else {
            // Two tables that touch would become one. Words say themselves how much room comes after them, a table or a picture doesn't.
            const over = typeof before?.block === 'object' && 'kind' in before.block && !first ? above - (before.block.kind === 'picture' ? 3 : 0) : 0;
            if (children[children.length - 1] instanceof WordTable || over > 3) children.push(new Paragraph({ spacing: { before: 0, after: 0, line: twip(Math.max(1, Math.min(600, over))), lineRule: LineRuleType.EXACT }, children: [] }));
          }
          tables += 1; children.push(toTable(block, ctx, room.left, shot));
          for (let r = 0; r < block.heights.length; r += 1) plain.push(block.cells.filter((c) => c.row === r).map((c) => c.lines.map(words).join(' ')).join('\t'));
          return;
        }
        const held = (b: Piece['block'] | undefined) => typeof b === 'object' && 'lines' in b && Boolean(b.floats?.some((f) => !f.behind));
        // The space above words with a picture belongs to what comes before them. Programs disagree on whether the picture counts from above or below it.
        const shift = held(block) && above > 1; const prev = pieces[k - 1]?.block; const apart = shift && !(typeof prev === 'object' && 'lines' in prev) && !start.length;
        if (apart) children.push(spacer(fresh));
        const from = block.lines[block.lines.length - 1].bottom; const next = pieces[k + 1]; const nextTop = next && next.page === page ? topOf(next.block) : null; const to = nextTop ?? from + 30;
        const ruled = pages[page].rules.some((r) => r.y > from - 3 && r.y < to + 2);
        const lead: ParagraphChild[] = (block.floats ?? []).map((f) => {
          const over = block.lines.concat(pieces.filter((o) => o.page === page).flatMap((o) => (typeof o.block === 'object' && 'lines' in o.block ? o.block.lines : []))).some((l) => l.runs.some((r) => r.x < f.right - 2 && r.right > f.x + 2 && r.base - r.size * 0.6 < f.bottom && r.base > f.top + 1));
          return shot(f, 1, f.behind ? floatOf(f, null, true) : floatOf(f, block.lines[0].top, over, over || (f.x - room.left < 72 && room.right - f.right < 72)));
        });
        if (start.length && lead.length) children.push(hookOf(start.splice(0)));
        const table = next && next.page === page && typeof next.block === 'object' && 'kind' in next.block && next.block.kind === 'table';
        children.push(toParagraph({ ...block, gap: shift ? 0 : above, after: table ? Math.max(0, to - from - 2) : next?.page === page && held(next.block) ? Math.max(0, to - from) : 0, floats: pages[page].blocks.some((b) => b.kind === 'picture' && !b.behind && b.bottom < block.lines[0].bottom + 400 && b.bottom > block.lines[0].top - 400) ? block.floats ?? [] : block.floats }, ctx, { ...(apart ? {} : fresh), ...(ruled ? { border: { bottom: { ...line(), space: 1 } } } : {}) }, undefined, [...start, ...lead]));
        plain.push(block.lines.map(words).join(' '));
      });
      for (const { children } of chunks) if (!children.length || children[children.length - 1] instanceof WordTable) children.push(new Paragraph({ children: [] }));

      /* the header and footer, with live page numbers where they counted the pages */
      const edgeLines = (zone: Repeat['zone']) => {
        const mine = edges.filter((e) => e.zone === zone && group.includes(e.page));
        const from = mine.find((e) => e.page === group[Math.min(1, group.length - 1)])?.page ?? mine[0]?.page;
        // The left and the right end of one line can lie far apart.
        const lines = mine.filter((e) => e.page === from).map((e) => e.l).sort((a, b) => a.base - b.base || a.x - b.x).reduce<Line[]>((all, l) => { const p = all[all.length - 1]; if (p && Math.abs(p.base - l.base) < 2) all[all.length - 1] = { ...p, runs: [...p.runs, ...l.runs].sort((a, b) => a.x - b.x), x: Math.min(p.x, l.x), right: Math.max(p.right, l.right), top: Math.min(p.top, l.top), bottom: Math.max(p.bottom, l.bottom) }; else all.push(l); return all; }, []);
        return { from, lines, first: mine.some((e) => e.page === group[0]) };
      };
      const numbered = (from: number) => (text: string) => {
        if (!new RegExp(`(^|\\D)${from + 1}(\\D|$)`).test(text)) return null;
        let done = false;
        return text.split(/(\d+)/).filter(Boolean).map((part) => { if (part === String(from + 1) && !done) { done = true; return PageNumber.CURRENT; } return done && part === String(pages.length) && pages.length > 1 ? PageNumber.TOTAL_PAGES : part; });
      };
      const build = (zone: Repeat['zone']) => { const { from, lines } = edgeLines(zone); return from === undefined || !lines.length ? null : lines.map((l) => toParagraph({ loose: true, lines: [l], left: l.x, right: l.right, bounds, textX: l.x, gap: 0, lead: 1.2 }, { ...ctx, heads: [] }, {}, numbered(from))); };
      const logos = everywhere.map((p) => shotOn('all')(p, 1, floatOf(p, null, Boolean(p.behind), true)));
      const typed = build('top'); const header = logos.length ? [hookOf(logos), ...(typed ?? [])] : typed; const footer = build('bottom');
      const later = group.length > 1 && ((typed && !edgeLines('top').first) || (footer && !edgeLines('bottom').first));
      const hTop = Math.min(...edgeLines('top').lines.map((l) => l.top), 36); const fBottom = Math.min(...edgeLines('bottom').lines.map((l) => shape.height - l.bottom), 36);
      const head = header ? new Header({ children: header }) : undefined;
      return chunks.map(({ band, children }, n) => ({
        properties: {
          type: n ? SectionType.CONTINUOUS : undefined, titlePage: later || undefined,
          column: band ? { count: band.columns.length, space: twip(band.columns[1].left - band.columns[0].right), equalWidth: false, children: band.columns.map((c, i) => new Column({ width: twip(c.right - c.left + (i === band.columns.length - 1 ? 2 : 0)), space: i < band.columns.length - 1 ? twip(band.columns[i + 1].left - c.right) : 0 })) } : undefined,
          page: {
            // For a landscape page the library swaps the two numbers itself.
            size: shape.width > shape.height ? { orientation: PageOrientation.LANDSCAPE, width: twip(shape.height), height: twip(shape.width) } : { width: twip(shape.width), height: twip(shape.height) },
            margin: { left: twip(bounds.left), right: twip(shape.width - bounds.right), top: twip(topMargin), bottom: twip(Math.max(18, Math.min(shape.height - lowest - 24, 90))), header: twip(Math.max(10, hTop)), footer: twip(Math.max(10, fBottom)) },
          },
        },
        headers: n || !head ? undefined : { default: head, ...(later && logos.length ? { first: new Header({ children: [hookOf(logos)] }) } : {}) },
        footers: n || !footer ? undefined : { default: new Footer({ children: footer }) },
        children,
      }));
    });
    onProgress?.(92);
    const info = (await pdf.getMetadata().catch(() => null))?.info as { Title?: string } | undefined;
    const headLook = (size: number | undefined) => ({ run: { size: Math.round((size ?? body) * 2), font, color: '000000' }, paragraph: { spacing: { before: 0, after: 0 }, keepNext: true } });
    const doc = new Document({
      title: info?.Title?.trim() || file.name.replace(/\.pdf$/i, ''), creator: '', lastModifiedBy: '',
      styles: { default: { document: { run: { font, size: Math.round(body * 2) }, paragraph: { spacing: { after: 0 } } }, heading1: headLook(heads[0]), heading2: headLook(heads[1]), heading3: headLook(heads[2]), heading4: headLook(heads[3]) } },
      numbering: { config: [{ reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', style: { paragraph: { indent: { left: 720, hanging: 360 } } } }] }] },
      sections,
    });
    return { blob: await Packer.toBlob(doc), text: plain.join('\n'), pages: pages.length, losses, expected, tables, fonts: swapped, drawnWords: pages.flatMap((p) => p.drawnWords ?? []), scans: pages.flatMap((p, i) => (p.scan ? [i] : [])), read: pages.flatMap((p, i) => (p.read ? [i] : [])) };
  } finally {
    await reader?.close();
    await pdf.destroy();
  }
}
