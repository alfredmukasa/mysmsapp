/** Settings, Privacy & security, File sharing: what always holds, and the few things that are a matter of taste. */
import { Ban, CalendarClock, ChevronLeft, Flag, KeyRound, MailCheck, ShieldCheck, SlidersHorizontal, Trash2, UserCheck } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ApiProblem, api, useConfig } from '../api/client';
import type { MySharing } from '../share/mine';
import { size } from '../workspace/plan';
import { usePageTitle } from '../workspace/usePageTitle';
import '../Styles/share.css';
import '../Styles/transfers.css';

export default function FileSharingPage() {
  usePageTitle('File sharing settings');
  const config = useConfig();
  const signedIn = Boolean(config?.user);
  const [me, setMe] = useState<MySharing | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (signedIn && config?.sharing) api<MySharing>('/sharing').then(setMe, () => setError('This page did not load. Try again.')); }, [signedIn, config?.sharing]);
  if (config === undefined) return <main className="ws ac" aria-busy="true" />;
  if (!config?.user) return <Navigate to="/signin?next=%2Faccount%2Ffile-sharing" replace />;
  if (!config.sharing) return <Navigate to="/account" replace />;
  const save = async (more: Partial<MySharing['prefs']>) => {
    if (!me) return;
    const before = me;
    setMe({ ...me, prefs: { ...me.prefs, ...more } }); setError(''); setSaved(false);
    try { setMe(await api<MySharing>('/sharing', { method: 'POST', json: { ...before.prefs, ...more } })); setSaved(true); } catch (e) { setMe(before); setError(e instanceof ApiProblem ? e.message : 'Check your internet and try again.'); }
  };
  const most = Math.max(...(me?.rules ?? config.sharing).days);
  const check = me?.check.status;
  const always: Array<[icon: typeof ShieldCheck, name: string, say: React.ReactNode, state: string, bad?: boolean]> = [
    [UserCheck, 'Who can send', 'Signed-in Premium members with a confirmed email.', me ? (me.premium && me.proven ? 'You can' : me.premium ? 'Confirm your email first' : 'Premium') : '', false],
    [MailCheck, 'Who can open', 'Only the people you invite. They need no account.', 'Invited only'],
    [Ban, 'Public access', 'No open links, no listings, no previews.', 'Always off'],
    [KeyRound, 'Code for each person', 'The link alone opens nothing. A new code goes to the invited address.', 'Always on'],
    [ShieldCheck, 'Malware check', 'Every file, before anybody is invited. It finds known malware, not everything.', check === 'down' ? 'Not working now' : 'Always on', check === 'down'],
    [CalendarClock, 'End date', `Files end after ${most} days at most. Nothing makes that longer.`, `${most} days at most`],
    [Trash2, 'Deletion', 'All our copies are deleted at the end, or when you say so.', 'Always on'],
    [Flag, 'Report abuse', 'On every link, even one that has ended.', 'Always on'],
  ];
  return (
    <main className="ws ac fs sh">
      <p className="fs-path"><Link to="/account#privacy"><ChevronLeft size={16} aria-hidden="true" />Privacy &amp; security</Link></p>
      <h1>File sharing</h1>
      {error && <p className="ws-notice" role="alert">{error}</p>}
      {me && !me.premium && <p className="ws-notice is-info">Sharing files is part of Premium. <Link to="/pricing">See plans</Link></p>}
      <section aria-labelledby="fs-always">
        <h2 id="fs-always">Always protected</h2>
        <p className="fs-lead">These protect you and the people you share with. Nobody can switch them off.</p>
        <ul className="fs-rows">
          {always.map(([Icon, name, say, state, bad]) => <li key={name}><Icon size={20} strokeWidth={1.7} aria-hidden="true" /><div><b>{name}</b><small>{say}</small></div><span className={`fs-state${bad ? ' is-bad' : ''}`}>{state}</span></li>)}
        </ul>
      </section>
      <section aria-labelledby="fs-mine">
        <h2 id="fs-mine"><SlidersHorizontal size={17} strokeWidth={1.8} aria-hidden="true" /> Your choices</h2>
        <p className="fs-lead">For new files. What you have already shared stays as it is.</p>
        <div className="sh-box sh-opts" aria-busy={!me}>
          <div><label htmlFor="fs-days">Delete after</label><span className="sh-pick fs-pick"><select id="fs-days" disabled={!me} value={me?.prefs.days ?? 7} onChange={(e) => { void save({ days: Number(e.target.value) }); }}>{config.sharing.days.map((d) => <option key={d} value={d}>{d} day{d > 1 ? 's' : ''}</option>)}</select></span></div>
          <label>Tell me about downloads<input type="checkbox" role="switch" disabled={!me} checked={me?.prefs.notify ?? false} onChange={(e) => { void save({ notify: e.target.checked }); }} /></label>
          <label>Delete once everybody has the files<input type="checkbox" role="switch" disabled={!me} checked={me?.prefs.early ?? false} onChange={(e) => { void save({ early: e.target.checked }); }} /></label>
        </div>
        <p className="fs-saved" role="status">{saved ? 'Saved' : ''}</p>
      </section>
      <p className="fs-more">
        {me && me.month.limit > 0 && <span>{size(me.month.used)} of {size(me.month.limit)} sent this month</span>}
        <Link to="/share">My transfers</Link><Link to="/policies/file-sharing">How it works</Link><Link to="/policies/acceptable-use">Rules</Link><Link to="/report">Report abuse</Link>
      </p>
    </main>
  );
}
