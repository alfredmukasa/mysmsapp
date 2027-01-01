/** The owner's admin panel: who is here, what they pay, what is running, and the keys that make it run. */
import React, { useCallback, useEffect, useState } from 'react';
import { Navigate, NavLink, useParams } from 'react-router-dom';
import {
  AlertTriangle, BarChart3, CreditCard, Flag, Gauge, KeyRound, LayoutDashboard, Loader2, ShieldCheck, Trash2, Users, X,
} from 'lucide-react';
import {
  adminContainer, adminDelete, adminGrant, adminOverview, adminPayments, adminPutSetting, adminReports, adminRevoke, adminSecrets, adminServices, adminSetSecret, adminSettleReport, adminSettings, adminSuspend, adminUsage, adminUsers, useConfig,
  type AdminOverview, type AdminPayments, type AdminReport, type AdminSecretKey, type AdminSecrets, type AdminServices, type AdminSetting, type AdminUsage, type AdminUser,
} from '../api/client';
import { say } from '../workspace/account';
import { size } from '../workspace/plan';

const money = (cents: number) => `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`;
const day = (ms: number) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const when = (iso: string) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

const SECTIONS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'people', label: 'People', icon: Users },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'usage', label: 'Usage', icon: BarChart3 },
  { id: 'reports', label: 'Reports', icon: Flag },
  { id: 'services', label: 'Services', icon: Gauge },
  { id: 'secrets', label: 'Keys & sign-in', icon: KeyRound },
  { id: 'config', label: 'Settings', icon: ShieldCheck },
] as const;

/** A friendly message, with a nudge to sign in again when the server asks for a fresh session. */
const trouble = (e: unknown): { message: string; reauth: boolean } => {
  const code = (e as { code?: string })?.code;
  return { message: say(e), reauth: code === 'reauth' };
};

function Loading() { return <div className="adm-load" role="status"><Loader2 className="adm-spin" size={18} aria-hidden /> Loading…</div>; }
function Problem({ e }: { e: unknown }) {
  const { message, reauth } = trouble(e);
  return (
    <p className="ws-notice" role="alert">{message}{reauth && <> <a href="/signin?next=%2Fsettings">Sign in again</a>.</>}</p>
  );
}

/** Loads a section's data and re-loads on demand. */
function useLoad<T>(fetcher: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    setData(null); setError(null);
    fetcher().then((d) => { if (live) setData(d); }).catch((e) => { if (live) setError(e); });
    return () => { live = false; };
  }, [nonce, fetcher]);
  return { data, error, reload };
}

export default function SettingsPage() {
  const config = useConfig();
  const { section = 'overview' } = useParams();
  if (config === undefined) return <main className="ws adm is-wide"><Loading /></main>;
  if (!config?.user) return <Navigate to="/signin?next=%2Fsettings" replace />;
  if (!config.user.admin) return <Navigate to="/" replace />;
  const shown = SECTIONS.filter((s) => s.id !== 'reports' || config.plan?.tiers?.premium); // only where files can be shared
  const current = shown.find((s) => s.id === section) ?? shown[0];
  return (
    <main className="ws adm is-wide">
      <header className="acc-head adm-head">
        <div><h1>Admin</h1><p>{config.user.email}</p></div>
      </header>
      <div className="adm-shell">
        <nav className="adm-nav" aria-label="Admin sections">
          {shown.map(({ id, label, icon: Icon }) => (
            <NavLink key={id} to={`/settings/${id}`} end={id === 'overview'} className={id === current.id ? 'is-on' : undefined}>
              <Icon size={17} strokeWidth={1.7} /> <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <section className="adm-panel" aria-live="polite">
          {current.id === 'overview' && <Overview />}
          {current.id === 'people' && <People />}
          {current.id === 'payments' && <Payments />}
          {current.id === 'usage' && <Usage />}
          {current.id === 'reports' && <Reports />}
          {current.id === 'services' && <Services />}
          {current.id === 'secrets' && <Secrets />}
          {current.id === 'config' && <Config />}
        </section>
      </div>
    </main>
  );
}

/* ---- Overview ---- */
function Overview() {
  const { data, error } = useLoad<AdminOverview>(adminOverview);
  if (error) return <Problem e={error} />;
  if (!data) return <Loading />;
  const byDay = new Map(data.signups.map((s) => [s.day, s.n]));
  const series = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10);
    return { day: d, n: byDay.get(d) ?? 0 };
  });
  const peak = Math.max(1, ...series.map((s) => s.n));
  const total = series.reduce((a, b) => a + b.n, 0);
  const tiles = [
    { label: 'People', value: data.users },
    { label: 'Paying', value: data.paying },
    { label: 'Complimentary', value: data.comp },
    { label: 'Free try used', value: data.freeUsed },
    { label: 'Jobs running now', value: data.running },
    { label: 'Conversions today', value: data.conversionsToday },
    { label: 'Monthly revenue', value: money(data.mrrCents), hint: `${data.paying} × ${money(data.priceCents)}` },
  ];
  return (
    <>
      <h2>Overview</h2>
      <div className="adm-tiles">
        {tiles.map((t) => <div key={t.label} className="adm-tile"><span className="adm-tile-n">{t.value}</span><span className="adm-tile-l">{t.label}</span>{t.hint && <span className="adm-tile-h">{t.hint}</span>}</div>)}
      </div>
      <div className="adm-two">
        <section className="acc-card">
          <h3>New sign-ups <small>(14 days)</small></h3>
          <div className="adm-bars" role="img" aria-label={`${total} sign-ups in the last 14 days`}>
            {series.map((s) => (
              <span key={s.day} className="adm-bar" style={{ height: `${Math.round((s.n / peak) * 100)}%` }} title={`${s.day}: ${s.n}`} />
            ))}
          </div>
        </section>
        <section className="acc-card">
          <h3>Latest sign-ups</h3>
          <ul className="adm-rows">
            {data.recent.length === 0 && <li className="acc-small">Nobody yet.</li>}
            {data.recent.map((r) => <li key={r.email + r.at}><span className="adm-email">{r.email}</span><span className="adm-dim">{when(r.at)}</span></li>)}
          </ul>
        </section>
      </div>
    </>
  );
}

/* ---- People ---- */
const PLAN_LABEL: Record<AdminUser['plan'], string> = { paid: 'Paid', comp: 'Complimentary', free: 'Free', 'free-used': 'Free used', suspended: 'Suspended' };
function People() {
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const { data, error, reload } = useLoad(useCallback(() => adminUsers(applied, status, page), [applied, status, page]));
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [confirmDel, setConfirmDel] = useState<AdminUser | null>(null);
  const [typed, setTyped] = useState('');

  const act = async (key: string, work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(key); setNote(''); setErr(null);
    try { await work(); reload(); } catch (e) { setErr(e); } finally { setBusy(''); }
  };
  return (
    <>
      <h2>People</h2>
      <form className="adm-filter" onSubmit={(e) => { e.preventDefault(); setPage(0); setApplied(q); }}>
        <input type="search" placeholder="Search email or name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} aria-label="Filter by status">
          <option value="">All</option>
          <option value="paid">Paid</option>
          <option value="free">Free</option>
          <option value="suspended">Suspended</option>
        </select>
      </form>
      {err ? <Problem e={err} /> : null}
      {note && <p className="ws-notice is-info" role="status">{note}</p>}
      {error ? <Problem e={error} /> : !data ? <Loading /> : (
        <>
          <div className="adm-table" role="table">
            <div className="adm-tr adm-th" role="row"><span>Person</span><span>Plan</span><span>Joined</span><span className="adm-actions-h">Actions</span></div>
            {data.rows.length === 0 && <p className="acc-small adm-empty">No one matches.</p>}
            {data.rows.map((u) => (
              <div className="adm-tr" role="row" key={u.id}>
                <span className="adm-person"><span className="adm-email">{u.email}{u.admin && <span className="adm-tag">admin</span>}</span>{u.name && <span className="adm-dim">{u.name}</span>}</span>
                <span><span className={`adm-chip adm-chip-${u.plan}`}>{PLAN_LABEL[u.plan]}</span>{u.paidUntil > Date.now() && <span className="adm-dim adm-until">till {day(u.paidUntil)}</span>}</span>
                <span className="adm-dim">{when(u.joined)}</span>
                <span className="adm-actions">
                  {!u.admin && (u.plan === 'paid' || u.plan === 'comp'
                    ? <button type="button" className="ws-ghost" disabled={!!busy} onClick={() => act(`rev${u.id}`, () => adminRevoke(u.id).then(() => setNote(`Ended the plan for ${u.email}.`)))}>End plan</button>
                    : <button type="button" className="ws-ghost" disabled={!!busy} onClick={() => act(`gr${u.id}`, () => adminGrant(u.id, 30).then(() => setNote(`Gave ${u.email} 30 days.`)))}>Grant 30d</button>)}
                  {!u.admin && <button type="button" className="ws-ghost" disabled={!!busy} onClick={() => act(`su${u.id}`, () => adminSuspend(u.id, !u.suspended).then(() => setNote(`${u.suspended ? 'Restored' : 'Suspended'} ${u.email}.`)))}>{u.suspended ? 'Restore' : 'Suspend'}</button>}
                  {!u.admin && <button type="button" className="ws-ghost is-danger" disabled={!!busy} onClick={() => { setConfirmDel(u); setTyped(''); }} aria-label={`Delete ${u.email}`}><Trash2 size={15} /></button>}
                </span>
              </div>
            ))}
          </div>
          <div className="adm-pager">
            <button type="button" className="ws-ghost" disabled={page === 0 || !!busy} onClick={() => setPage((p) => Math.max(0, p - 1))}>Previous</button>
            <span className="adm-dim">Page {page + 1}</span>
            <button type="button" className="ws-ghost" disabled={!data.more || !!busy} onClick={() => setPage((p) => p + 1)}>Next</button>
          </div>
        </>
      )}
      {confirmDel && (
        <div className="adm-modal" role="dialog" aria-modal="true" aria-label="Delete account">
          <div className="adm-modal-card">
            <button type="button" className="adm-modal-x" onClick={() => setConfirmDel(null)} aria-label="Close"><X size={18} /></button>
            <h3>Delete this account?</h3>
            <p className="adm-modal-text">This removes <strong>{confirmDel.email}</strong>, their files and transcripts, and ends any plan. It cannot be undone. Type the email to confirm.</p>
            <input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={confirmDel.email} aria-label="Type the email to confirm" autoComplete="off" />
            <div className="adm-modal-acts">
              <button type="button" className="ws-ghost" onClick={() => setConfirmDel(null)}>Cancel</button>
              <button type="button" className="ws-btn is-danger" disabled={typed !== confirmDel.email || busy === 'del'} onClick={() => act('del', () => adminDelete(confirmDel.id).then(() => { setNote(`Deleted ${confirmDel.email}.`); setConfirmDel(null); }))}>Delete for good</button>
            </div>
            {err ? <Problem e={err} /> : null}
          </div>
        </div>
      )}
    </>
  );
}

/* ---- Payments ---- */
function Payments() {
  const { data, error } = useLoad<AdminPayments>(adminPayments);
  if (error) return <Problem e={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <h2>Payments</h2>
      <div className="adm-tiles">
        <div className="adm-tile"><span className="adm-tile-n">{money(data.counts.mrrCents)}</span><span className="adm-tile-l">Monthly revenue</span></div>
        <div className="adm-tile"><span className="adm-tile-n">{data.counts.paying}</span><span className="adm-tile-l">Paying</span></div>
        <div className="adm-tile"><span className="adm-tile-n">{data.counts.comp}</span><span className="adm-tile-l">Complimentary</span></div>
        <div className="adm-tile"><span className="adm-tile-n">{data.counts.active}</span><span className="adm-tile-l">Active plans</span></div>
      </div>
      <p className="acc-small">{data.stripeLive ? 'Payments are connected. ' : 'Payments are not set up yet. '}
        For invoices, payouts and whether you are in test or live mode, open your <a href="https://dashboard.stripe.com" target="_blank" rel="noreferrer">Stripe dashboard</a>.</p>
      <div className="adm-table" role="table">
        <div className="adm-tr adm-th adm-pay" role="row"><span>Person</span><span>Status</span><span>Through</span><span>Via</span></div>
        {data.rows.length === 0 && <p className="acc-small adm-empty">No subscriptions yet.</p>}
        {data.rows.map((r) => (
          <div className="adm-tr adm-pay" role="row" key={r.email}>
            <span className="adm-email">{r.email}</span>
            <span><span className={`adm-chip ${r.paidUntil > Date.now() ? 'adm-chip-paid' : 'adm-chip-free'}`}>{r.cancelAtEnd ? 'Ending' : r.status}</span></span>
            <span className="adm-dim">{day(r.paidUntil)}</span>
            <span className="adm-dim">{r.comp ? 'Comp' : r.viaStripe ? 'Stripe' : '—'}</span>
          </div>
        ))}
      </div>
    </>
  );
}

/* ---- Usage ---- */
function Usage() {
  const { data, error } = useLoad<AdminUsage>(adminUsage);
  if (error) return <Problem e={error} />;
  if (!data) return <Loading />;
  const peak = Math.max(1, ...data.kinds.map((k) => k.n));
  return (
    <>
      <h2>Usage <small>today</small></h2>
      <div className="adm-two">
        <section className="acc-card">
          <h3>By tool</h3>
          <ul className="adm-meters">
            {data.kinds.length === 0 && <li className="acc-small">Nothing used yet today.</li>}
            {data.kinds.map((k) => <li key={k.kind}><span className="adm-meter-l">{k.kind}</span><span className="adm-meter-bar"><span style={{ width: `${Math.round((k.n / peak) * 100)}%` }} /></span><span className="adm-meter-n">{k.n}</span></li>)}
          </ul>
        </section>
        <section className="acc-card">
          <h3>Busiest people</h3>
          <ul className="adm-rows">
            {data.topUsers.length === 0 && <li className="acc-small">Nobody yet today.</li>}
            {data.topUsers.map((u) => <li key={u.email}><span className="adm-email">{u.email}</span><span className="adm-dim">{u.n}</span></li>)}
          </ul>
        </section>
      </div>
      <section className="acc-card">
        <h3>Jobs running now</h3>
        <ul className="adm-rows">
          {data.running.length === 0 && <li className="acc-small">Nothing is running.</li>}
          {data.running.map((j) => <li key={j.id}><span className="adm-email">{j.email}</span><span className="adm-dim">{j.status}</span></li>)}
        </ul>
      </section>
    </>
  );
}

/* ---- Reports ---- */
function Reports() {
  const { data, error, reload } = useLoad<{ rows: AdminReport[] }>(adminReports);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const settle = async (r: AdminReport, action: 'stop' | 'ignore') => {
    if (action === 'stop' && !window.confirm(`Stop the link to “${r.name}”? Nobody can open it again, and this cannot be undone.`)) return;
    setBusy(r.id); setErr(null);
    try { await adminSettleReport(r.id, action); reload(); } catch (e) { setErr(e); } finally { setBusy(''); }
  };
  if (error) return <Problem e={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <h2>Reports</h2>
      {err ? <Problem e={err} /> : null}
      {data.rows.length === 0 && <p className="acc-small">No shared file was reported.</p>}
      {data.rows.map((r) => (
        <section className="acc-card adm-report" key={r.id}>
          <h3>{r.name}</h3>
          <p className="adm-dim">{size(r.size)} · {r.email} · {r.stopped ? 'stopped' : `link ends ${day(r.expires)}`}</p>
          <ul>{r.reasons.map((text, i) => <li key={i}>{text}</li>)}</ul>
          <div className="adm-report-do">
            {!r.stopped && <button type="button" className="ws-btn" disabled={busy === r.id} onClick={() => { void settle(r, 'stop'); }}>Stop the link</button>}
            <button type="button" className="ws-ghost" disabled={busy === r.id} onClick={() => { void settle(r, 'ignore'); }}>{r.stopped ? 'Remove from this list' : 'Nothing wrong'}</button>
          </div>
        </section>
      ))}
    </>
  );
}

/* ---- Services ---- */
function Toggle({ on, busy, onChange, label }: { on: boolean; busy: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`adm-toggle${on ? ' is-on' : ''}`} disabled={busy} onClick={() => onChange(!on)}>
      <span className="adm-toggle-dot" />
    </button>
  );
}
function Services() {
  const { data, error, reload } = useLoad<AdminServices>(adminServices);
  const health = useLoad(adminContainer);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const set = async (key: string, value: string) => {
    if (busy) return;
    setBusy(key); setErr(null);
    try { await adminPutSetting(key, value); reload(); } catch (e) { setErr(e); } finally { setBusy(''); }
  };
  if (error) return <Problem e={error} />;
  if (!data) return <Loading />;
  const rows: { key: string; label: string; hint: string; on: boolean }[] = [
    { key: 'SERVICE_CONVERT', label: 'Convert files', hint: 'Images, documents and PDFs', on: data.services.convert },
    { key: 'SERVICE_VIDEO', label: 'Video & transcription', hint: 'Needs the media container', on: data.services.video },
    { key: 'SERVICE_MESSAGES', label: 'Messages & sharing', hint: 'Personalized share links', on: data.services.messages },
    ...(data.services.sharing === undefined ? [] : [{ key: 'SERVICE_SHARING', label: 'Share files', hint: 'While this is off, links do not open either', on: data.services.sharing }]),
  ];
  return (
    <>
      <h2>Services</h2>
      {err ? <Problem e={err} /> : null}
      <div className="adm-switches">
        {rows.map((r) => (
          <div className="adm-switch" key={r.key}>
            <div><span className="adm-switch-l">{r.label}</span><span className="adm-dim">{r.hint}</span></div>
            <Toggle on={r.on} busy={busy === r.key} label={r.label} onChange={(v) => set(r.key, v ? 'on' : 'off')} />
          </div>
        ))}
        <div className="adm-switch adm-switch-danger">
          <div><span className="adm-switch-l">Maintenance mode</span><span className="adm-dim">Pauses every tool with a friendly notice. The admin panel stays open.</span></div>
          <Toggle on={data.maintenance} busy={busy === 'MAINTENANCE'} label="Maintenance mode" onChange={(v) => set('MAINTENANCE', v ? 'on' : '')} />
        </div>
      </div>
      <section className="acc-card">
        <h3>Media container</h3>
        {health.error ? <p className="acc-small">Not reachable right now. On the free plan the container is off until you upgrade to Workers Paid.</p>
          : !health.data ? <Loading />
            : <p className="acc-text"><span className={`adm-dot${health.data.ok ? ' is-on' : ''}`} /> {health.data.ok ? 'Healthy and ready.' : `Status: ${health.data.status ?? 'unknown'}`}</p>}
      </section>
    </>
  );
}

/* ---- Secrets & sign-in ---- */
const SECRET_GROUPS: { title: string; feature: string; keys: AdminSecretKey[]; help?: React.ReactNode }[] = [
  { title: 'Google sign-in', feature: 'google', keys: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'] },
  { title: 'Apple sign-in', feature: 'apple', keys: ['APPLE_CLIENT_ID', 'APPLE_CLIENT_SECRET'] },
  { title: 'Facebook sign-in', feature: 'facebook', keys: ['FACEBOOK_CLIENT_ID', 'FACEBOOK_CLIENT_SECRET'] },
  { title: 'Stripe payments', feature: 'payments', keys: ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'] },
];
function SecretRow({ k, set, onSave, busy }: { k: AdminSecretKey; set: boolean; onSave: (v: string) => void; busy: boolean }) {
  const [v, setV] = useState('');
  return (
    <div className="adm-secret">
      <span className="adm-secret-k">{k} {set ? <span className="adm-chip adm-chip-paid">set</span> : <span className="adm-chip adm-chip-free">not set</span>}</span>
      <span className="adm-secret-in">
        <input type="password" value={v} onChange={(e) => setV(e.target.value)} placeholder={set ? 'Replace…' : 'Paste value'} autoComplete="off" spellCheck={false} aria-label={k} />
        <button type="button" className="ws-ghost" disabled={!v.trim() || busy} onClick={() => { onSave(v); setV(''); }}>Save</button>
      </span>
    </div>
  );
}
function Secrets() {
  const { data, error, reload } = useLoad<AdminSecrets>(adminSecrets);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const origin = window.location.origin;
  const save = async (k: AdminSecretKey, value: string) => {
    if (busy) return;
    setBusy(k); setNote(''); setErr(null);
    try { await adminSetSecret(k, value); setNote(`${k} saved. It takes about a minute to take effect.`); reload(); } catch (e) { setErr(e); } finally { setBusy(''); }
  };
  if (error) return <Problem e={error} />;
  if (!data) return <Loading />;
  const setKeys = new Set(data.secrets.filter((s) => s.set).map((s) => s.key));
  const features = data.features.split(',').filter(Boolean);
  return (
    <>
      <h2>Keys &amp; sign-in</h2>
      {!data.connected && (
        <p className="ws-notice" role="note"><AlertTriangle size={15} aria-hidden /> {data.error
          ? 'The Cloudflare token was not accepted. Check it and the account id, then try again.'
          : 'Connect a Cloudflare API token (Workers Scripts: Edit) with CF_API_TOKEN, CF_ACCOUNT_ID and CF_SCRIPT_NAME so keys set here save to the live Worker. Until then this shows only what is already deployed.'}</p>
      )}
      {note && <p className="ws-notice is-info" role="status">{note}</p>}
      {err ? <Problem e={err} /> : null}
      <p className="acc-small">Values are write-only: this never shows a key back. Use the Google Cloud redirect URI <code className="adm-code">{origin}/api/auth/callback/google</code>.</p>
      {SECRET_GROUPS.map((g) => {
        const deployOff = !features.includes(g.feature);
        return (
          <section className="acc-card" key={g.title}>
            <h3>{g.title}</h3>
            {deployOff && <p className="acc-small adm-warn"><AlertTriangle size={14} aria-hidden /> A key set here is cleared on the next full deploy unless <code className="adm-code">{g.feature === 'payments' ? 'PAYMENTS' : `${g.feature.toUpperCase()}_SIGN_IN`}=on</code> at deploy.</p>}
            {g.feature === 'apple' && <p className="acc-small">Apple’s web sign-in callback is not finished yet; the button shows but a login cannot complete.</p>}
            {g.keys.map((k) => <SecretRow key={k} k={k} set={setKeys.has(k)} busy={busy === k} onSave={(v) => save(k, v)} />)}
          </section>
        );
      })}
    </>
  );
}

/* ---- Settings ---- */
const SETTING_LABELS: Record<string, string> = {
  FREE_MAX_MB: 'Free try — max file (MB)', FREE_MAX_SECONDS: 'Free try — max recording (seconds)',
  FREE_LINKS_DAILY: 'Free video look-ups a day', FREE_SITE_DAILY: 'Free tries a day (whole site)',
  JOBS_USER_DAILY: 'Transcriptions a day (per person)', MEDIA_USER_DAILY: 'Video actions a day (per person)',
  CONVERT_USER_DAILY: 'Conversions a day (per person)', MAX_TRANSCRIBE_MB: 'Largest recording (MB)',
  MAX_CONVERT_MB: 'Largest file to convert (MB)', SHARE_SITE_DAILY: 'Shared messages a day (whole site)',
  MAIL_SITE_DAILY: 'Emails a day (whole site)', SUPPORT_EMAIL: 'Support email (shown on About)',
};
function SettingRow({ s, onSave, busy }: { s: AdminSetting; onSave: (v: string) => void; busy: boolean }) {
  const [v, setV] = useState(s.value);
  useEffect(() => { setV(s.value); }, [s.value]);
  if (s.kind === 'flag') return null; // flags live on the Services tab
  return (
    <div className="adm-set">
      <label>{SETTING_LABELS[s.key] ?? s.key}{s.overridden && <span className="adm-tag">changed</span>}</label>
      <span className="adm-set-in">
        <input type={s.kind === 'number' ? 'number' : 'text'} inputMode={s.kind === 'number' ? 'numeric' : undefined} min={0} value={v} onChange={(e) => setV(e.target.value)} aria-label={SETTING_LABELS[s.key] ?? s.key} />
        <button type="button" className="ws-ghost" disabled={v === s.value || busy} onClick={() => onSave(v.trim())}>Save</button>
      </span>
    </div>
  );
}
function Config() {
  const { data, error, reload } = useLoad<{ settings: AdminSetting[] }>(adminSettings);
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const save = async (key: string, value: string) => {
    if (busy) return;
    setBusy(key); setNote(''); setErr(null);
    try { await adminPutSetting(key, value); setNote(`${SETTING_LABELS[key] ?? key} saved.`); reload(); } catch (e) { setErr(e); } finally { setBusy(''); }
  };
  if (error) return <Problem e={error} />;
  if (!data) return <Loading />;
  return (
    <>
      <h2>Settings</h2>
      <p className="acc-small">These take effect within a minute, no deploy needed. Leave a box empty and save to return to the built-in default.</p>
      {note && <p className="ws-notice is-info" role="status">{note}</p>}
      {err ? <Problem e={err} /> : null}
      <section className="acc-card adm-sets">
        {data.settings.map((s) => <SettingRow key={s.key} s={s} busy={busy === s.key} onSave={(v) => save(s.key, v)} />)}
      </section>
    </>
  );
}
