/** What happened to a file: one line, and the details for whoever wants them. */
import React, { Suspense, lazy, useId, useState } from 'react';
import { Check, ChevronDown, Columns2, TriangleAlert } from 'lucide-react';
import type { Loss } from '../office/book';
import type { Report, TextState } from './check';
import { MODES } from './ModeChoice';

const Compare = lazy(() => import('./Compare'));
const TEXT: Record<TextState, string> = { editable: 'Included', picture: 'In the picture', read: 'Read from a scan', missing: 'Some missing', none: 'None', unchecked: 'Not verified' };
const pair = (p?: [number, number]) => (p ? `${p[0]} of ${p[1]}` : '–');
const Note = ({ loss }: { loss: Loss }) => <p className="tl-note">{loss.where && <b>{loss.where}: </b>}{loss.what}{loss.fix && <> <span>{loss.fix}</span></>}</p>;

export function ReportCard({ report, file, output, onOriginal }: { report: Report; file: File; /** The finished file, when there is one to look at. */ output?: File; /** Converts it again as an exact copy. */ onOriginal?: () => void }) {
  const id = useId(); const [open, setOpen] = useState(false); const [comparing, setComparing] = useState(false); const { level } = report;
  const charts = report.rows.some((r) => r.charts); const pictures = report.rows.some((r) => r.pictures); const more = report.rows.length > 0 || report.changes.length > 0 || report.unchecked.length > 0;
  return (
    <div className="qy" data-quality={level}>
      {report.facts.length > 0 && level !== 'broken' && <p className="qy-facts">{level === 'good' ? <Check size={14} aria-hidden="true" /> : <TriangleAlert size={14} aria-hidden="true" />}<span>{level === 'check' && <b>Check this file. </b>}{report.facts.join(' · ')}</span></p>}
      {report.issues.slice(0, 6).map((l, i) => <Note key={i} loss={l} />)}
      {report.issues.length > 6 && <p className="tl-note">And {report.issues.length - 6} more.</p>}
      <div className="qy-go">
        {output && <button type="button" className="ws-ghost" onClick={() => setComparing(true)}><Columns2 size={14} aria-hidden="true" /> Compare</button>}
        {more && <button type="button" className="ws-ghost" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>Report <ChevronDown size={14} aria-hidden="true" /></button>}
        {onOriginal && level !== 'good' && report.mode && report.mode !== 'original' && <button type="button" className="ws-ghost" onClick={onOriginal}>Use {MODES.original.name}</button>}
      </div>
      <div id={id} className="qy-more" hidden={!open}>
        {report.rows.length > 0 && (
          <div className="qy-rows" tabIndex={0} role="region" aria-label="What arrived, place by place">
            <table>
              <thead><tr><th scope="col">Where</th><th scope="col">Text</th>{pictures && <th scope="col">Pictures</th>}{charts && <th scope="col">Charts</th>}</tr></thead>
              <tbody>{report.rows.slice(0, 200).map((r, i) => <tr key={i} className={r.look ? 'is-look' : undefined}><th scope="row">{r.name}</th><td>{TEXT[r.text]}</td>{pictures && <td>{pair(r.pictures)}</td>}{charts && <td>{pair(r.charts)}</td>}</tr>)}</tbody>
            </table>
            {report.rows.length > 200 && <p className="tl-hint">And {report.rows.length - 200} more.</p>}
          </div>
        )}
        {report.changes.map((l, i) => <Note key={i} loss={l} />)}
        {report.fonts.length > 0 && <p className="tl-hint"><b>Fonts.</b> {report.fonts.map(([from, to]) => `${from} → ${to}`).join(', ')}</p>}
        {report.unchecked.map((u) => <p key={u} className="tl-hint"><b>Not verified.</b> {u}</p>)}
        {report.repaired && <p className="tl-hint">Something went wrong the first time, so it was mended and checked again.</p>}
      </div>
      {comparing && output && <Suspense fallback={null}><Compare file={file} output={output} report={report} onHidden={() => setComparing(false)} /></Suspense>}
    </div>
  );
}
