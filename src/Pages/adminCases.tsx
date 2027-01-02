/**
 * Reports about shared files, for the people who look after the site. They see facts about a transfer and never its
 * files: there is no way from here to open, download or name one. Each decision needs a reason and is written down.
 */
import { ChevronLeft } from 'lucide-react';
import React, { useCallback, useState } from 'react';
import { api } from '../api/client';
import { say } from '../workspace/account';
import { size } from '../workspace/plan';
import { Loading, Problem, useLoad } from './adminParts';

type Row = { id: string; number: string; source: 'report' | 'scanner'; category: string; severity: number; state: string; matched: boolean; assignee?: string; repeats: number; created: number; due: number; settled: number };
type Case = {
  id: string; number: string; source: string; category: string; severity: number; state: string; created: number; due: number; settled: number; repeats: number;
  details: { text?: string; contact?: string; name?: string; work?: string; role?: string; statements?: string };
  transfer: { state: string; files: Array<{ ext: string; size: number; state: string; reason: string; engine: string; signatures: number; checked_at: number }>; bytes: number; people: number; downloads: number; created: number; expires: number; held: boolean; closed: number; why: string; purged: number } | null;
  sender: { email: string; suspended: boolean; cases: number } | null;
  actions: Array<{ who: string; action: string; at: number; reason: string }>;
};
type Health = {
  offered: boolean; on: boolean; now: number; scanner: { ok: boolean; code: string; engine?: string; signatures?: number; at: number } | null;
  checks: Array<{ kind: string; count: number; say: string }>; alerts: Array<{ kind: string; since: number; count: number }>; tasks: Array<{ kind: string; state: string; n: number }>;
  today: { bytes: number; limit: number }; fileBytes: number; staleMs: number;
};

const ABOUT: Record<string, string> = { malware: 'Malware', phishing: 'Scam or phishing', privacy: 'Privacy', copyright: 'Copyright', harassment: 'Harassment', child_safety: 'Child safety', illegal: 'Illegal', other: 'Other' };
const LEVEL = ['', 'Urgent', 'High', 'Normal', 'Low'];
const STATE: Record<string, string> = { new: 'New', open: 'Being looked at', held: 'On hold', removed: 'Removed', resolved: 'Closed', appealed: 'Second look asked' };
const at = (ms: number) => (ms ? new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const late = (c: { due: number; settled: number }) => !c.settled && c.due < Date.now();
const BACK = '/settings/reports';

export function Reports() {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState('');
  const { data, error, reload } = useLoad(useCallback(() => api<{ now: number; cases: Row[] }>(`/admin/cases${all ? '?all=1' : ''}`), [all]));
  if (open) return <One id={open} onBack={() => { setOpen(''); reload(); }} />;
  return (
    <>
      <h2>Reports</h2>
      <label className="ca-all"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Also closed ones</label>
      {error ? <Problem e={error} back={BACK} /> : !data ? <Loading /> : !data.cases.length ? <p className="acc-small">{all ? 'No reports yet.' : 'Nothing to look at.'}</p> : (
        <ul className="ca-list">
          {data.cases.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => setOpen(c.id)}>
                <span><b>{ABOUT[c.category] ?? c.category}</b><small>{c.number}{c.source === 'scanner' ? ' · found by the scanner' : c.matched ? '' : ' · no transfer found'}{c.repeats ? ` · ${c.repeats + 1} times` : ''}</small></span>
                <span className={`adm-chip${c.severity === 1 && !c.settled ? ' adm-chip-suspended' : ''}`}>{LEVEL[c.severity]}</span>
                <span className="ca-state">{STATE[c.state] ?? c.state}<small className={late(c) ? 'is-bad' : ''}>{c.settled ? at(c.settled) : late(c) ? `Late since ${at(c.due)}` : `Before ${at(c.due)}`}</small></span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <HealthPart />
    </>
  );
}

type Action = 'assign' | 'hold' | 'restore' | 'remove' | 'suspend' | 'resolve' | 'reopen';
const DO: Record<Action, { label: string; say: string; red?: boolean }> = {
  assign: { label: 'Take it', say: '' },
  hold: { label: 'Put on hold', say: 'Nobody can open the files from now on. The end date stays the same.' },
  restore: { label: 'End the hold', say: 'Every file is checked for malware again first. Only if all are clean can people open them, and never after the end date.' },
  remove: { label: 'Delete the files', say: 'Nobody can open them any more, and our copies are deleted. This cannot be undone.', red: true },
  suspend: { label: 'Suspend the sender', say: 'They cannot use Stationarry, and nothing they shared opens.', red: true },
  resolve: { label: 'Close the report', say: 'You looked at it and nothing more is needed.' },
  reopen: { label: 'Open it again', say: 'It goes back to the list.' },
};
function One({ id, onBack }: { id: string; onBack: () => void }) {
  const { data, error, reload } = useLoad(useCallback(() => api<Case>(`/admin/cases/${id}`), [id]));
  const [doing, setDoing] = useState<Action | null>(null);
  const [reason, setReason] = useState('');
  /** Null until the server asks for the code from the inbox. */
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const act = async (action: Action, why: string, given = code) => {
    setBusy(true); setErr(null);
    try { await api(`/admin/cases/${id}`, { method: 'POST', json: { action, reason: why, ...(given ? { code: given } : {}) } }); setDoing(null); setReason(''); setCode(null); reload(); } catch (e) { setErr(e); if ((e as { code?: string }).code === 'staff_code') setCode(''); }
    setBusy(false);
  };
  const back = <button type="button" className="ca-back" onClick={onBack}><ChevronLeft size={17} aria-hidden="true" />Reports</button>;
  if (error) return <>{back}<Problem e={error} back={BACK} /></>;
  if (!data) return <>{back}<Loading /></>;
  const t = data.transfer;
  const live = Boolean(t && !t.closed && t.expires > Date.now());
  const can: Action[] = data.settled ? ['reopen'] : [
    ...(data.state === 'new' ? ['assign' as const] : []), ...(live && !t!.held ? ['hold' as const] : []), ...(live && t!.held ? ['restore' as const] : []), ...(live ? ['remove' as const] : []),
    ...(data.sender && !data.sender.suspended ? ['suspend' as const] : []), 'resolve',
  ];
  const d = data.details;
  return (
    <>
      {back}
      <h2>{ABOUT[data.category] ?? data.category} <small>{data.number}</small></h2>
      {data.category === 'child_safety' && <p className="ws-notice">Put the files on hold first. Do not try to open, copy or forward anything. Tell the police or your national hotline what the law there asks for, and write down what you did.</p>}
      <dl className="ca-facts">
        <div><dt>State</dt><dd>{STATE[data.state] ?? data.state}</dd></div>
        <div><dt>How urgent</dt><dd>{LEVEL[data.severity]}{late(data) ? ', late' : ''}</dd></div>
        <div><dt>Came in</dt><dd>{at(data.created)}{data.source === 'scanner' ? ', from the scanner' : data.repeats ? `, ${data.repeats + 1} times` : ''}</dd></div>
        <div><dt>{data.settled ? 'Closed' : 'Look at it before'}</dt><dd>{at(data.settled || data.due)}</dd></div>
      </dl>
      {d && (d.text || d.contact || d.work) && (
        <section className="acc-card"><h3>What was reported</h3>
          {d.text && <p className="ca-text">{d.text}</p>}
          <dl className="ca-facts">{d.work && <div><dt>Work</dt><dd>{d.work}</dd></div>}{d.name && <div><dt>Name</dt><dd>{d.name}{d.role ? `, ${d.role.toLowerCase()}` : ''}</dd></div>}{d.statements && <div><dt>Confirmed</dt><dd>{d.statements}</dd></div>}{d.contact && <div><dt>Contact</dt><dd>{d.contact}</dd></div>}</dl>
          {d.contact && <p className="acc-small">Never tell the sender who reported it.</p>}
        </section>
      )}
      <section className="acc-card"><h3>The files</h3>
        {!t ? <p className="acc-small">No transfer belongs to this report. The link may be old, mistyped or missing.</p> : (
          <>
            <dl className="ca-facts">
              <div><dt>State</dt><dd>{t.held ? 'On hold' : t.closed ? `Ended ${at(t.closed)}` : t.state}</dd></div><div><dt>{t.closed ? 'Would have ended' : 'Ends'}</dt><dd>{at(t.expires)}</dd></div>
              <div><dt>People invited</dt><dd>{t.people}</dd></div><div><dt>Downloads</dt><dd>{t.downloads}</dd></div><div><dt>Our copies</dt><dd>{t.purged ? `Deleted ${at(t.purged)}` : t.closed ? 'Being deleted' : size(t.bytes)}</dd></div>
            </dl>
            <ul className="adm-rows">{t.files.map((f, i) => <li key={i}><span>.{f.ext} · {size(f.size)}</span><span className="adm-dim">{f.state === 'clean' ? 'No malware detected' : f.state}{f.reason && ` · ${f.reason}`}{f.checked_at ? ` · ${at(f.checked_at)}` : ''}</span></li>)}</ul>
            <p className="acc-small">Names and contents are not shown, and cannot be opened from here.</p>
          </>
        )}
        {data.sender && <p className="ca-sender">Sent by <b>{data.sender.email}</b>{data.sender.suspended && ', suspended'}{data.sender.cases > 1 && `, ${data.sender.cases} reports in all`}</p>}
      </section>
      {err && !doing ? <Problem e={err} back={BACK} /> : null}
      <div className="ca-do">{can.map((a) => <button key={a} type="button" className={`ws-ghost${DO[a].red ? ' is-danger' : ''}`} disabled={busy} aria-expanded={a === 'assign' ? undefined : doing === a} onClick={() => { if (a === 'assign') void act(a, ''); else { setDoing(doing === a ? null : a); setErr(null); setCode(null); } }}>{DO[a].label}</button>)}</div>
      {doing && (
        <form className="acc-card ca-why" onSubmit={(e) => { e.preventDefault(); void act(doing, reason.trim()); }}>
          <h3>{DO[doing].label}</h3><p>{DO[doing].say}</p>
          <label htmlFor="ca-reason">Why?</label><textarea id="ca-reason" rows={2} minLength={3} maxLength={1000} required autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
          {!err ? null : (err as { code?: string }).code === 'staff_code' ? <p role="status">{say(err)}</p> : <Problem e={err} back={BACK} />}
          {code !== null && <><label htmlFor="ca-code">Code from your email</label><input id="ca-code" className="ca-code" inputMode="numeric" autoComplete="one-time-code" maxLength={11} required autoFocus value={code} onChange={(e) => setCode(e.target.value)} /><button type="button" className="ca-again" disabled={busy || reason.trim().length < 3} onClick={() => { void act(doing, reason.trim(), ''); }}>Send a new code</button></>}
          <button className={`ws-btn${DO[doing].red ? ' is-danger' : ''}`} disabled={busy || reason.trim().length < 3 || (code !== null && code.replace(/\D/g, '').length !== 8)}>{DO[doing].label}</button>
        </form>
      )}
      <section className="acc-card"><h3>What was done</h3>
        {!data.actions.length ? <p className="acc-small">Nothing yet.</p> : <ol className="ca-log">{data.actions.map((a, i) => <li key={i}><span><b>{a.who}</b> {DO[a.action as Action]?.label.toLowerCase() ?? a.action}{a.reason && <q>{a.reason}</q>}</span><time dateTime={new Date(a.at).toISOString()}>{at(a.at)}</time></li>)}</ol>}
      </section>
    </>
  );
}

const NAMES: Record<string, string> = { scanner: 'Malware scanner', signatures: 'Signatures up to date', backlog: 'Files checked in time', deletions: 'Files deleted in time', failures: 'Checks and emails', payments: 'Messages from Stripe', invitations: 'Number of invitations', downloads: 'Number of downloads', guesses: 'Wrong codes', reports: 'Reports in time' };
function HealthPart() {
  const { data, error } = useLoad(useCallback(() => api<Health>('/admin/sharing'), []));
  return (
    <section className="acc-card ca-health"><h3>File sharing</h3>
      {error ? <Problem e={error} back={BACK} /> : !data ? <Loading /> : (
        <>
          <p className="acc-small">{!data.offered ? 'Not offered on this copy of the site. Reports and deletion work anyway.' : data.on ? 'On. You can stop it under Services; reports and deletion go on.' : 'Stopped under Services. Nothing can be sent or opened; reports and deletion go on.'}</p>
          <ul className="adm-rows">{data.checks.map((c) => <li key={c.kind}><span><span className={`adm-dot${c.count ? ' is-bad' : ' is-on'}`} />{NAMES[c.kind] ?? c.kind}{c.count > 0 && <small className="ca-wrong">{c.say}</small>}</span><span className="adm-dim">{c.count ? 'Needs attention' : 'Fine'}</span></li>)}</ul>
          <dl className="ca-facts">
            <div><dt>Scanner</dt><dd>{!data.scanner ? 'Has not run yet' : `${data.scanner.ok ? 'Worked' : 'Failed'} ${at(data.scanner.at)}`}</dd></div>
            {data.scanner?.engine && <div><dt>Version</dt><dd>{data.scanner.engine}</dd></div>}
            {data.scanner?.signatures ? <div><dt>Signatures from</dt><dd>{at(data.scanner.signatures)}</dd></div> : null}
            <div><dt>Largest file</dt><dd>{size(data.fileBytes)}</dd></div><div><dt>Sent today</dt><dd>{size(data.today.bytes)} of {size(data.today.limit)}</dd></div>
          </dl>
        </>
      )}
    </section>
  );
}
