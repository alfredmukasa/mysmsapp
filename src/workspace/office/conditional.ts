/** Colours that Excel works out while you look: conditional formats, and the styles of tables. */
import type { Cell, Look, Sheet, Span } from './book';
import { all, kids, one } from './unzip';

type Rows = Sheet['rows'];
const yes = (e: Element | undefined, name: string, usual = false) => { const v = e?.getAttribute(name); return v === null || v === undefined ? usual : /^(1|true)$/.test(v); };
const REF = /^(\$?)([A-Z]{1,3})(\$?)(\d+)$/;
const columnOf = (s: string) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const merge = (rows: Rows, r: number, c: number, look: Look, under = false) => { rows[r] ??= []; const cell: Cell = rows[r][c] ?? { text: '' }; rows[r][c] = { ...cell, look: under ? { ...look, ...cell.look } : { ...cell.look, ...look } }; };

/** Gives the cells the colours their rules ask for right now. Returns how many rules we could not work out. */
export function applyRules(xml: Document, rows: Rows, styles: Look[], colour: (e: Element | undefined) => string | undefined, rangeOf: (ref: string) => Span): number {
  let skipped = 0;
  const rules = all(xml, 'conditionalFormatting').flatMap((f) => kids(f, 'cfRule').map((rule) => ({ rule, spans: (f.getAttribute('sqref') ?? '').split(/\s+/).filter(Boolean).map(rangeOf) }))).sort((a, b) => Number(b.rule.getAttribute('priority') ?? 0) - Number(a.rule.getAttribute('priority') ?? 0));
  for (const { rule, spans } of rules) {
    const type = rule.getAttribute('type') ?? ''; const look = styles[Number(rule.getAttribute('dxfId') ?? -1)]; const first = spans[0];
    if (!first) continue;
    const cells: Array<{ r: number; c: number; cell?: Cell }> = [];
    for (const s of spans) for (let r = s.row; r < Math.min(s.row + s.rows, rows.length); r += 1) for (let c = s.col; c < Math.min(s.col + s.cols, 2000); c += 1) { if (c >= (rows[r]?.length ?? 0) && s.cols > 200) break; cells.push({ r, c, cell: rows[r]?.[c] }); }
    const numbers = cells.flatMap(({ cell }) => (cell?.number === undefined ? [] : [cell.number])).sort((a, b) => a - b);
    /** A number, words in quotes, or what another cell holds. */
    const value = (formula: string, r: number, c: number): number | string | undefined => {
      const f = formula.trim(); if (/^-?[\d.]+(e[+-]?\d+)?$/i.test(f)) return Number(f); const quoted = /^"((?:[^"]|"")*)"$/.exec(f); if (quoted) return quoted[1].replace(/""/g, '"');
      const m = REF.exec(f); if (!m) return undefined;
      const cell = rows[Number(m[4]) - 1 + (m[3] ? 0 : r - first.row)]?.[columnOf(m[2]) + (m[1] ? 0 : c - first.col)]; return cell?.number ?? cell?.text ?? '';
    };
    const compare = (a: number | string, op: string, b: number | string) => { const same = typeof a === typeof b; const [x, y] = same && typeof a === 'string' ? [a.toLowerCase(), (b as string).toLowerCase()] : [a, b]; return op === '=' ? x === y : op === '<>' ? x !== y : !same ? false : op === '>' ? x > y : op === '<' ? x < y : op === '>=' ? x >= y : x <= y; };
    const OPS: Record<string, string> = { lessThan: '<', lessThanOrEqual: '<=', equal: '=', notEqual: '<>', greaterThanOrEqual: '>=', greaterThan: '>' };
    const formulas = kids(rule, 'formula').map((f) => f.textContent ?? ''); let test: ((cell: Cell | undefined, r: number, c: number) => boolean) | null = null;
    if (type === 'colorScale') {
      const scale = one(rule, 'colorScale'); const colours = kids(scale, 'color').map((e) => colour(e) ?? 'FFFFFF');
      const stops = kids(scale, 'cfvo').map((e) => { const [kind, v] = [e.getAttribute('type'), Number(e.getAttribute('val'))]; const [low, high] = [numbers[0], numbers[numbers.length - 1]]; return kind === 'min' ? low : kind === 'max' ? high : kind === 'percent' ? low + ((high - low) * v) / 100 : kind === 'percentile' ? numbers[Math.round(((numbers.length - 1) * v) / 100)] : v; });
      for (const { r, c, cell } of cells) {
        if (cell?.number === undefined) continue;
        let i = 0; while (i < stops.length - 2 && cell.number > stops[i + 1]) i += 1;
        const t = Math.min(1, Math.max(0, stops[i + 1] === stops[i] ? 1 : (cell.number - stops[i]) / (stops[i + 1] - stops[i])));
        merge(rows, r, c, { fill: [0, 2, 4].map((k) => Math.round(parseInt(colours[i].slice(k, k + 2), 16) * (1 - t) + parseInt(colours[i + 1].slice(k, k + 2), 16) * t).toString(16).padStart(2, '0')).join('').toUpperCase() });
      }
      continue;
    }
    if (type === 'cellIs') {
      const op = rule.getAttribute('operator') ?? '';
      if (value(formulas[0] ?? '', first.row, first.col) !== undefined) test = (cell, r, c) => {
        const own = cell?.number ?? cell?.text; if (own === undefined || own === '') return false; const [a, b] = formulas.map((f) => value(f, r, c)); if (a === undefined) return false;
        if (op === 'between' || op === 'notBetween') { if (b === undefined) return false; const inside = compare(own, '>=', a) && compare(own, '<=', b); return op === 'between' ? inside : !inside; }
        return compare(own, OPS[op] ?? '=', a);
      };
    } else if (/^(containsText|notContainsText|beginsWith|endsWith)$/.test(type)) {
      const want = (rule.getAttribute('text') ?? '').toLowerCase(); test = (cell) => { const own = (cell?.text ?? '').toLowerCase(); return type === 'containsText' ? own.includes(want) : type === 'notContainsText' ? !own.includes(want) : type === 'beginsWith' ? own.startsWith(want) : own.endsWith(want); };
    } else if (type === 'containsBlanks') test = (cell) => !cell?.text.trim(); else if (type === 'notContainsBlanks') test = (cell) => Boolean(cell?.text.trim());
    else if (type === 'top10') { const n = Number(rule.getAttribute('rank') ?? 10); const many = Math.max(1, Math.min(numbers.length, yes(rule, 'percent') ? Math.floor((numbers.length * n) / 100) : n)); const low = yes(rule, 'bottom'); const edge = low ? numbers[many - 1] : numbers[numbers.length - many]; test = (cell) => cell?.number !== undefined && (low ? cell.number <= edge : cell.number >= edge); }
    else if (type === 'aboveAverage' && !rule.getAttribute('stdDev')) { const mean = numbers.reduce((a, b) => a + b, 0) / (numbers.length || 1); const above = yes(rule, 'aboveAverage', true); const equal = yes(rule, 'equalAverage'); test = (cell) => cell?.number !== undefined && ((above ? cell.number > mean : cell.number < mean) || (equal && cell.number === mean)); }
    else if (type === 'duplicateValues' || type === 'uniqueValues') { const seen = new Map<string, number>(); for (const { cell } of cells) if (cell?.text) seen.set(cell.text.toLowerCase(), (seen.get(cell.text.toLowerCase()) ?? 0) + 1); test = (cell) => Boolean(cell?.text) && (seen.get(cell!.text.toLowerCase())! > 1) === (type === 'duplicateValues'); }
    else if (type === 'expression') {
      // The two that people use most: every other row, and one cell compared with something.
      const f = formulas[0] ?? ''; const every = /^MOD\((ROW|COLUMN)\(\),\s*(\d+)\)\s*=\s*(\d+)$/i.exec(f); const two = /^(.+?)\s*(<>|>=|<=|=|>|<)\s*(.+)$/.exec(f);
      if (every) test = (_, r, c) => (/row/i.test(every[1]) ? r + 1 : c + 1) % Number(every[2]) === Number(every[3]);
      else if (two && value(two[1], first.row, first.col) !== undefined && value(two[3], first.row, first.col) !== undefined) test = (_, r, c) => compare(value(two[1], r, c)!, two[2], value(two[3], r, c)!);
    }
    if (!test || !look) { skipped += 1; continue; }
    for (const { r, c, cell } of cells) if (test(cell, r, c)) merge(rows, r, c, look);
  }
  return skipped;
}

/** The colours of Excel's own table styles. False when this style is one we don't know. */
export function styleTable(table: Document, rows: Rows, theme: string[], tint: (hex: string, by: number) => string, rangeOf: (ref: string) => Span): boolean {
  const root = table.documentElement; const info = one(root, 'tableStyleInfo'); const name = info?.getAttribute('name') ?? '';
  if (!name || !info) return true;
  const m = /^TableStyle(Light|Medium)(\d+)$/.exec(name); if (!m) return false;
  const n = Number(m[2]) - 1; const family = Math.floor(n / 7); const main = n % 7 ? theme[3 + (n % 7)] ?? '4472C4' : '000000'; const light = m[1] === 'Light';
  const pale = (by: number) => (main === '000000' ? tint('D9D9D9', by > 0.7 ? 0 : -0.15) : tint(main, by)); const line = (hex: string) => `1px solid #${hex}`; const edge = line(main === '000000' ? '000000' : tint(main, 0.4));
  const { row, col, rows: count, cols } = rangeOf(root.getAttribute('ref') ?? 'A1'); const heads = Number(root.getAttribute('headerRowCount') ?? 1); const totals = Number(root.getAttribute('totalsRowCount') ?? 0); const striped = yes(info, 'showRowStripes'); const filled = light ? family === 1 : family < 3;
  for (let r = row; r < row + Math.min(count, 20_000); r += 1) for (let c = col; c < col + Math.min(cols, 400); c += 1) {
    const head = r < row + heads; const total = r >= row + count - totals; const odd = (r - row - heads) % 2 === 0; const look: Look = {}; const edges: NonNullable<Look['edges']> = {};
    if (head) { look.bold = true; if (filled) { look.fill = main; look.colour = 'FFFFFF'; } else { if (!light) look.fill = pale(0.8); edges.bottom = edge; } }
    else if (total) { look.bold = true; edges.top = '3px double #' + (main === '000000' ? '000000' : main); }
    else if (light) { if (striped && odd && family !== 1) look.fill = pale(0.8); } else if (family === 1 || family === 3) look.fill = pale(striped && odd ? 0.6 : 0.8); else if (striped && odd) look.fill = family === 2 ? 'D9D9D9' : pale(0.8);
    if ((c === col && yes(info, 'showFirstColumn')) || (c === col + cols - 1 && yes(info, 'showLastColumn'))) look.bold = true;
    if (light && family === 2) { edges.top = edge; edges.bottom = edge; edges.left = edge; edges.right = edge; }
    else if (!light && family === 1) { edges.top = line('FFFFFF'); edges.bottom = line('FFFFFF'); edges.left = line('FFFFFF'); edges.right = line('FFFFFF'); }
    else { if (family !== 2 && !light && !head) edges.bottom = edge; if (r === row) edges.top = edge; if (r === row + count - 1) edges.bottom = edge; if (c === col && (family === 0 && !light || light && family === 1)) edges.left = edge; if (c === col + cols - 1 && (family === 0 && !light || light && family === 1)) edges.right = edge; }
    if (Object.keys(edges).length) look.edges = edges;
    merge(rows, r, c, look, true);
  }
  return true;
}
