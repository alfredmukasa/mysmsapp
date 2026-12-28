/** Decides how a sheet fits on paper: which way round, how small, and where to cut one that is far too wide. */
import { MARGIN, PAPER, type PaperName } from '../paperSize';
import { columnsOf, type Cell, type Sheet, type Span } from './book';

export type Slot = { cell?: Cell; col: number; cols: number; rows: number };
export type Strip = { /** Slots of each visible row. */ rows: Slot[][]; widths: number[]; head: number; wide: boolean; scale: number };

const SMALLEST = 0.5;
let pen: CanvasRenderingContext2D | null = null;
/** Roughly how wide the text is, in pixels. */
export function widthOf(cell: Cell): number {
  pen ??= document.createElement('canvas').getContext('2d')!;
  const font = cell.look?.font ?? 'Calibri'; const serif = /times|serif|garamond|cambria|georgia/i.test(font) && !/sans/i.test(font);
  pen.font = `${cell.look?.bold ? 'bold ' : ''}${((cell.look?.size ?? 11) * 96) / 72}px ${serif ? '"Times New Roman", serif' : /courier|consol|mono/i.test(font) ? '"Courier New", monospace' : 'Arial, sans-serif'}`;
  // Every computer has Arial. Calibri is about a tenth narrower.
  return Math.max(...cell.text.split('\n').map((l) => pen!.measureText(l).width)) * (/calibri|carlito|aptos/i.test(font) ? 0.94 : 1.01) + 12;
}

/** Column widths as they are in the file, but never too narrow for the numbers in them. */
function widthsOf(sheet: Sheet, cols: number[]): number[] {
  const covered = new Set((sheet.spans ?? []).filter((s) => s.cols > 1).map((s) => `${s.row},${s.col}`));
  return cols.map((c) => {
    const given = sheet.widths?.[c];
    let need = 0; const texts: number[] = [];
    sheet.rows.forEach((row, r) => {
      const cell = row[c];
      if (!cell?.text || covered.has(`${r},${c}`)) return;
      const w = widthOf(cell);
      if (cell.number !== undefined) need = Math.max(need, w); else texts.push(w);
    });
    if (given) return Math.max(given, need, 18);
    // Without widths in the file, most of the texts fit on one line and very long ones wrap.
    texts.sort((a, b) => a - b);
    return Math.max(40, need, Math.min(300, texts[Math.floor(texts.length * 0.95)] ?? 0));
  });
}

export function planSheet(sheet: Sheet, paper: PaperName): Strip[] {
  const count = Math.max(columnsOf(sheet), 1);
  const cols = Array.from({ length: count }, (_, i) => i).filter((i) => !sheet.hiddenCols?.has(i));
  const lines = sheet.rows.map((_, i) => i).filter((i) => !sheet.hiddenRows?.has(i));
  const all = widthsOf(sheet, cols);
  const [across, along] = PAPER[paper].map((v) => v - 2 * MARGIN - 1);
  const total = all.reduce((a, b) => a + b, 0);

  // A sheet that would be too small to read is cut into strips. The first column comes back on each, so rows can be told apart.
  let groups: number[][] = [cols.map((_, i) => i)];
  if (total * SMALLEST > along) {
    const room = along / 0.62; const again = cols.length > 3 && all[0] < 220;
    groups = [[]]; let used = 0;
    all.forEach((w, i) => {
      const now = groups[groups.length - 1];
      if (now.length > (again && groups.length > 1 ? 1 : 0) && used + w > room) { groups.push(again ? [0] : []); used = again ? all[0] : 0; }
      groups[groups.length - 1].push(i); used += w;
    });
  }
  return groups.map((group) => {
    const own = group.map((g) => cols[g]); const widths = group.map((g) => all[g]);
    const sum = widths.reduce((a, b) => a + b, 0);
    const wide = sum > across / 0.8;
    const scale = Math.min(1, (wide ? along : across) / sum);
    const taken = new Map<string, Span>(); // cells that belong to a joined one
    const starts = new Map((sheet.spans ?? []).map((s) => [`${s.row},${s.col}`, s]));
    for (const s of sheet.spans ?? []) for (let r = s.row; r < Math.min(s.row + s.rows, sheet.rows.length); r += 1) for (let c = s.col; c < Math.min(s.col + s.cols, count); c += 1) if (r !== s.row || c !== s.col) taken.set(`${r},${c}`, s);
    const rows = lines.map((r): Slot[] => {
      const row = sheet.rows[r]; const out: Slot[] = [];
      for (let i = 0; i < own.length; i += 1) {
        const c = own[i];
        const from = taken.get(`${r},${c}`);
        if (from) {
          // The part of a joined cell that starts in an earlier strip or a hidden column still takes up its place.
          const seen = own.includes(from.col) && !sheet.hiddenRows?.has(from.row);
          if (!seen) out.push({ col: i, cols: 1, rows: 1, cell: row[from.col] && r === from.row ? { ...row[from.col]!, text: '' } : undefined });
          continue;
        }
        const span = starts.get(`${r},${c}`); const cell = row[c];
        if (span) {
          let n = 1; while (i + n < own.length && own[i + n] < c + span.cols && own[i + n] > c) n += 1;
          out.push({ cell, col: i, cols: n, rows: lines.filter((l) => l >= r && l < r + span.rows).length || 1 });
          i += n - 1; continue;
        }
        // Long words run on over empty cells beside them, as they do in Excel.
        let n = 1;
        if (cell?.text && cell.number === undefined && !cell.look?.wrap && !cell.text.includes('\n') && (cell.look?.align ?? 'left') === 'left') {
          const need = widthOf(cell); let room = widths[i];
          while (room < need && i + n < own.length) { const next = row[own[i + n]]; if (next?.text || next?.look?.edges || next?.look?.fill || taken.has(`${r},${own[i + n]}`) || starts.has(`${r},${own[i + n]}`)) break; room += widths[i + n]; n += 1; }
        }
        out.push({ cell, col: i, cols: n, rows: 1 }); i += n - 1;
      }
      return out;
    });
    return { rows, widths, head: lines.filter((l) => l < (sheet.head ?? 0)).length, wide, scale };
  });
}

export const sideOf = (cell?: Cell) => cell?.look?.align ?? (cell?.number !== undefined ? 'right' : cell?.bool !== undefined ? 'center' : 'left');
