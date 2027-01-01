/** Converts a document, checks the finished file against its original, and mends it once when something didn't arrive. */
import { cellsIn, leftOut, type Book, type Loss } from '../office/book';
import type { Lines } from '../office/bookToPdf';
import type { Take } from '../office/docxToBook';
import type { Sheets } from '../office/pdfToBook';
import type { PaperName } from '../paperSize';
import { checkCopies, checkExcel, checkPdf, checkPdfInWord, checkSheetsInWord, checkCsv, checkWord, mended, type Report } from './check';
import { insideExcel, insidePdf, insideSlides, insideWord, type Inside, type Place } from './inspect';
import type { Mode } from './ModeChoice';

type How = { title: string; onProgress?: (pct: number) => void; signal?: AbortSignal };
export type Checked = { blob: Blob; report: Report; pages?: number };
const PDF = 'application/pdf';
const pdfOf = (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: PDF });
const part = (how: How, from: number, to: number) => (pct: number) => how.onProgress?.(Math.round(from + (pct / 100) * (to - from)));

/** What a file holds, counted without the converters. Nothing for kinds we can't look inside. */
export async function sourceOf(file: File, signal?: AbortSignal): Promise<Inside | null> {
  const end = file.name.toLowerCase().split('.').pop() ?? '';
  if (end === 'pdf') return insidePdf(file, signal);
  if (end === 'docx') return insideWord(file);
  if (/^(xlsx|xlsm|xltx)$/.test(end)) return insideExcel(file);
  if (/^(pptx|pptm|ppsx)$/.test(end)) return insideSlides(file);
  return null;
}
/** A CSV has no parts to count, so what was read is what there is. */
const fromBook = (book: Book): Inside => ({ things: [], faults: [], edges: '', places: book.sheets.map((s): Place => ({ name: s.name, pictures: 0, charts: 0, tables: 0, words: 0, texts: [], filled: s.rows.flatMap((r, i) => r.flatMap((c, j) => (c?.text.trim() ? [i * 16384 + j] : []))) })) });
const shown = (book: Book) => book.sheets.map((s) => s.rows.flatMap((r, i) => (s.hiddenRows?.has(i) ? [] : r.flatMap((c, j) => (c?.text.trim() && !s.hiddenCols?.has(j) ? c.text.split('\n') : [])))));

/* ---- to Word ---- */

export async function sheetToWord(file: File, { mode, paper }: { mode: Mode; paper: PaperName }, how: How): Promise<Checked> {
  const { readBook } = await import('../office/readBook'); const book = await readBook(file); how.signal?.throwIfAborted(); how.onProgress?.(15);
  const source = (await sourceOf(file)) ?? fromBook(book);
  if (mode === 'original') {
    const [{ sheetPages }, { copyPages }] = await Promise.all([import('../office/sheetPages'), import('./pageCopies')]);
    const print = await sheetPages(book, { paper, title: how.title }, part(how, 15, 45)); how.signal?.throwIfAborted(); const pdf = pdfOf(print.bytes); const told = [...(book.losses ?? []), ...print.losses];
    const copy = await copyPages(pdf, { title: how.title, names: print.names }, part(how, 45, 88), how.signal); const pages = await insidePdf(pdf);
    // First whether the sheet is whole on paper, then whether the paper is whole in Word.
    const onPaper = await checkPdf(pdf, { source, losses: told, texts: told.some((l) => /print area/.test(l.what)) ? source.places.map(() => []) : textsFor(source, book).map((texts, i) => { const own = print.short.get(source.places[i].name); return own ? texts.map((t) => own.get(t) ?? t) : texts; }) });
    const report = await checkCopies(copy.blob, { pdf, pages, signal: how.signal, losses: [...onPaper.issues, ...onPaper.changes, ...copy.losses], names: print.names });
    report.facts.splice(1, 0, ...onPaper.facts.filter((f) => /included/.test(f) && !/text/i.test(f))); report.unchecked.push(...onPaper.unchecked);
    return { blob: copy.blob, pages: copy.pages, report };
  }
  const { bookToWord } = await import('../office/bookToWord');
  const { made, report } = await mended((plain) => bookToWord(book, { paper, title: how.title, mode, plain }), (m) => { how.signal?.throwIfAborted(); how.onProgress?.(85); return checkSheetsInWord(m.blob, { ...m, source, book, mode }); });
  return { blob: made.blob, report };
}
/** The words of each sheet as people see them, in the order of the sheets of the file. */
const textsFor = (source: Inside, book: Book) => { const texts = shown(book); return source.places.map((p) => texts[book.sheets.findIndex((s) => s.name === p.name)] ?? []); };

export async function pdfToWord(file: File, { mode }: { mode: Mode }, how: How): Promise<Checked> {
  if (mode === 'original') {
    const { copyPages } = await import('./pageCopies'); const copy = await copyPages(file, { title: how.title }, part(how, 0, 88), how.signal);
    return { blob: copy.blob, pages: copy.pages, report: await checkCopies(copy.blob, { pdf: file, signal: how.signal, pages: await insidePdf(file, how.signal), losses: copy.losses }) };
  }
  const { pdfToWord: convert } = await import('../pdf/pdfToWord'); let source: Inside | undefined;
  const { made, report } = await mended((plain) => convert(file, { mode, plain, signal: how.signal, onProgress: part(how, 0, 84) }), async (m) => { source ??= await insidePdf(file, how.signal); how.onProgress?.(94); return checkPdfInWord(m.blob, { ...m, source, mode }); });
  return { blob: made.blob, pages: made.pages, report };
}

/* ---- to PDF ---- */

/** Only Word has the three ways, so advice about them makes no sense elsewhere. */
const unmoded = (l: Loss): Loss => (l.fix && /Preserve Original|Smart Conversion|Fully Editable/.test(l.fix) ? { ...l, fix: undefined } : l);

export async function sheetToPdf(file: File, { paper, lines }: { paper: PaperName; lines: Lines }, how: How): Promise<Checked> {
  const [{ readBook }, { bookToPdf }] = await Promise.all([import('../office/readBook'), import('../office/bookToPdf')]);
  const book = await readBook(file); how.signal?.throwIfAborted(); const source = (await sourceOf(file)) ?? fromBook(book);
  const { bytes, pages, losses } = await bookToPdf(book, { paper, lines, title: how.title }, part(how, 0, 90)); how.signal?.throwIfAborted(); const blob = pdfOf(bytes);
  return { blob, pages, report: await checkPdf(blob, { source, losses: losses.map(unmoded), pages, texts: textsFor(source, book) }) };
}
export async function wordToPdf(file: File, how: How): Promise<Checked> {
  const { wordToPdf: convert } = await import('../pdf/wordToPdf'); const { bytes, pages, losses } = await convert(file, part(how, 0, 92)); how.signal?.throwIfAborted(); const blob = pdfOf(bytes);
  const source = await insideWord(file); const whole: Place = { name: 'Document', texts: source.places.flatMap((p) => p.texts), pictures: source.things.length - source.things.filter((t) => t.kind === 'chart').length, charts: source.things.filter((t) => t.kind === 'chart').length, tables: 0, words: 0 };
  return { blob, pages, report: await checkPdf(blob, { source: source.faults.length ? null : { ...source, places: [whole] }, losses, pages }) };
}
/** What came back from the server is looked at here, where the original is. */
export async function checkServed(file: File, blob: Blob): Promise<Report> { const source = await sourceOf(file).catch(() => null); return checkPdf(blob, { source, losses: [], pages: source?.places.length && /\.pp/i.test(file.name) ? source.places.length : undefined }); }

/* ---- to Excel and text ---- */

const letters = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '').length;
export type Tables = Checked & { book: Book; tables?: number };
const toExcel = async (file: File, book: Book, tables?: number): Promise<Tables> => {
  const { writeXlsx } = await import('../office/writeXlsx'); const { blob, notes } = await writeXlsx(book.sheets); const losses: Loss[] = [...book.notes.map((what) => ({ what, mild: !/skipped/.test(what) })), ...notes.map((what) => ({ what }))];
  return { blob, book, tables, report: await checkExcel(blob, { source: await sourceOf(file), book, losses, tables }) };
};
export async function pdfToExcel(file: File, sheets: Sheets, how: How): Promise<Tables> { const { pdfToBook } = await import('../office/pdfToBook'); const book = await pdfToBook(file, sheets, part(how, 0, 90)); how.signal?.throwIfAborted(); const made = await toExcel(file, book, book.tables);
  // Words outside the tables stay behind, and nobody should find that out later.
  const words = letters(book.sheets.flatMap((s) => s.rows.flatMap((r) => r.map((c) => c?.text ?? ''))).join('')); const all = letters((await sourceOf(file))?.places.flatMap((p) => p.texts).join('') ?? '');
  if (all > words * 1.02 + 4) made.report.changes.unshift({ what: 'Only the tables are in the Excel file. Words around them were left out.', mild: true }); return made;
}
export async function wordToExcel(file: File, take: Take, how: How): Promise<Tables> { const { docxToBook } = await import('../office/docxToBook'); const book = await docxToBook(file, take); how.signal?.throwIfAborted(); return toExcel(file, book); }
export async function sheetToExcel(file: File, how: How): Promise<Tables> { const { readBook } = await import('../office/readBook'); const book = await readBook(file); how.signal?.throwIfAborted(); return toExcel(file, book); }

/** A sheet as CSV, which holds words and numbers and nothing else. */
export async function csvReport(file: File, book: Book, blobs: Blob[], more: string[]): Promise<Report> {
  const source = await sourceOf(file); const told = leftOut(book).filter((l) => !l.gone);
  const report = checkCsv(blobs.length, { source, losses: [...(book.losses ?? []).filter((l) => !l.gone), ...told, ...more.map((what) => ({ what, mild: true }))].map(unmoded) }); report.facts.push(many(book)); return report;
}
const many = (book: Book) => { const n = book.sheets.reduce((a, s) => a + cellsIn(s), 0); return `${n} filled ${n === 1 ? 'cell' : 'cells'}`; };

/* ---- email ---- */

export async function mailReport(blob: Blob, kind: 'pdf' | 'word', text: string, notes: string[], pages?: number): Promise<Report> {
  const losses: Loss[] = notes.map((what) => ({ what, mild: /alphabets|beside the PDF|list/.test(what) })); const texts = text.slice(text.indexOf('\n\n')).split('\n').map((l) => l.replace(/^\s*(?:\d+|[a-z]|[ivx]+)[.)]\s+/, '')).filter((l) => l.trim());
  if (kind === 'word') return checkWord(blob, { losses, texts });
  const report = await checkPdf(blob, { source: { places: [{ name: 'Email', texts, pictures: 0, charts: 0, tables: 0, words: 0 }], things: [], faults: [], edges: '' }, losses, pages }); return report;
}
