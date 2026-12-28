/** Reading and writing CSV: plain text with one row on each line. */
import { withNumbers, type Book, type Sheet } from './book';

/** The letters in a text file, whichever way they were saved. */
export function lettersOf(data: ArrayBuffer): string {
  const b = new Uint8Array(data);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  // Older Windows programs save accents their own way, which is not valid UTF-8.
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

export function parseCsv(text: string, mark: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let inside = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inside) {
      if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i += 1; } else inside = false;
    } else if (c === '"' && !cell) inside = true;
    else if (c === mark) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i += 1; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** The sign between the columns: the one that cuts the first lines into the same number of parts, and the most. */
export function markOf(text: string, name = ''): string {
  if (/\.tsv$/i.test(name)) return '\t';
  const start = text.slice(0, 60_000);
  let best = { mark: ',', score: 0 };
  for (const mark of [',', ';', '\t', '|']) {
    const rows = parseCsv(start, mark).slice(0, 40).filter((r) => r.length > 1 || r[0]);
    if (text.length > start.length) rows.pop();
    const usual = rows.map((r) => r.length).sort((a, b) => a - b)[Math.floor(rows.length / 2)] ?? 1;
    const score = usual > 1 ? (rows.filter((r) => r.length === usual).length / rows.length) * 100 + Math.min(usual, 50) : 0;
    if (score > best.score) best = { mark, score };
  }
  return best.mark;
}

export function readCsv(data: ArrayBuffer, name: string): Book {
  let text = lettersOf(data).replace(/^\uFEFF/, '');
  if (text.includes('\u0000')) throw new Error('This is not a CSV file. It may be another kind of file with the wrong name.');
  // Excel sometimes writes the separator on a line of its own.
  const said = /^sep=(.)\r?\n/i.exec(text);
  if (said) text = text.slice(said[0].length);
  const mark = said?.[1] ?? markOf(text, name);
  const lines = parseCsv(text, mark);
  if (!lines.some((r) => r.some(Boolean))) throw new Error('This file is empty.');
  const rows = withNumbers(lines.map((r) => r.map((t) => (t ? { text: t } : undefined))), mark === ';' ? undefined : false);
  return { sheets: [{ name: name.replace(/\.[^.]+$/, ''), rows, head: headRows(rows) }], notes: [] };
}

/** One row of words above rows with numbers is a heading. */
export function headRows(rows: Sheet['rows']): number {
  const first = rows[0]?.filter((c) => c?.text) ?? [];
  if (rows.length < 2 || !first.length || first.some((c) => c!.number !== undefined || c!.text.length > 60)) return 0;
  return rows.slice(1, 30).some((r) => r.some((c) => c?.number !== undefined)) || first.every((c) => c!.look?.bold) ? 1 : 0;
}

/** Excel runs text that looks like a formula when it opens a CSV, so people are told. */
export const startsLikeFormula = (sheet: Sheet) => sheet.rows.some((r) => r.some((c) => c && c.number === undefined && (/^[=@\t]/.test(c.text) || /^[+-]\s*[A-Za-z(@=]/.test(c.text))));

/** `full` writes the whole number (1234.5) instead of what the cell shows ($1,234.50). */
export function writeCsv(sheet: Sheet, { mark, full }: { mark: string; full: boolean }): Blob {
  const wide = sheet.rows.reduce((n, r) => Math.max(n, r.length), 0);
  const lines = sheet.rows.map((r) => Array.from({ length: wide }, (_, i) => {
    const c = r[i];
    const text = !c ? '' : full && c.number !== undefined && !/[dyhs]/i.test((c.format ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) ? String(c.number) : c.text;
    return /["\r\n]/.test(text) || text.includes(mark) || /^\s|\s$/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(mark));
  // The mark at the start tells Excel that accents are saved the modern way.
  return new Blob(['\uFEFF', lines.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' });
}
