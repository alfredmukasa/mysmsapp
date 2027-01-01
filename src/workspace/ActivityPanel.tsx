/** The part of the account page that shows what someone has done and used on this device. */
import React, { useState } from 'react';
import { ChevronsDownUp, CirclePlay, IdCard, MessageSquareText, QrCode, RefreshCw, ScanLine, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { clearActivity, type Activity } from './activity';
import { size } from './plan';

type Place = { title: string; to: string; Icon: LucideIcon };
const PLACES = new Map<string, Place>([
  ['convert', { title: 'Convert', to: '/', Icon: RefreshCw }],
  ['passport-photo', { title: 'Passport photo', to: '/passport-photo', Icon: IdCard }],
  ['compress', { title: 'Compress', to: '/compress', Icon: ChevronsDownUp }],
  ['scan', { title: 'Scan a document', to: '/scan', Icon: ScanLine }],
  ['qr-code', { title: 'QR code', to: '/qr-code', Icon: QrCode }],
  ['video', { title: 'Video Studio', to: '/video-downloader', Icon: CirclePlay }],
  ['messages', { title: 'Messages', to: '/messages', Icon: MessageSquareText }],
]);
/** Work done with a tool that has since gone keeps its name, and leads to Convert. */
const placeOf = (id: string, name = 'Another tool'): Place => PLACES.get(id) ?? { title: name, to: '/', Icon: RefreshCw };

const words = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const ago = (at: number) => {
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 60) return 'just now';
  for (const [unit, len, max] of [['minute', 60, 3600], ['hour', 3600, 86_400], ['day', 86_400, 604_800]] as const) if (s < max) return words.format(-Math.floor(s / len), unit);
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};
const count = (n: number, one: string, more = `${one}s`) => <><strong>{n.toLocaleString()}</strong> <span>{n === 1 ? one : more}</span></>;

const TOP = 5;
const SHOWN = 6;
export function ActivityPanel({ email, activity }: { email: string; activity: Activity | null }) {
  const [all, setAll] = useState(false);
  const [sure, setSure] = useState(false);
  if (!activity?.jobs) {
    return (
      <div className="ac-empty">
        <p>Nothing yet. What you do while you are signed in shows up here.</p>
        <Link className="ws-btn ac-tiny" to="/">Convert a file</Link>
        <Link className="ws-btn ws-btn-line ac-tiny" to="/qr-code">Make a QR code</Link>
      </div>
    );
  }
  const used = Object.entries(activity.tools).sort((a, b) => b[1] - a[1]);
  const top = used.slice(0, TOP);
  const rest = used.slice(TOP).reduce((n, [, times]) => n + times, 0);
  const most = Math.max(...top.map(([, times]) => times), rest);
  const bar = (times: number) => ({ '--part': `${(times / most) * 100}%` } as React.CSSProperties);
  const list = all ? activity.last : activity.last.slice(0, SHOWN);
  return (
    <>
      <ul className="ac-did">
        <li>{count(activity.jobs, 'job done', 'jobs done')}</li>
        <li>{count(activity.files, 'file made', 'files made')}</li>
        <li><strong>{size(activity.bytes)}</strong> <span>made in total</span></li>
      </ul>
      <div className="ac-two">
        <div>
          <h3 className="ac-sub">Used most</h3>
          <ul className="ac-bars">
            {top.map(([id, times]) => {
              const { title, to } = placeOf(id, activity.last.find((d) => d.tool === id)?.what);
              return <li key={id} style={bar(times)}><Link to={to}>{title}</Link><b>{times === 1 ? '1 time' : `${times.toLocaleString()} times`}</b><i aria-hidden="true" /></li>;
            })}
            {rest > 0 && <li style={bar(rest)}><span>Other tools</span><b>{rest === 1 ? '1 time' : `${rest.toLocaleString()} times`}</b><i aria-hidden="true" /></li>}
          </ul>
        </div>
        <div>
          <h3 className="ac-sub">Latest</h3>
          <ul className="ac-last">
            {list.map((d, n) => {
              const { Icon } = placeOf(d.tool);
              return (
                <li key={`${d.at}-${n}`}>
                  <Icon size={18} strokeWidth={1.7} aria-hidden="true" />
                  <span><b title={d.name}>{d.name}</b><small>{d.what}{d.files > 1 && ` · ${d.files} files`} · <time dateTime={new Date(d.at).toISOString()}>{ago(d.at)}</time></small></span>
                  {d.bytes > 0 && <em>{size(d.bytes)}</em>}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <div className="ac-buttons">
        {activity.last.length > SHOWN && <button type="button" className="ws-ghost" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show the last ${activity.last.length}`}</button>}
        {sure ? (
          <>
            <button type="button" className="ws-ghost" onClick={() => { clearActivity(email); setSure(false); setAll(false); }}>Yes, clear it</button>
            <button type="button" className="ws-ghost" onClick={() => setSure(false)}>Keep it</button>
          </>
        ) : <button type="button" className="ws-ghost" onClick={() => setSure(true)}>Clear this list</button>}
      </div>
    </>
  );
}
