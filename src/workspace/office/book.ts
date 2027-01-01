/** A workbook the way every converter here sees it, whether it came from Excel, CSV, Word or a PDF. */
import { dateToSerial, format as formatted } from 'numfmt';
import type { Chart } from './chart';
import type { Picture } from './picture';

export type Edge = 'top' | 'right' | 'bottom' | 'left';
export type Look = {
  bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean;
  /** Colours are six hex digits, without the #. */ colour?: string; fill?: string;
  align?: 'left' | 'center' | 'right'; high?: 'top' | 'middle' | 'bottom'; wrap?: boolean;
  /** In points. */ size?: number; font?: string;
  /** Lines round the cell, as CSS. */ edges?: Partial<Record<Edge, string>>;
};
/** `text` is what people see. `number` and `format` are there when it is really a number or a date. */
export type Cell = { text: string; number?: number; bool?: boolean; format?: string; look?: Look; link?: string; /** Words in different styles in one cell. */ runs?: Array<{ text: string; look: Look }> };
export type Span = { row: number; col: number; rows: number; cols: number };
export type Sheet = {
  name: string;
  rows: Array<Array<Cell | undefined>>;
  /** Column widths in pixels. */ widths?: Array<number | undefined>;
  spans?: Span[];
  /** How many rows at the top are headings, which repeat on every page. */ head?: number;
  hiddenRows?: Set<number>; hiddenCols?: Set<number>;
  /** Row heights in pixels, where the file says them, and what the other rows and columns have. */ heights?: Array<number | undefined>; usual?: { width: number; height: number };
  /** False when the lines between the cells are switched off. */ grid?: boolean;
  drawings?: Drawing[];
  print?: PrintSetup;
};
/** Something that lies on top of the cells. The box is in pixels of the sheet as it is on the screen. */
export type Drawing = {
  kind: 'picture' | 'chart' | 'words' | 'other';
  /** The cell its corner is in, and how far into it. */ row: number; col: number; dx: number; dy: number; width: number; height: number;
  name: string; alt: string;
  /** Where it is in the file, to check later that it arrived. */ part: string;
  picture?: Picture; chart?: Chart; words?: { lines: string[]; look: Look };
  /** A picture that belongs to the cell itself instead of lying on top. */ inCell?: boolean;
  /** Why it can't come along. */ problem?: string;
};
export type PrintSetup = {
  /** Only these cells are printed. */ areas: Span[]; wide?: boolean; /** In percent. */ scale?: number; fit?: { across: number; down: number };
  paper?: [number, number]; /** In pixels. */ margins?: { top: number; right: number; bottom: number; left: number };
  /** A new page starts at these rows and columns. */ rows: number[]; cols: number[];
  centred?: boolean; grid?: boolean; header?: string; footer?: string; /** Rows at the top that come back on every page. */ repeat?: number;
};
/** What a file says about itself, for the report. */
export type Loss = { /** What is missing or different. */ what: string; /** Where in the file. */ where?: string; /** What to do about it. */ fix?: string; /** Changed, but still there. */ mild?: boolean; /** How many pictures and charts this explains, so they aren't reported twice. */ gone?: { pictures?: number; charts?: number } };
export type Book = { sheets: Sheet[]; notes: string[]; losses?: Loss[] };

export const show = (pattern: string, value: number, locale?: string) => {
  try { return formatted(pattern, value, { nbsp: false, throws: false, ...(locale ? { locale } : {}) }).trim(); } catch { return String(value); }
};
export const columnsOf = (s: Pick<Sheet, 'rows'>) => s.rows.reduce((n, r) => Math.max(n, r.length), 0);
export const cellsIn = (s: Pick<Sheet, 'rows'>) => s.rows.reduce((n, r) => n + r.reduce((m, c) => m + (c?.text ? 1 : 0), 0), 0);

/** Takes away empty rows and columns at the end, which files often have by the thousand. */
export function trimmed(sheet: Sheet): Sheet {
  const kept = sheet.rows.map((r) => { let n = r.length; while (n && !r[n - 1]?.text && !r[n - 1]?.look?.fill && !r[n - 1]?.look?.edges) n -= 1; return r.slice(0, n); });
  while (kept.length && !kept[kept.length - 1].length) kept.pop();
  return { ...sheet, rows: kept };
}

const LETTERS = (n: number): string => (n < 26 ? '' : LETTERS(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26));
/** B12, the way people write it. */
export const cellName = (row: number, col: number) => `${LETTERS(col)}${row + 1}`;
const KIND = { picture: ['picture', 'pictures'], chart: ['chart', 'charts'], words: ['text box', 'text boxes'], other: ['drawing', 'drawings'] } as const;

/** What a converter can't bring along: everything on top of the cells, or only what is broken or unknown. */
export function leftOut(book: Pick<Book, 'sheets'>, everything = false): Loss[] {
  const groups = new Map<string, { count: number; kind: Drawing['kind']; why?: string; where: string[] }>();
  for (const s of book.sheets) for (const d of s.drawings ?? []) {
    if (!d.problem && !everything) continue;
    const why = everything ? undefined : d.problem; const key = `${d.kind}|${why}`; const g = groups.get(key) ?? { count: 0, kind: d.kind, why, where: [] };
    g.count += 1; g.where.push(`${s.name}, cell ${cellName(d.row, d.col)}`); groups.set(key, g);
  }
  return [...groups.values()].map(({ count, kind, why, where }) => ({ what: `${count} ${KIND[kind][count === 1 ? 0 : 1]} ${count === 1 ? 'is' : 'are'} not included${why ? `: ${why}` : ''}.`, where: where.slice(0, 5).join('; '), gone: kind === 'picture' ? { pictures: count } : kind === 'chart' ? { charts: count } : undefined, fix: why && /link/.test(why) ? 'In Excel, insert the picture into the sheet instead of linking to it.' : undefined }));
}

/* ---- numbers and dates hidden in words ---- */

const MARKS = '$€£¥₹₦₵₽₩₺฿₫₱₪₴';
const CODES = 'USD|CAD|EUR|GBP|AUD|NZD|CHF|JPY|CNY|INR|ZAR|NGN|KES|UGX|TZS|RWF|GHS|AED|SAR|SEK|NOK|DKK|PLN|CZK|HUF|BRL|MXN|SGD|HKD|CA\\$|US\\$|A\\$|kr|zł|R\\$';
const NUMBER = new RegExp(`^(\\()?([-−])?((?:${CODES})\\s?|[${MARKS}]\\s?)?([-−])?(\\d{1,3}(?:,\\d{3})+|\\d+)(\\.\\d+)?(\\s?(?:${CODES})|\\s?[${MARKS}]|\\s?%)?([-−])?(\\))?$`);
const POINT = /^\D*\d{1,3}(?:,?\d{3})*\.\d{1,2}\D*$/;
const COMMA = /^\D*\d{1,3}(?:[. \u00A0\u202F']?\d{3})*,\d{1,2}\D*$/;

/** Whether these words write a half as 0.5 or as 0,5. */
export function commaDecimals(texts: Iterable<string>): boolean {
  let point = 0; let comma = 0;
  for (const t of texts) if (POINT.test(t)) point += 1; else if (COMMA.test(t)) comma += 1;
  return comma > point;
}

const quoted = (s: string) => (s ? `"${s}"` : '');
const digits = (s: string) => s.replace(/\D/g, '');

/** The number in this text, or nothing when turning it into one would change what it says. */
function numberIn(text: string, comma: boolean): Pick<Cell, 'number' | 'format'> | null {
  let t = text.trim().replace(/[\u00A0\u202F]/g, ' ');
  if (comma) {
    // 1.234,56 and 1 234,56 are written the other way round first.
    if (t.includes('_') || /\d\.\d{1,2}(?!\d)/.test(t) || /\d,\d{3}\b.*,/.test(t)) return null;
    t = t.replace(/(\d)[. '](?=\d{3}(?!\d))/g, '$1_').replace(',', '.').replace(/_/g, ',');
  }
  const m = NUMBER.exec(t);
  if (!m) return null;
  const [, open, minus, before = '', inner, whole, part = '', after = '', behind, close] = m;
  if (Boolean(open) !== Boolean(close) || [minus, inner, behind, open].filter(Boolean).length > 1) return null;
  const plain = whole.replace(/,/g, '');
  // 00123 is a code, and Excel keeps only 15 digits of a number.
  if (/^0\d/.test(plain) || digits(plain + part).length > 15) return null;
  const percent = after.trim() === '%';
  const less = Boolean(open || minus || inner || behind);
  const size = Number(plain + part);
  const base = `${whole.includes(',') ? '#,##0' : '0'}${part ? `.${'0'.repeat(part.length - 1)}` : ''}`;
  const body = `${quoted(before)}${base}${percent ? '%' : quoted(after)}`;
  const format = open ? `${body}_);(${body})` : body;
  return { number: (less ? -size : size) / (percent ? 100 : 1), format };
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthOf = (name: string) => { const n = name.toLowerCase().replace('.', ''); const i = MONTHS.findIndex((m) => m === n || m.slice(0, 3) === n || (n === 'sept' && m === 'september')); return i + 1; };
function serial(y: number, m: number, d: number): number | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (y < 1901 || y > 9999 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return dateToSerial([y, m, d]) ?? null;
}
const NUMERIC_DATE = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/;

function dateIn(text: string, dayFirst: boolean | null): Pick<Cell, 'number' | 'format'> | null {
  const t = text.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) { const n = serial(+m[1], +m[2], +m[3]); return n === null ? null : { number: n, format: 'yyyy-mm-dd' }; }
  m = /^(\d{1,2})([ -])([A-Za-z]{3,9})\2(\d{4})$/.exec(t);
  if (m && monthOf(m[3])) { const n = serial(+m[4], monthOf(m[3]), +m[1]); return n === null ? null : { number: n, format: `${m[1].length > 1 ? 'dd' : 'd'}${m[2] === '-' ? '\\-' : ' '}${m[3].length > 4 ? 'mmmm' : 'mmm'}${m[2] === '-' ? '\\-' : ' '}yyyy` }; }
  m = /^([A-Za-z]{3,9}) (\d{1,2}), (\d{4})$/.exec(t);
  if (m && monthOf(m[1])) { const n = serial(+m[3], monthOf(m[1]), +m[2]); return n === null ? null : { number: n, format: `${m[1].length > 4 ? 'mmmm' : 'mmm'} ${m[2].length > 1 ? 'dd' : 'd'}, yyyy` }; }
  m = NUMERIC_DATE.exec(t);
  if (m && dayFirst !== null) {
    const n = dayFirst ? serial(+m[4], +m[3], +m[1]) : serial(+m[4], +m[1], +m[3]);
    if (n === null) return null;
    const [first, second] = [m[1].length > 1 ? 2 : 1, m[3].length > 1 ? 2 : 1];
    return { number: n, format: dayFirst ? `${'d'.repeat(first)}\\${m[2]}${'m'.repeat(second)}\\${m[2]}yyyy` : `${'m'.repeat(first)}\\${m[2]}${'d'.repeat(second)}\\${m[2]}yyyy` };
  }
  return null;
}

/**
 * Makes real numbers and dates of the texts that are, so Excel can add them up. Anything that would come out
 * different stays as text: codes that start with 0, long account numbers, phone numbers, and dates like
 * 03/04/2026 when nothing else in the column says which part is the month.
 */
export function withNumbers(rows: Sheet['rows'], comma = commaDecimals(rows.flatMap((r) => r.map((c) => c?.text ?? '')))): Sheet['rows'] {
  const order: Array<boolean | null> = [];
  const votes: Array<[number, number]> = [];
  rows.forEach((r) => r.forEach((c, i) => {
    const m = c && NUMERIC_DATE.exec(c.text.trim());
    if (!m) return;
    votes[i] ??= [0, 0];
    if (+m[1] > 12 && +m[3] <= 12) votes[i][0] += 1;
    if (+m[3] > 12 && +m[1] <= 12) votes[i][1] += 1;
  }));
  votes.forEach(([day, month], i) => { order[i] = Boolean(day) === Boolean(month) ? null : day > 0; });
  return rows.map((r) => r.map((c, i) => {
    if (!c?.text || c.number !== undefined || c.text.length > 40 || !/\d/.test(c.text)) return c;
    const found = numberIn(c.text, comma) ?? dateIn(c.text, order[i] ?? null);
    // Whatever Excel would show must have the same digits as the original.
    if (!found || digits(show(found.format!, found.number!)) !== digits(c.text)) return c;
    return { ...c, ...found };
  }));
}

/* ---- names Excel accepts ---- */

export function sheetNames(wanted: string[]): string[] {
  const used = new Set<string>();
  return wanted.map((w, i) => {
    const base = w.replace(/[[\]:*?/\\\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^'+|'+$/g, '').slice(0, 31).trim() || `Sheet${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = `${base.slice(0, 30 - String(n).length)} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}
