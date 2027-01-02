import { AudioLines, CirclePlay, Cloud, Download, ExternalLink, FileText, Folder, FolderOpen, Images, LogOut, MessageSquareText, Pencil, Share2, SlidersHorizontal, Smartphone, Trash2 } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { FaDropbox, FaGoogleDrive } from 'react-icons/fa';
import { Link, Navigate, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { API_BASE_URL } from '../apiConfig';
import { api, leavingNow, priceOf, refreshConfig, useConfig } from '../api/client';
import { onWindow, openWindow } from '../api/from';
import { going, type Mine, type Transfer } from '../share/mine';
import { FOLDER, folderOf, loadKept, useKept, type FolderId, type KeptFile } from '../api/kept';
import { say } from '../workspace/account';
import { ActivityPanel } from '../workspace/ActivityPanel';
import { clearActivity, useActivity } from '../workspace/activity';
import { RANK, TIER_NAME, keptFor, money, size, type Tier } from '../workspace/plan';
import { Devices } from '../workspace/Devices';
import { Field, Submit } from './AuthPage';

type Plan = { active: boolean; status: string; renews: number | null; ending: boolean; onSale: boolean };
type KindId = 'pdf' | 'document' | 'image' | 'media' | 'text';
type SaveTo = 'app' | 'device' | 'drive';
type Used = { used: number; limit: number };
/** Everything after `plan` arrives with the storage back end. Until then those sections stay hidden. */
type Account = {
  email: string; name: string; password: boolean; paid: boolean; freeLeft: boolean; free: { bytes: number; seconds: number }; plan: Plan;
  tier?: Tier; image?: string | null; since?: number;
  storage?: { used: number; limit: number; keepHours: number; kinds: Array<{ id: KindId; bytes: number; files: number }> };
  today?: { convert: Used; transcribe: Used; links: Used };
  saving?: { to: SaveTo; drive: { email: string | null } };
  clouds?: Array<{ id: 'dropbox' | 'onedrive'; name: string; connected: boolean }>;
};

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
const until = (ms: number) => { const h = Math.max(1, Math.round((ms - Date.now()) / 3_600_000)); return h < 48 ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.round(h / 24)} days`; };
const initials = (name: string, email: string) => (name.trim() || email).split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const KIND: Record<KindId, { label: string; color: string }> = {
  pdf: { label: 'PDFs', color: '#f25c54' },
  document: { label: 'Office files', color: '#4a8bf5' },
  image: { label: 'Images', color: '#b48cf2' },
  media: { label: 'Audio and video', color: '#3ebd7a' },
  text: { label: 'Text', color: 'var(--press-hover)' },
};

/** The whole allowance as a sheet of blocks: each block is an equal share, coloured by what fills it. */
const BLOCKS = 60;
function StorageMap({ storage }: { storage: NonNullable<Account['storage']> }) {
  const cells: string[] = [];
  for (const k of storage.kinds) if (k.bytes) cells.push(...Array<string>(Math.max(1, Math.round((k.bytes / storage.limit) * BLOCKS))).fill(KIND[k.id].color));
  return (
    <div className="ac-map" role="img" aria-label={`${size(storage.used)} of ${size(storage.limit)} used`}>
      {Array.from({ length: BLOCKS }, (_, i) => <i key={i} style={cells[i] ? { background: cells[i] } : undefined} />)}
    </div>
  );
}

type DriveFile = { id: string; name: string; size: number; by: string | null };
/** One folder: files that are kept here, files sent with a link, or files this app put in the person's Google Drive. */
type Inside = { key: string; name: string; note: string; bytes: number; kept?: KeptFile[]; drive?: DriveFile[] };
const add = (list: Array<{ size: number }>) => list.reduce((n, f) => n + f.size, 0);
/** Opens to show its files, each with a way to get it. Shared files have a page of their own. */
function FolderRow({ folder: f, onChange }: { folder: Inside; onChange: () => Promise<unknown> }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState('');
  const list = f.kept ?? f.drive;
  const remove = async (id: string) => { try { await api(`/uploads/${id}`, { method: 'DELETE' }); setProblem(''); await onChange(); } catch (e) { setProblem(say(e)); } };
  return (
    <li className="ac-folder">
      <button type="button" aria-expanded={list ? open : undefined} onClick={() => (list ? setOpen(!open) : navigate('/share'))}>
        {f.drive ? <FaGoogleDrive size={17} aria-hidden="true" /> : <Folder size={19} strokeWidth={1.6} aria-hidden="true" />}
        <span><b>{f.name}</b><small>{f.note}</small></span>
        <em>{size(f.bytes)}</em>
      </button>
      {open && problem && <p className="ac-muted" role="alert">{problem}</p>}
      {open && list && (
        <ul>
          {f.kept?.map((x) => (
            <li key={x.id}>
              <span><b>{x.name}</b><small>{size(x.size)} · deleted in {until(x.deletesAt)}</small></span>
              <a href={`${API_BASE_URL}/account/files/${x.id}`} download={x.name} aria-label={`Download ${x.name}`}><Download size={17} strokeWidth={1.7} /></a>
              <button type="button" aria-label={`Delete ${x.name}`} onClick={() => remove(x.id)}><Trash2 size={17} strokeWidth={1.7} /></button>
            </li>
          ))}
          {f.drive?.map((x) => (
            <li key={x.id}>
              <span><b>{x.name}</b><small>{size(x.size)}</small></span>
              <a href={`https://drive.google.com/file/d/${encodeURIComponent(x.id)}/view`} target="_blank" rel="noopener noreferrer" aria-label={`Open ${x.name} in Google Drive`}><ExternalLink size={17} strokeWidth={1.7} /></a>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

const Section = ({ id, title, note, children }: { id: string; title: string; note?: ReactNode; children: ReactNode }) => (
  <section className="ac-section" id={id} aria-labelledby={`${id}-title`}>
    <div className="ac-side"><h2 id={`${id}-title`}>{title}</h2>{note && <p>{note}</p>}</div>
    <div className="ac-body">{children}</div>
  </section>
);

export default function AccountPage() {
  const config = useConfig();
  const navigate = useNavigate();
  const [query, setQuery] = useSearchParams();
  const [account, setAccount] = useState<Account | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [old, setOld] = useState('');
  const [fresh, setFresh] = useState('');
  const [ask, setAsk] = useState<'' | 'files' | 'account'>('');
  const [proof, setProof] = useState('');
  const notices = useRef<HTMLDivElement>(null);
  const signedIn = Boolean(config?.user);
  const activity = useActivity(config?.user?.email ?? '');
  const justPaid = query.has('paid');
  const managed = query.has('managed');
  const drivePart = query.get('drive');

  const [inDrive, setInDrive] = useState<{ files: DriveFile[]; problem?: string } | null>(null);
  const load = useCallback(() => api<Account>('/account').then(setAccount).catch((e) => setError(say(e))), []);
  // What is in the folders: files that are kept here, and files that are shared, where that is switched on.
  const kept = useKept();
  const [sent, setSent] = useState<Transfer[]>([]);
  // `config` is asked for again when somebody comes back to this tab, so what is shown here is fresh then too.
  useEffect(() => {
    if (!config?.user) return;
    void load(); void loadKept();
    if (config.sharing) void api<Mine>('/transfers').then((r) => setSent(r.transfers.filter(going)), () => undefined);
  }, [config, load]);
  const driveOf = account?.saving?.drive.email;
  useEffect(() => {
    if (!driveOf) { setInDrive(null); return undefined; }
    let gone = false;
    api<{ files: DriveFile[] }>('/account/drive').then((r) => { if (!gone) setInDrive(r); }, (e) => { if (!gone) setInDrive({ files: [], problem: say(e) }); });
    return () => { gone = true; };
  }, [driveOf, config]);
  /** Places to add files from. The other site asks for permission in a small window of its own. */
  const [asking, setAsking] = useState('');
  useEffect(() => (asking ? onWindow(asking, () => { setAsking(''); void load(); }, () => { void load(); }) : undefined), [asking, load]);
  // The page is long, so an answer to a button far down must still be seen.
  useEffect(() => { if (error || info) notices.current?.scrollIntoView({ block: 'nearest' }); }, [error, info]);

  // Back from paying: ask until Stripe says the plan is on, for up to half a minute.
  useEffect(() => {
    if (!justPaid || !signedIn) return undefined;
    let live = true;
    void (async () => {
      setInfo('Checking your payment…');
      for (let n = 0; live && n < 10; n += 1) {
        const plan = await api<Plan>('/billing/refresh', { method: 'POST', json: {} }).catch(() => null);
        if (!live) return;
        if (plan?.active) { setInfo('Thank you. Your plan is on.'); await Promise.all([load(), refreshConfig()]); break; }
        if (n === 9) setInfo('Your payment is still being checked. This page will show the plan once it is through.');
        else await new Promise((r) => { setTimeout(r, 3000); });
      }
      // They may have moved on meanwhile; tidying the address then would bring them back here.
      if (live && window.location.pathname === '/account') setQuery({}, { replace: true });
    })();
    return () => { live = false; };
  }, [justPaid, signedIn, load, setQuery]);

  // Back from changing the card or cancelling: show what is true now, also when Stripe's message is still on its way.
  useEffect(() => {
    if (!managed || !signedIn) return;
    void (async () => {
      await api('/billing/refresh', { method: 'POST', json: {} }).catch(() => null);
      await Promise.all([load(), refreshConfig()]);
      if (window.location.pathname === '/account') setQuery({}, { replace: true });
    })();
  }, [managed, signedIn, load, setQuery]);

  // A link to one part of this page, like /account#saving. That part is only there once everything has arrived.
  const { hash } = useLocation();
  const arrived = Boolean(account);
  useEffect(() => { if (arrived && hash) document.getElementById(hash.slice(1))?.scrollIntoView(); }, [arrived, hash]);

  // Back from Google.
  useEffect(() => {
    if (!drivePart) return;
    if (drivePart === 'connected') setInfo('Google Drive is connected. Finished files will be saved there, in a folder called Stationarry.');
    else setError(drivePart === 'cancelled' ? 'Google Drive was not connected, because the permission was not given.' : 'Google Drive could not be connected. Try again.');
    setQuery({}, { replace: true });
  }, [drivePart, setQuery]);

  if (config === undefined) return <main className="ws acc"><div className="route-loading" role="status"><span className="route-spin" aria-hidden="true" />Loading…</div></main>;
  if (!config?.user) return <Navigate to="/signin?next=%2Faccount" replace />;

  const run = async (what: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what); setError(''); setInfo('');
    try { await work(); } catch (e) { setError(say(e)); } finally { setBusy(''); }
  };
  const post = (path: string, json: object = {}) => api<{ url: string }>(path, { method: 'POST', json });
  const portal = () => run('portal', async () => { window.location.assign((await post('/billing/portal')).url); });
  const leave = async () => { leavingNow(); await refreshConfig(); navigate('/', { replace: true }); };
  const startEdit = () => { setName(account?.name ?? ''); setEditing(true); };
  const saveProfile = (e: FormEvent) => {
    e.preventDefault();
    void run('profile', async () => { await post('/account/name', { name: name.trim() }); await Promise.all([load(), refreshConfig()]); setEditing(false); setInfo('Your name is saved.'); });
  };
  const changePassword = (e: FormEvent) => {
    e.preventDefault();
    void run('password', async () => {
      await post('/auth/change-password', { currentPassword: old, newPassword: fresh, revokeOtherSessions: true });
      setOld(''); setFresh(''); setPasswordOpen(false); setInfo('Your password is changed, and your other devices are signed out.');
    });
  };
  const deleteAccount = (e: FormEvent) => {
    e.preventDefault();
    void run('delete', async () => { await post('/auth/delete-user', account?.password ? { password: proof } : {}); if (config.user) clearActivity(config.user.email); await leave(); });
  };
  const deleteFiles = () => run('files', async () => { await post('/account/files/delete'); await refresh(); setAsk(''); setInfo('Your stored files are deleted.'); });
  const saveTo = (to: SaveTo) => run('saving', async () => {
    // Shown at once; what the server says replaces it.
    setAccount((a) => (a?.saving ? { ...a, saving: { ...a.saving, to } } : a));
    try { await post('/account/saving', { to }); } finally { await Promise.all([load(), refreshConfig()]); }
  });
  const drive = (connected: boolean) => run('drive', async () => {
    const { url } = await post(`/connections/google-drive/${connected ? 'disconnect' : 'start'}`);
    if (!connected && url) window.location.assign(url); else await Promise.all([load(), refreshConfig()]);
  });
  const toggle = (what: 'files' | 'account') => { setProof(''); setAsk(ask === what ? '' : what); };

  const plan = account?.plan;
  const tiers = config.plan?.tiers;
  const tier: Tier = account?.tier ?? (account?.paid ? 'monthly' : 'free');
  const owing = plan?.status === 'past_due' || plan?.status === 'unpaid';
  const cloud = (id: 'dropbox' | 'onedrive', connected: boolean) => {
    if (!connected) { const mark = crypto.randomUUID(); openWindow(id, mark); setAsking(mark); return; }
    void run('cloud', async () => { await post(`/from/${id}/disconnect`); await load(); });
  };
  const { storage, today, saving } = account ?? {};
  const now = Date.now();
  const inFolder = (id: FolderId): Inside[] => {
    const here = (kept ?? []).filter((f) => f.deletesAt > now && folderOf(f) === id);
    const there = (inDrive?.files ?? []).filter((f) => f.by === id);
    const links = id === 'share' ? sent.filter((f) => f.expires > now) : [];
    const next = (ends: number[]) => `${files(ends.length)} · ${until(Math.min(...ends))} left`;
    return [
      ...(here.length ? [{ key: id, name: FOLDER[id], note: next(here.map((f) => f.deletesAt)), bytes: add(here), kept: here }] : []),
      ...(links.length ? [{ key: 'links', name: FOLDER[id], note: next(links.map((f) => f.expires)), bytes: links.reduce((n, f) => n + f.bytes, 0) }] : []),
      ...(there.length ? [{ key: `drive ${id}`, name: FOLDER[id], note: `${files(there.length)} · Google Drive`, bytes: add(there), drive: there }] : []),
    ];
  };
  // Files that went to Google Drive before they were marked with their tool.
  const unmarked = (inDrive?.files ?? []).filter((f) => !f.by || !(f.by in FOLDER));
  const folders = [
    ...(Object.keys(FOLDER) as FolderId[]).flatMap(inFolder),
    ...(unmarked.length ? [{ key: 'drive', name: 'Google Drive', note: files(unmarked.length), bytes: add(unmarked), drive: unmarked }] : []),
  ];
  const refresh = () => Promise.all([load(), loadKept()]);
  const gift = account?.paid && (!plan?.active || plan.status === 'comp'); // an administrator, or a plan somebody gave them
  const canGrow = !owing && (tier === 'free' || Boolean(RANK[tier] < RANK[tiers?.premium ? 'premium' : tiers ? 'max' : 'monthly'] && plan?.active && !gift));
  const docLimit = tiers?.[tier]?.convertBytes ?? (tier === 'free' ? account?.free.bytes ?? 0 : config.uploads.maxConvertBytes);
  const mediaLimit = tier === 'free' ? account?.free.bytes ?? 0 : config.uploads.maxTranscribeBytes;
  const locked = tier === 'free' && !account?.freeLeft;
  const paidUse = (u?: Used) => (tier === 'free' ? (locked ? 'Free try used' : '1 free try') : u ? `${u.used} of ${u.limit} today` : 'Included');

  const services = [
    { Icon: Images, name: 'Images and PDFs', state: 'No limit', on: true },
    { Icon: MessageSquareText, name: 'Messages', state: 'No limit', on: true },
    { Icon: Share2, name: 'Share links', state: 'Kept 24 hours', on: true },
    { Icon: FileText, name: 'Office and photos', state: paidUse(today?.convert), on: !locked },
    { Icon: AudioLines, name: 'Transcripts', state: paidUse(today?.transcribe), on: !locked },
    { Icon: CirclePlay, name: 'Video links', state: tier === 'free' && today ? `${today.links.used} of ${today.links.limit} today` : paidUse(today?.links), on: !locked },
  ];
  const kinds = [
    { name: 'PDF', formats: 'Merge and split', max: docLimit, extras: 'Compress and ZIP' },
    { name: 'Images', formats: 'JPG, PNG, WebP, HEIC, TIFF, RAW, PSD', max: docLimit, extras: 'Compress and ZIP' },
    { name: 'Office', formats: 'Word, Excel, PowerPoint', max: docLimit, extras: 'ZIP' },
    { name: 'Audio and video', formats: 'MP4, MOV, WebM, MP3, M4A, WAV', max: mediaLimit, extras: 'Turn into text' },
  ];

  return (
    <main className="ws ac">
      <h1 className="visually-hidden">Your account</h1>
      <header className="ac-profile">
        {account?.image ? <img className="ac-face" src={account.image} alt="" referrerPolicy="no-referrer" /> : <span className="ac-face" aria-hidden="true">{initials(config.user.name ?? '', config.user.email)}</span>}
        <div className="ac-who">
          {account?.name && <p className="ac-name">{account.name}</p>}
          <p>{config.user.email}</p>
          {account && <p>{account.password ? 'Signs in with email' : 'Signs in with Google'}{account.since ? ` · Member since ${day(account.since)}` : ''}</p>}
        </div>
        <div className="ac-acts">
          {config.user.admin && <Link to="/settings" className="ws-ghost"><SlidersHorizontal size={15} /> Admin</Link>}
          <button type="button" className="ws-ghost" disabled={!account || Boolean(busy)} aria-expanded={editing} onClick={() => (editing ? setEditing(false) : startEdit())}><Pencil size={15} /> Edit name</button>
          <button type="button" className="ws-ghost" disabled={Boolean(busy)} onClick={() => run('out', async () => { await post('/auth/sign-out'); await leave(); })}><LogOut size={15} /> Sign out</button>
        </div>
        {editing && (
          <form className="acc-form ac-edit" onSubmit={saveProfile}>
            <Field label="Your name" name="name" autoComplete="name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            <Submit busy={busy === 'profile'}>Save</Submit>
          </form>
        )}
      </header>
      <div ref={notices} className="ac-notices">
        {error && <p className="ws-notice" role="alert">{error}</p>}
        {info && <p className="ws-notice is-info" role="status">{info}</p>}
      </div>

      <Section id="activity" title="Your activity" note="What you have done and used on this device. The list stays in this browser and is not sent to us.">
        <ActivityPanel email={config.user.email} activity={activity} />
      </Section>

      {account && plan && (
        <>
          <Section id="plan" title="Subscription">
            <div className="ac-plan">
              <div>
                <p className="ac-plan-name">{TIER_NAME[tier]} subscription{(owing || plan.ending) && <span className={`acc-badge${owing ? '' : ' is-on'}`}>{owing ? 'Payment failed' : 'Ending'}</span>}</p>
                {tier !== 'free' && (
                  <p className="ac-muted">
                    {owing ? 'Your last payment did not go through. Update your card to keep the plan.'
                      : !plan.active ? 'You are an administrator, so every tool is open to you.'
                        : plan.renews && (plan.ending ? `You can use everything until ${day(plan.renews)}. You will not be charged again.` : `${gift ? 'Given to you until' : 'Renews on'} ${day(plan.renews)}.`)}
                  </p>
                )}
              </div>
              <p className="ac-cost"><strong>{tier === 'free' || (gift && !owing) ? '$0' : tiers?.[tier] ? money(tiers[tier].cents) : priceOf(config)}</strong>{tier !== 'free' && !gift && ' a month'}</p>
            </div>
            {(owing || canGrow) && <div className="ac-buttons">
              {canGrow && <Link className="ws-btn ac-tiny" to="/pricing">Upgrade</Link>}
              {owing && <Submit type="button" className="ws-btn ws-btn-line ac-tiny" busy={busy === 'portal'} onClick={portal}>Update card</Submit>}
            </div>}
          </Section>

          {storage && (
            <Section id="storage" title="Storage" note={driveOf ? `Files in Cloud are deleted after ${keptFor(storage.keepHours)}. Files in Google Drive stay, and take no room here.` : `Storage here is temporary. Files are deleted ${keptFor(storage.keepHours)} after you add them.`}>
              <div className="ac-split">
                <div className="ac-usage">
                  <p className="ac-used"><strong>{size(storage.used)}</strong> of {size(storage.limit)} used <span>{size(Math.max(0, storage.limit - storage.used))} free</span></p>
                  <StorageMap storage={storage} />
                  <ul className="ac-kinds">
                    {storage.kinds.map((k) => <li key={k.id} style={{ '--dot': KIND[k.id].color } as CSSProperties}><span>{KIND[k.id].label}</span><b>{size(k.bytes)}</b><small>{files(k.files)}</small></li>)}
                  </ul>
                </div>
                <div className="ac-folders">
                  <h3 className="ac-sub">Active folders</h3>
                  {folders.length ? (
                    <ul className="ac-rows">
                      {folders.map((f) => (
                        <FolderRow key={f.key} folder={f} onChange={refresh} />
                      ))}
                    </ul>
                  ) : (
                    <div className="ac-none">
                      <FolderOpen size={38} strokeWidth={1.2} aria-hidden="true" />
                      <p>{!kept || (driveOf && !inDrive) ? 'Looking for your files…' : 'No files stored right now.'}</p>
                      {saving?.to === 'device' && <small>New files stay on your device. <a href="#saving">Change</a></small>}
                    </div>
                  )}
                  {inDrive?.problem && <p className="ac-muted" role="alert">{inDrive.problem}</p>}
                </div>
              </div>
            </Section>
          )}

          {saving && (
            <Section id="saving" title="Where to save files">
              <fieldset className="ac-places" disabled={Boolean(busy)}>
                <legend className="visually-hidden">Where to save files</legend>
                {([
                  ['app', <Cloud key="i" size={21} strokeWidth={1.6} />, 'Cloud'],
                  ['device', <Smartphone key="i" size={21} strokeWidth={1.6} />, 'Devices'],
                  ['drive', <FaGoogleDrive key="i" size={19} />, 'Google Drive'],
                ] as Array<[SaveTo, ReactNode, string]>).map(([id, icon, title]) => {
                  const off = id === 'drive' && !saving.drive.email;
                  return (
                    <div key={id} className="ac-place">
                      <label className={off ? 'is-off' : undefined}>
                        <input type="radio" name="save-to" checked={saving.to === id} disabled={off} onChange={() => saveTo(id)} />
                        <i aria-hidden="true">{icon}</i><b>{title}</b>
                      </label>
                      {id === 'app' && storage && <small>Kept for {keptFor(storage.keepHours)}, then deleted</small>}
                      {id === 'drive' && <button type="button" className="ws-ghost" onClick={() => drive(!off)}>{off ? 'Connect' : 'Disconnect'}</button>}
                    </div>
                  );
                })}
              </fieldset>
            </Section>
          )}

          {Boolean(account?.clouds?.length) && (
            <Section id="clouds" title="Where to add files from">
              <div className="ac-places">
                {account!.clouds!.map(({ id, name, connected }) => (
                  <div key={id} className="ac-place is-cloud">
                    <i aria-hidden="true">{id === 'dropbox' ? <FaDropbox size={20} /> : <Cloud size={21} strokeWidth={1.6} />}</i><b>{name}</b>
                    <button type="button" className="ws-ghost" disabled={Boolean(busy)} onClick={() => cloud(id, connected)} aria-label={`${connected ? 'Disconnect' : 'Connect'} ${name}`}>{connected ? 'Disconnect' : 'Connect'}</button>
                  </div>
                ))}
              </div>
            </Section>
          )}

          <Section id="services" title="Services">
            <ul className="ac-tiles">
              {services.map((s) => (
                <li key={s.name} className={s.on ? undefined : 'is-off'}><s.Icon size={20} strokeWidth={1.6} aria-hidden="true" /><b>{s.name}</b><small>{s.state}</small></li>
              ))}
            </ul>
            <h3 className="ac-sub">File types and sizes</h3>
            <ul className="ac-tiles is-two">
              {kinds.map((k) => (
                <li key={k.name}><b>{k.name}</b><strong>Up to {size(k.max)}</strong><small>{k.formats}</small><small>{k.extras}</small></li>
              ))}
            </ul>
          </Section>

          <Section id="settings" title="Settings">
            {account.password ? (
              <div className="ac-line">
                <div><b>Password</b></div>
                <button type="button" className="ws-ghost" aria-expanded={passwordOpen} onClick={() => { setOld(''); setFresh(''); setPasswordOpen(!passwordOpen); }}>{passwordOpen ? 'Cancel' : 'Edit password'}</button>
                {passwordOpen && (
                  <form className="acc-form ac-confirm" onSubmit={changePassword}>
                    <input type="hidden" name="username" autoComplete="username" value={account.email} />
                    <Field label="Current password" type="password" autoComplete="current-password" maxLength={128} value={old} onChange={(e) => setOld(e.target.value)} />
                    <Field label="New password" hint={<em>at least 10 characters</em>} type="password" autoComplete="new-password" minLength={10} maxLength={128} value={fresh} onChange={(e) => setFresh(e.target.value)} />
                    <Submit className="ws-btn ac-tiny" busy={busy === 'password'}>Save password</Submit>
                  </form>
                )}
              </div>
            ) : <p className="ac-muted">You sign in with Google, so there is no password here.</p>}
            {/* Small and apart from the plan, but always here and named for what it does. A failed payment asks for a card up there. */}
            {plan.active && !gift && !owing && (
              <div className="ac-line">
                <div><b>Payment</b></div>
                <button type="button" className="ac-quiet" disabled={Boolean(busy)} onClick={portal}>{plan.ending ? 'Keep plan or change card' : 'Change card or cancel'}</button>
              </div>
            )}
            <Devices />
          </Section>

          <Section id="privacy" title="Privacy &amp; security">
            {config.sharing && (
              <div className="ac-line">
                <div><b>File sharing</b><small>What protects the files you share, and your choices</small></div>
                <Link className="ws-ghost" to="/account/file-sharing">Open</Link>
              </div>
            )}
            <div className="ac-line">
              <div><b>Your data</b><small>What we keep, and for how long</small></div>
              <Link className="ws-ghost" to="/policies/privacy">Read</Link>
            </div>
          </Section>

          <Section id="danger" title="Danger zone" note="These cannot be undone.">
            <div className="ac-danger">
              {storage && (
                <div className="ac-line">
                  <div><b>Delete stored files</b><small>Removes everything in your folders now. Your account stays.</small></div>
                  <button type="button" className="ws-ghost" disabled={!storage.used} aria-expanded={ask === 'files'} onClick={() => toggle('files')}>Delete files</button>
                  {ask === 'files' && <div className="ac-confirm"><p>Delete {size(storage.used)} of files for good?</p><Submit type="button" className="ws-btn ac-btn is-red" busy={busy === 'files'} onClick={deleteFiles}>Delete my files</Submit></div>}
                </div>
              )}
              <div className="ac-line">
                <div><b>Delete this account</b><small>Removes your account, files and transcripts{plan.active ? ', and ends your plan today' : ''}.</small></div>
                <button type="button" className="ws-ghost" aria-expanded={ask === 'account'} onClick={() => toggle('account')}>Delete account</button>
                {ask === 'account' && (
                  <form className="ac-confirm acc-form" onSubmit={deleteAccount}>
                    {account.password
                      ? <Field label="Your password" type="password" autoComplete="current-password" maxLength={128} value={proof} onChange={(e) => setProof(e.target.value)} />
                      : <Field label="Type DELETE to confirm" name="confirm" autoComplete="off" pattern="DELETE" title="Type DELETE in capital letters" value={proof} onChange={(e) => setProof(e.target.value)} />}
                    <Submit className="ws-btn ac-btn is-red" busy={busy === 'delete'}>Delete my account</Submit>
                  </form>
                )}
              </div>
            </div>
          </Section>
        </>
      )}
    </main>
  );
}
