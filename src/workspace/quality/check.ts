/**
 * Compares a finished file with its original and says, in words anyone can read, what arrived, what changed and what is missing.
 * Nothing here trusts the converter: what it says it did is looked up in the finished bytes, and the original is counted apart.
 */
import type { Book, Loss } from '../office/book';
import { LOOK, unlike } from './unlike';
import { covered, insideExcel, insidePdf, insideWord, type Box, type Inside, type Place } from './inspect';
import type { Mode } from './ModeChoice';

/** Something the finished file has to hold, under the name it was given when it was put there. */
export type Expected = { name: string; /** The page or sheet it comes from. */ where: string; kind: 'picture' | 'chart'; width: number; height: number; /** How often people see it: a logo in the header is on every page. */ times?: number; /** A chart that is a picture now. */ drawn?: boolean; /** Where it was on the page. */ box?: Box; /** The mark of its bytes. */ print?: string; look?: string };
export type TextState = 'editable' | 'picture' | 'read' | 'missing' | 'none' | 'unchecked';
export type Row = { name: string; text: TextState; pictures?: [number, number]; charts?: [number, number]; /** Something here needs a look. */ look?: boolean };
/** A part of the original to point at in the comparison. Without a box it is the whole page. */
export type Spot = { place: number; box?: Box; what: string };
export type Report = {
  level: 'good' | 'check' | 'broken'; /** The short version, such as “4 of 4 pictures included”. */ facts: string[];
  /** Missing or doubtful. */ issues: Loss[]; /** Different, but still there. */ changes: Loss[]; /** What nobody checked. */ unchecked: string[];
  rows: Row[]; fonts: Array<[string, string]>; spots: Spot[]; mode?: Mode; /** It was mended and checked again. */ repaired?: boolean; /** Names of what didn't arrive. */ absent: string[];
};

export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const LAYOUT = 'Spacing and page breaks. Word decides these itself, so look at Compare.';
const squash = (s: string) => s.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
/** More than this takes too long on a phone. */
const MOST_LETTERS = 4_000_000;
const quoted = (list: string[]) => `${list.slice(0, 5).map((t) => `“${t.trim().slice(0, 40)}${t.trim().length > 40 ? '…' : ''}”`).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}`;

/** Pieces of text that are not in the finished file. They are looked for in order, the way people read. */
function lost(texts: string[], hay: string, elsewhere: (piece: string) => boolean): string[] {
  const gone: string[] = []; let at = 0;
  /** A cell that runs over two lines stands between the words of its neighbours, so its words only have to be close together. */
  const near = (t: string) => { const words = t.split(/\s+/).map(squash).filter(Boolean); if (words.length < 2) return false; for (let from = hay.indexOf(words[0]), tries = 0; from >= 0 && tries < 200; from = hay.indexOf(words[0], from + 1), tries += 1) { const part = hay.slice(from, from + 600 + t.length * 2); let p = 0; if (words.every((w) => { const i = part.indexOf(w, p); p = i + w.length; return i >= 0; })) return true; } return false; };
  for (const t of texts) {
    const piece = squash(t); if (!piece) continue;
    const next = hay.indexOf(piece, at); if (next >= 0 && (next - at < 4000 || piece.length > 12)) { at = next + piece.length; continue; }
    if (next >= 0 || hay.indexOf(piece) >= 0 || elsewhere(piece) || near(t)) continue;
    gone.push(t); if (gone.length > 400) break;
  }
  return gone;
}
/** The same for cells, which each have a place of their own, so one of two equal numbers can't be missed. */
function lostCells(texts: string[], units: string[]): string[] {
  const bag = new Map<string, number>(); for (const u of units) { const k = squash(u); bag.set(k, (bag.get(k) ?? 0) + 1); }
  const left = texts.filter((t) => { const k = squash(t); if (!k) return false; const n = bag.get(k) ?? 0; if (n) bag.set(k, n - 1); return !n; }); if (!left.length) return left;
  // A heading of several lines becomes several paragraphs.
  const hay = squash(units.join('\n')); return left.filter((t) => !t.includes('\n') || t.split('\n').some((l) => !hay.includes(squash(l))));
}

type Draft = Omit<Report, 'level'>;
const draft = (losses: Loss[], mode?: Mode): Draft => ({ facts: [], issues: losses.filter((l) => !l.mild), changes: losses.filter((l) => l.mild), unchecked: [], rows: [], fonts: [], spots: [], mode, absent: [] });
const close = (d: Draft, faults: string[]): Report => {
  const same = (list: Loss[]) => list.filter((l, i) => list.findIndex((o) => o.what === l.what && o.where === l.where) === i);
  return { ...d, issues: [...faults.map((what) => ({ what })), ...same(d.issues)], changes: same(d.changes), level: faults.length ? 'broken' : d.issues.length || d.absent.length ? 'check' : 'good' };
};
const sum = (list: Loss[], of: 'pictures' | 'charts') => list.reduce((n, l) => n + (l.gone?.[of] ?? 0), 0);

/** Looks up everything that was promised. */
function arrived(made: Inside, expected: Expected[], d: Draft): Map<Expected, boolean> {
  const byName = new Map(made.things.map((t) => [t.name, t])); const ok = new Map<Expected, boolean>();
  for (const e of expected) {
    const t = byName.get(e.name); const kind = e.kind === 'chart' && !e.drawn ? 'chart' : 'picture'; const fine = Boolean(t && t.kind === kind && !t.problem); ok.set(e, fine);
    if (!fine) { d.absent.push(e.name); if (!t || t.kind !== kind) d.issues.push({ what: `${e.kind === 'chart' ? 'A chart' : 'A picture'} is missing from the Word file: ${e.name}.`, where: e.where, fix: 'Try again, or choose Preserve Original.' }); continue; }
    if (e.print && t!.print && e.print !== t!.print) { ok.set(e, false); d.absent.push(e.name); d.issues.push({ what: `The wrong picture stands in place of “${e.name}”.`, where: e.where, fix: 'Try again.' }); }
    const [was, is] = [e.width / e.height, t!.width / t!.height]; if (Number.isFinite(was) && Math.abs(was / is - 1) > 0.05) d.issues.push({ what: `“${e.name}” is stretched.`, where: e.where });
  }
  return ok;
}
const tally = (d: Draft, kind: 'picture' | 'chart', have: number, need: number) => { if (need) d.facts.push(`${have} of ${many(need, kind)} included`); };

/* ---- to Word ---- */

export async function checkSheetsInWord(blob: Blob, { source, book, expected, losses, sections, tables, mode }: { source: Inside; book: Book; expected: Expected[]; losses: Loss[]; sections: string[]; tables: number; mode: Mode }): Promise<Report> {
  const made = await insideWord(blob, true); const d = draft(losses, mode); if (!made.places.length) return close(d, made.faults);
  const ok = arrived(made, expected, d); const totals = { picture: [0, 0, 0], chart: [0, 0, 0] };
  for (const [n, from] of source.places.entries()) {
    const sheet = book.sheets.find((s) => s.name === from.name); const row: Row = { name: from.name, text: 'none' }; d.rows.push(row);
    if (!sheet) { if (from.filled?.length || from.pictures) { d.issues.push({ what: `The sheet “${from.name}” is missing.`, where: from.name }); row.text = 'missing'; d.spots.push({ place: n, what: 'Missing' }); } continue; }
    /* words and numbers */
    const under = new Set((sheet.spans ?? []).flatMap((s) => Array.from({ length: Math.min(s.rows * s.cols, 20_000) }, (_, i) => (s.row + Math.floor(i / s.cols)) * 16384 + s.col + (i % s.cols)).slice(1)));
    const unread = (from.filled ?? []).filter((k) => !sheet.rows[Math.floor(k / 16384)]?.[k % 16384] && !under.has(k));
    const texts = sheet.rows.flatMap((r, i) => (sheet.hiddenRows?.has(i) ? [] : r.flatMap((c, j) => (c?.text.trim() && !sheet.hiddenCols?.has(j) && !under.has(i * 16384 + j) ? [c.text] : []))));
    const units = made.places.filter((_, i) => sections[i] === from.name).flatMap((p) => p.texts); const gone = lostCells(texts, units);
    row.text = gone.length || unread.length ? 'missing' : texts.length ? 'editable' : 'none';
    if (gone.length) d.issues.push({ what: `${many(gone.length, 'cell')} didn’t arrive: ${quoted(gone)}.`, where: from.name, fix: 'Choose Preserve Original to keep everything you see.' });
    if (unread.length) d.issues.push({ what: `${many(unread.length, 'filled cell')} could not be read.`, where: from.name, fix: 'Open the file in Excel, save it again, and convert that one.' });
    /* pictures and charts */
    for (const kind of ['picture', 'chart'] as const) {
      const need = from[kind === 'chart' ? 'charts' : 'pictures']; const mine = expected.filter((e) => e.where === from.name && e.kind === kind); const have = mine.filter((e) => ok.get(e)).length; totals[kind][0] += Math.min(have, need); totals[kind][1] += need; totals[kind][2] += Math.max(0, need - mine.length);
      if (need) row[kind === 'chart' ? 'charts' : 'pictures'] = [Math.min(have, need), need];
      if (have < need) d.spots.push({ place: n, what: `${many(need - have, kind)} not included` });
    }
    if (d.issues.some((l) => l.where?.includes(from.name))) row.look = true;
  }
  // What nobody mentioned is the worst kind of missing.
  for (const kind of ['picture', 'chart'] as const) { const silent = totals[kind][2] - sum(losses, kind === 'chart' ? 'charts' : 'pictures'); if (silent > 0) d.issues.push({ what: `${many(silent, kind)} could not be found in the Word file.`, fix: 'Choose Preserve Original to keep everything you see.' }); }
  tally(d, 'picture', totals.picture[0], totals.picture[1]); const drawn = expected.filter((e) => e.drawn && ok.get(e)).length;
  if (totals.chart[1]) { tally(d, 'chart', totals.chart[0], totals.chart[1]); if (drawn) d.facts.push(`${many(drawn, 'chart')} saved as an image`); }
  const have = made.places.reduce((n, p) => n + p.tables, 0); if (have !== tables) d.issues.push({ what: `${many(Math.abs(tables - have), 'table')} ${have < tables ? 'missing' : 'too many'} in the Word file.` });
  if (d.rows.every((r) => r.text === 'editable' || r.text === 'none')) d.facts.push('All text included');
  d.unchecked.push(LAYOUT); return close(d, made.faults);
}

export async function checkPdfInWord(blob: Blob, { source, expected, losses, tables, fonts, drawnWords, scans, read, mode }: { source: Inside; expected: Expected[]; losses: Loss[]; tables: number; fonts: Map<string, string>; drawnWords: string[]; scans: number[]; read: number[]; mode: Mode }): Promise<Report> {
  const made = await insideWord(blob, true); const d = draft(losses, mode); if (!made.places.length) return close(d, made.faults);
  const ok = arrived(made, expected, d); const hay = squash(made.places.flatMap((p) => p.texts).join('\n')); const edges = squash(made.edges).replace(/\d/g, ''); const inPictures = squash(drawnWords.join('\n'));
  const elsewhere = (piece: string) => inPictures.includes(piece) || Boolean(made.edges) && (/^\d+$/.test(piece) || edges.includes(piece.replace(/\d/g, ''))); const long = hay.length > MOST_LETTERS; let silent = 0;
  for (const [n, from] of source.places.entries()) {
    const row: Row = { name: from.name, text: 'none' }; d.rows.push(row); const typed = from.texts.some((t) => squash(t));
    if (scans.includes(n)) { row.text = 'picture'; d.spots.push({ place: n, what: 'This page is a picture' }); } else if (read.includes(n)) { row.text = 'read'; d.spots.push({ place: n, what: 'Words read from a picture' }); }
    else if (typed && (long || from.reversed)) { row.text = 'unchecked'; d.unchecked.push(`The words on ${from.name.toLowerCase()}${from.reversed ? ', which are written from right to left' : ''}.`); }
    else if (typed) { const gone = lost(from.texts, hay, elsewhere); row.text = gone.length ? 'missing' : 'editable'; if (gone.length) { d.issues.push({ what: `${many(gone.length, 'piece')} of text didn’t arrive: ${quoted(gone)}.`, where: from.name, fix: 'Choose Preserve Original to keep everything you see.' }); d.spots.push({ place: n, what: 'Text missing' }); } }
    /* Each picture of the page has to lie under something that arrived. */
    const mine = expected.filter((e) => (e.where === from.name || e.where === 'Every page') && e.box); const kept = mine.filter((e) => ok.get(e)); const boxes = kept.map((e) => e.box!); const whole = from.size ? from.size[0] * from.size[1] : Infinity;
    const gone = (from.boxes ?? []).filter((b) => !((read.includes(n) || scans.includes(n)) && (b.x1 - b.x0) * (b.y1 - b.y0) > whole * 0.5) && covered(b, boxes) < 0.6); const told = sum(losses.filter((l) => l.where === from.name), 'pictures'); const extra = Math.max(0, gone.length - told - mine.filter((e) => !ok.get(e)).length); silent += extra;
    if (extra) d.issues.push({ what: `${many(extra, 'picture')} could not be found in the Word file.`, where: from.name, fix: 'Choose Preserve Original to keep everything you see.' });
    for (const box of gone) d.spots.push({ place: n, box, what: 'Picture not included' });
    const own = mine.filter((e) => e.look !== 'words' && e.look !== 'background'); const need = own.length + extra + told; if (need) row.pictures = [own.filter((e) => ok.get(e)).length, need];
    if (d.issues.some((l) => l.where === from.name)) row.look = true;
  }
  const real = expected.filter((e) => e.look !== 'words' && e.look !== 'background'); tally(d, 'picture', real.filter((e) => ok.get(e)).length, real.length + silent + sum(losses, 'pictures'));
  const have = made.places.reduce((n, p) => n + p.tables, 0); if (have !== tables) d.issues.push({ what: `${many(Math.abs(tables - have), 'table')} ${have < tables ? 'missing' : 'too many'} in the Word file.` }); else if (tables) d.facts.push(many(tables, 'table'));
  const was = source.places.reduce((n, p) => n + p.texts.reduce((m, t) => m + squash(t).length, 0), 0); if (!read.length && was > 200 && hay.length > was * 1.15 + 100) d.issues.push({ what: 'Some text may be in the Word file twice.', fix: 'Look at Compare before you use it.' });
  const rows = d.rows.map((r) => r.text); if (rows.every((t) => t === 'editable' || t === 'none') && rows.includes('editable')) d.facts.push('All text included'); else if (scans.length) d.facts.push(`${many(scans.length, 'page')} kept as a picture`); if (read.length) d.facts.push(`${many(read.length, 'page')} read from a scan`);
  d.fonts = [...fonts]; if (fonts.size) d.facts.push(`${many(fonts.size, 'font')} substituted`);
  d.unchecked.push(LAYOUT); return close(d, made.faults);
}

/** An exact copy: one sharp picture for each page, on a page of the same size. */
export async function checkCopies(blob: Blob, { pdf, pages, losses, names, signal }: { /** The pages that were copied, and what is on them. */ pdf: Blob; pages: Inside; losses: Loss[]; names?: string[]; signal?: AbortSignal }): Promise<Report> {
  const made = await insideWord(blob, true); const d = draft(losses, 'original'); if (!made.places.length) return close(d, made.faults); let good = 0;
  const [{ readPdf }, { pageCanvas }] = await Promise.all([import('../pdf/pdfjs'), import('../pdf/toText')]); const doc = await readPdf(pdf);
  try {
  for (const [n, from] of pages.places.entries()) {
    const name = `Page ${n + 1}`; const t = made.things.find((o) => o.name === name); const size = made.places[n]?.size; const label = names?.[n] ? `${names[n]}, page ${n + 1}` : name; const row: Row = { name: label, text: from.texts.length || from.pictures ? 'picture' : 'none' }; d.rows.push(row); signal?.throwIfAborted();
    const bad = (what: string) => { d.issues.push({ what, where: label, fix: 'Try again.' }); d.spots.push({ place: n, what }); d.absent.push(name); row.look = true; row.text = 'missing'; };
    if (!t || t.problem) { bad('This page is missing.'); continue; }
    if (t.blank && (from.texts.length || from.pictures)) { bad('This page came out empty.'); continue; }
    if (!size || !from.size || Math.abs(size[0] / size[1] - from.size[0] / from.size[1]) > 0.01 || Math.abs(t.width - size[0]) > 1.5 || Math.abs(t.height - size[1]) > 1.5) { bad('This page has the wrong size.'); continue; }
    // The picture has to show this very page, so the page is drawn once more and the two are laid over each other.
    const picture = await createImageBitmap(await t.open!()); const drawn = await pageCanvas(await doc.getPage(n + 1), LOOK); const off = unlike(drawn, picture); picture.close(); drawn.width = 0;
    if (off.length) { bad('Part of this page looks different.'); d.spots.pop(); off.slice(0, 20).forEach((b) => d.spots.push({ place: n, what: 'Looks different', box: { x0: b.x0 * from.size![0], x1: b.x1 * from.size![0], y0: b.y0 * from.size![1], y1: b.y1 * from.size![1] } })); continue; }
    good += 1;
  }
  } finally { void doc.destroy(); }
  if (made.places.length !== pages.places.length) d.issues.push({ what: `The Word file has ${many(made.places.length, 'page')} instead of ${pages.places.length}.` });
  d.facts.push(`${good} of ${many(pages.places.length, 'page')} copied`, 'Text is part of the picture'); return close(d, made.faults);
}

/* ---- to PDF, Excel and text ---- */

export async function checkPdf(blob: Blob, { source, losses, texts, pages }: { source: Inside | null; losses: Loss[]; /** What the pages have to say, when that differs from the original's own text. */ texts?: string[][]; /** How many there have to be. */ pages?: number }): Promise<Report> {
  const made = await insidePdf(blob); const d = draft(losses); if (!made.places.length) return close(d, made.faults);
  const hay = squash(made.places.flatMap((p) => p.texts).join('\n')); const marks = losses.some((l) => /alphabets/.test(l.what)); const seen = made.places.reduce((n, p) => n + p.pictures, 0); let need = 0;
  d.facts.push(many(made.places.length, 'page')); if (pages && made.places.length !== pages) d.issues.push({ what: `The PDF has ${many(made.places.length, 'page')} instead of ${pages}.` });
  if (!source) { d.unchecked.push('Whether everything of the original is there. We can’t look inside this kind of file here.'); return close(d, made.faults); }
  for (const [n, from] of source.places.entries()) {
    const row: Row = { name: from.name || 'Document', text: 'none' }; d.rows.push(row); const said = texts?.[n] ?? from.texts; need += from.pictures + from.charts;
    if (said.some((t) => squash(t))) { if (marks || hay.length > MOST_LETTERS || made.places.some((p) => p.reversed)) { row.text = 'unchecked'; d.unchecked.push(`The words of “${row.name}”.`); } else { const gone = lost(said, hay, () => false); row.text = gone.length ? 'missing' : 'editable'; if (gone.length) { d.issues.push({ what: `${many(gone.length, 'piece')} of text didn’t arrive: ${quoted(gone)}.`, where: row.name }); d.spots.push({ place: n, what: 'Text missing' }); row.look = true; } } }
  }
  const told = sum(losses, 'pictures') + sum(losses, 'charts'); const have = Math.min(Math.max(0, need - told), seen);
  if (need) { if (marks) d.unchecked.push('Whether every picture is there.'); else { const charts = source.places.some((p) => p.charts); if (charts) d.facts.push(`${have} of ${need} pictures and charts included`); else tally(d, 'picture', have, need); if (need - told > have) d.issues.push({ what: `${many(need - told - have, 'picture or chart', 'pictures or charts')} could not be found in the PDF.`, fix: 'Look at Compare before you use it.' }); } }
  if (d.rows.every((r) => r.text === 'editable' || r.text === 'none') && d.rows.some((r) => r.text === 'editable')) d.facts.push('All text included');
  return close(d, made.faults);
}

const plainest = (places: Place[]) => ({ pictures: places.reduce((n, p) => n + p.pictures, 0), charts: places.reduce((n, p) => n + p.charts, 0) });
/** Pictures and charts a format, or the way it is made here, can't hold. */
const without = (source: Inside | null, kind: string): Loss[] => {
  const { pictures, charts } = plainest(source?.places ?? []); const list = [pictures && many(pictures, 'picture'), charts && many(charts, 'chart')].filter(Boolean);
  return list.length ? [{ what: `${list.join(' and ')} left out: ${kind}.`, gone: { pictures, charts } }] : [];
};

export async function checkExcel(blob: Blob, { source, book, losses, tables }: { source: Inside | null; book: Pick<Book, 'sheets'>; losses: Loss[]; tables?: number }): Promise<Report> {
  const made = await insideExcel(blob); const d = draft([...losses, ...without(source, 'only tables and words go into the Excel file')]); if (!made.places.length) return close(d, made.faults);
  if (made.places.length !== book.sheets.length) d.issues.push({ what: `The Excel file has ${many(made.places.length, 'sheet')} instead of ${book.sheets.length}.` });
  let need = 0; let have = 0;
  book.sheets.forEach((s, n) => {
    const want = s.rows.flatMap((r, i) => r.flatMap((c, j) => (c?.text.trim() || c?.number !== undefined ? [i * 16384 + j] : []))); const got = new Set(made.places[n]?.filled); const gone = want.filter((k) => !got.has(k)).length; need += want.length; have += want.length - gone;
    d.rows.push({ name: made.places[n]?.name ?? s.name, text: gone ? 'missing' : want.length ? 'editable' : 'none', look: gone > 0 || undefined }); if (gone) d.issues.push({ what: `${many(gone, 'cell')} didn’t arrive.`, where: s.name, fix: 'Try again.' });
  });
  d.facts.push(tables === undefined ? many(made.places.length, 'sheet') : many(tables, 'table'), `${have} of ${many(need, 'cell')} filled`); return close(d, made.faults);
}

/** A CSV holds words and numbers and nothing else, which the short version says before anyone downloads it. */
export function checkCsv(files: number, { source, losses }: { source: Inside | null; losses: Loss[] }): Report {
  const d = draft([...losses, ...without(source, 'a CSV can only hold words and numbers')]); d.facts.push(many(files, 'file'), 'Words and numbers only'); return close(d, []);
}
/** For routes whose original can't be counted: does the Word file open, and is everything in it whole? */
export async function checkWord(blob: Blob, { losses, texts }: { losses: Loss[]; texts: string[] }): Promise<Report> {
  const made = await insideWord(blob, true); const d = draft(losses); if (!made.places.length) return close(d, made.faults); const hay = squash(`${made.places.flatMap((p) => p.texts).join('\n')}\n${made.edges}`); const gone = lost(texts, hay, () => false); const seen = made.things.filter((t) => t.kind === 'picture');
  if (gone.length) d.issues.push({ what: `${many(gone.length, 'piece')} of text didn’t arrive: ${quoted(gone)}.` }); else if (texts.length) d.facts.push('All text included'); if (seen.length) d.facts.push(many(seen.length, 'picture')); d.unchecked.push(LAYOUT); return close(d, made.faults);
}

/* ---- mending ---- */

const score = (r: Report) => (r.level === 'broken' ? 10_000 : 0) + r.absent.length * 100 + r.issues.length;
/** Makes a file and checks it. When something didn't arrive, just that is made again in the plainest way, once, and checked again. */
export async function mended<T extends { blob: Blob }>(make: (plain?: Set<string>) => Promise<T>, check: (made: T) => Promise<Report>): Promise<{ made: T; report: Report }> {
  const made = await make(); const report = await check(made); if (report.level !== 'broken' && !report.absent.length) return { made, report };
  const again = await make(new Set(report.absent)).catch(() => null); if (!again) return { made, report };
  const second = await check(again); return score(second) < score(report) ? { made: again, report: { ...second, repaired: true } } : { made, report };
}
