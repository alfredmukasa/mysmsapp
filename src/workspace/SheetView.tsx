/** Shows a workbook as a table, so people can look at it or check what was found. */
import React, { useState } from 'react';
import { columnsOf, type Sheet } from './office/book';

const letter = (n: number): string => (n < 26 ? '' : letter(Math.floor(n / 26) - 1)) + String.fromCharCode(65 + (n % 26));

/** `most` rows and columns are drawn. A small one has no letters and numbers around it. */
export function SheetView({ sheets, most = [300, 60], small = false }: { sheets: Sheet[]; most?: [number, number]; small?: boolean }) {
  const [at, setAt] = useState(0);
  const sheet = sheets[Math.min(at, sheets.length - 1)];
  const rows = sheet.rows.slice(0, most[0]); const wide = Math.min(columnsOf(sheet), most[1]);
  const covered = new Set<string>(); const spans = new Map<string, { rows: number; cols: number }>();
  for (const s of sheet.spans ?? []) {
    if (s.row >= rows.length || s.col >= wide) continue;
    const [down, across] = [Math.min(s.rows, rows.length - s.row), Math.min(s.cols, wide - s.col)];
    spans.set(`${s.row},${s.col}`, { rows: down, cols: across });
    for (let r = s.row; r < s.row + down; r += 1) for (let c = s.col; c < s.col + across; c += 1) if (r !== s.row || c !== s.col) covered.add(`${r},${c}`);
  }
  return (
    <div className={`sv${small ? ' is-small' : ''}`}>
      {!small && sheets.length > 1 && (
        <div className="sv-tabs" role="group" aria-label="Sheets">
          {sheets.map((s, i) => <button key={i} type="button" className={i === at ? 'is-on' : ''} aria-pressed={i === at} onClick={() => setAt(i)}>{s.name}</button>)}
        </div>
      )}
      <div className="sv-scroll" {...(small ? {} : { tabIndex: 0, role: 'region', 'aria-label': `Table: ${sheet.name}` })}>
        <table>
          {!small && <thead><tr><th aria-hidden="true" />{Array.from({ length: wide }, (_, i) => <th key={i} scope="col">{letter(i)}</th>)}</tr></thead>}
          <tbody>
            {rows.map((row, r) => (
              <tr key={r} className={r < (sheet.head ?? 0) ? 'is-head' : ''}>
                {!small && <th scope="row">{r + 1}</th>}
                {Array.from({ length: wide }, (_, c) => {
                  if (covered.has(`${r},${c}`)) return null;
                  const cell = row[c]; const span = spans.get(`${r},${c}`);
                  return <td key={c} rowSpan={span?.rows} colSpan={span?.cols} className={`${cell?.number !== undefined ? 'is-number' : ''}${cell?.look?.bold ? ' is-bold' : ''}`}>{cell?.text}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!small && sheet.rows.length > rows.length && <p className="sv-more">The first {rows.length} of {sheet.rows.length.toLocaleString('en')} rows are shown.</p>}
    </div>
  );
}
