import { Check, CreditCard, Folder, HardDrive, LogOut, Minus, Pencil, SlidersHorizontal, Smartphone } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { FaGoogleDrive } from 'react-icons/fa';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { api, priceOf, refreshConfig, useConfig } from '../api/client';
import { say } from '../workspace/account';
import { TIER_NAME, keptFor, maxPoints, minutes, money, planPoints, size, type Tier } from '../workspace/plan';
import { Field, Submit } from './AuthPage';

type Plan = { active: boolean; status: string; renews: number | null; ending: boolean; onSale: boolean };
type KindId = 'pdf' | 'document' | 'image' | 'media' | 'text';
type SaveTo = 'app' | 'device' | 'drive';
type Used = { used: number; limit: number };
/** Everything after `plan` arrives with the storage back end. Until then those sections stay hidden. */
type Account = {
  email: string; name: string; password: boolean; paid: boolean; freeLeft: boolean; free: { bytes: number; seconds: number }; plan: Plan;
  tier?: Tier; image?: string | null; since?: number;
  storage?: { used: number; limit: number; keepHours: number; kinds: Array<{ id: KindId; bytes: number; files: number }>; folders: Array<{ id: string; name: string; bytes: number; files: number; nextDelete: number | null }> };
  today?: { convert: Used; transcribe: Used; links: Used };
  saving?: { to: SaveTo; drive: { email: string | null } };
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
  text: { label: 'Text and transcripts', color: '#d4d4d8' },
};

/** The whole allowance as a sheet of blocks: each block is an equal share, coloured by what fills it. */
const BLOCKS = 120;
function StorageMap({ storage }: { storage: NonNullable<Account['storage']> }) {
  const cells: string[] = [];
  for (const k of storage.kinds) if (k.bytes) cells.push(...Array<string>(Math.max(1, Math.round((k.bytes / storage.limit) * BLOCKS))).fill(KIND[k.id].color));
  return (
    <div className="ac-map" role="img" aria-label={`${size(storage.used)} of ${size(storage.limit)} used`}>
      {Array.from({ length: BLOCKS }, (_, i) => <i key={i} style={cells[i] ? { background: cells[i] } : undefined} />)}
    </div>
  );
}

const Section = ({ id, title, note, children }: { id: string; title: string; note?: ReactNode; children: ReactNode }) => (
  <section className="ac-section" id={id} aria-labelledby={`${id}-title`}>
    <div className="ac-side"><h2 id={`${id}-title`}>{title}</h2>{note && <p>{note}</p>}</div>
    <div className="ac-body">{children}</div>
  </section>
);
const Points = ({ items }: { items: string[] }) => <ul className="acc-list">{items.map((t) => <li key={t}><Check size={16} aria-hidden="true" /> {t}</li>)}</ul>;
const YesNo = ({ yes }: { yes: boolean }) => (yes ? <><Check size={17} className="ac-yes" aria-hidden="true" /><span className="visually-hidden">Yes</span></> : <><Minus size={17} className="ac-no" aria-hidden="true" /><span className="visually-hidden">No</span></>);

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
  const [old, setOld] = useState('');
  const [fresh, setFresh] = useState('');
  const [ask, setAsk] = useState<'' | 'files' | 'account'>('');
  const [proof, setProof] = useState('');
  const notices = useRef<HTMLDivElement>(null);
  const signedIn = Boolean(config?.user);
  const justPaid = query.has('paid');

  const load = useCallback(() => api<Account>('/account').then(setAccount).catch((e) => setError(say(e))), []);
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);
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
        if (plan?.active) { setInfo('Thank you. Your monthly plan is on.'); await Promise.all([load(), refreshConfig()]); break; }
        if (n === 9) setInfo('Your payment is still being checked. This page will show the plan once it is through.');
        else await new Promise((r) => { setTimeout(r, 3000); });
      }
      if (live) setQuery({}, { replace: true });
    })();
    return () => { live = false; };
  }, [justPaid, signedIn, load, setQuery]);

  if (config === undefined) return <main className="ws acc"><div className="route-loading" role="status"><span className="route-spin" aria-hidden="true" />Loading…</div></main>;
  if (!config?.user) return <Navigate to="/signin?next=%2Faccount" replace />;

  const run = async (what: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(what); setError(''); setInfo('');
    try { await work(); } catch (e) { setError(say(e)); } finally { setBusy(''); }
  };
  const post = (path: string, json: object = {}) => api<{ url: string }>(path, { method: 'POST', json });
  const open = (what: 'checkout' | 'portal', plan?: Tier) => run(plan ?? what, async () => { window.location.assign((await post(`/billing/${what}`, plan ? { plan } : {})).url); });
  const leave = async () => { await refreshConfig(); navigate('/', { replace: true }); };
  const startEdit = () => { setName(account?.name ?? ''); setEditing(true); };
  const saveProfile = (e: FormEvent) => {
    e.preventDefault();
    void run('profile', async () => { await post('/auth/update-user', { name: name.trim() }); await Promise.all([load(), refreshConfig()]); setEditing(false); setInfo('Your name is saved.'); });
  };
  const changePassword = (e: FormEvent) => {
    e.preventDefault();
    void run('password', async () => {
      await post('/auth/change-password', { currentPassword: old, newPassword: fresh, revokeOtherSessions: true });
      setOld(''); setFresh(''); setInfo('Your password is changed, and your other devices are signed out.');
    });
  };
  const deleteAccount = (e: FormEvent) => {
    e.preventDefault();
    void run('delete', async () => { await post('/auth/delete-user', account?.password ? { password: proof } : {}); await leave(); });
  };
  const deleteFiles = () => run('files', async () => { await post('/account/files/delete'); await load(); setAsk(''); setInfo('Your stored files are deleted.'); });
  const saveTo = (to: SaveTo) => run('saving', async () => { await post('/account/saving', { to }); await load(); });
  const drive = (connected: boolean) => run('drive', async () => {
    const { url } = await post(`/connections/google-drive/${connected ? 'disconnect' : 'start'}`);
    if (!connected && url) window.location.assign(url); else await load();
  });
  const toggle = (what: 'files' | 'account') => { setProof(''); setAsk(ask === what ? '' : what); };

  const plan = account?.plan;
  const tiers = config.plan?.tiers;
  const tier: Tier = account?.tier ?? (account?.paid ? 'monthly' : 'free');
  const owing = plan?.status === 'past_due' || plan?.status === 'unpaid';
  const { storage, today, saving } = account ?? {};
  const fileLimit = tiers?.[tier].fileBytes;
  const docLimit = tier === 'free' ? account?.free.bytes ?? 0 : tier === 'max' && fileLimit ? fileLimit : config.uploads.maxConvertBytes;
  const mediaLimit = tier === 'free' ? account?.free.bytes ?? 0 : config.uploads.maxTranscribeBytes;
  const locked = tier === 'free' && !account?.freeLeft;
  const paidUse = (u?: Used) => (tier === 'free' ? (locked ? 'Free try used' : 'Included in your free try') : u ? `${u.used} of ${u.limit} used today` : 'Included');

  const services = [
    { name: 'Image and PDF tools', text: 'Convert, resize, merge, split, compress and read text from scans', state: 'No limit', on: true },
    { name: 'Message ideas and share links', text: 'Browse, copy and send messages as cards', state: 'No limit', on: true },
    { name: 'Office and photo formats', text: 'Word, Excel, PowerPoint, HEIC, RAW, PSD and TIFF to images or PDF', state: paidUse(today?.convert), on: !locked },
    { name: 'Transcripts', text: 'Turn recordings and videos into text', state: paidUse(today?.transcribe), on: !locked },
    { name: 'Video links', text: 'Look up and download from a link', state: tier === 'free' && today ? `${today.links.used} of ${today.links.limit} lookups today` : paidUse(today?.links), on: !locked },
  ];
  const kinds = [
    { name: 'PDF', formats: 'PDF', max: docLimit, compress: true, zip: true },
    { name: 'Images', formats: 'JPG, PNG, WebP, HEIC, TIFF, RAW, PSD', max: docLimit, compress: true, zip: true },
    { name: 'Office', formats: 'Word, Excel, PowerPoint, OpenDocument', max: docLimit, compress: false, zip: true },
    { name: 'Audio and video', formats: 'MP4, MOV, WebM, MP3, M4A, WAV', max: mediaLimit, compress: false, zip: false },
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

      {account && plan && (
        <>
          <Section id="plan" title="Subscription" note="Your plan and what you pay.">
            <div className="ac-plan">
              <div>
                <p className="ac-plan-name">{TIER_NAME[tier]} <span className={`acc-badge${owing ? '' : ' is-on'}`}>{owing ? 'Payment failed' : plan.ending ? 'Ending' : 'Current plan'}</span></p>
                <p className="ac-muted">
                  {owing ? 'Your last payment did not go through. Update your card to keep the plan.'
                    : tier === 'free' ? (account.freeLeft ? `You have 1 free try: a file up to ${size(account.free.bytes)}, or a recording up to ${minutes(account.free.seconds)}.` : 'You have used your free try.')
                      : !plan.active ? 'You are an administrator, so every tool is open to you.'
                        : plan.renews && (plan.ending ? `You can use everything until ${day(plan.renews)}. You will not be charged again.` : `Renews on ${day(plan.renews)}.`)}
                </p>
              </div>
              <p className="ac-cost"><strong>{tier === 'free' ? '$0' : tier === 'max' && tiers ? money(tiers.max.cents) : priceOf(config)}</strong> a month</p>
            </div>
            {(plan.active || owing) && <Submit type="button" className="ws-btn ac-btn" busy={busy === 'portal'} onClick={() => open('portal')}>{busy !== 'portal' && <CreditCard size={16} />} {owing ? 'Update card' : 'Change card or cancel'}</Submit>}

            {!owing && tier !== 'max' && (tier === 'free' || (tiers && plan.active)) && (
              <div className={`ac-offers${tier === 'free' && tiers ? ' is-two' : ''}`}>
                {tier === 'free' && (
                  <div className="ac-offer">
                    <h3>Monthly</h3><p className="ac-cost"><strong>{priceOf(config)}</strong> a month</p>
                    <Points items={planPoints(config)} />
                    {plan.onSale ? <Submit type="button" className="ws-btn ac-btn" busy={busy === 'monthly'} onClick={() => open('checkout', 'monthly')}>Get the monthly plan</Submit> : <p className="ac-muted">The monthly plan isn’t on sale yet.</p>}
                  </div>
                )}
                {tiers && (
                  <div className="ac-offer">
                    <h3>Max</h3><p className="ac-cost"><strong>{money(tiers.max.cents)}</strong> a month</p>
                    <Points items={maxPoints(config)} />
                    {plan.onSale ? <Submit type="button" className="ws-btn ws-btn-line ac-btn" busy={busy === 'max'} onClick={() => open('checkout', 'max')}>{tier === 'monthly' ? 'Upgrade to Max' : 'Get Max'}</Submit> : <p className="ac-muted">Max isn’t on sale yet.</p>}
                  </div>
                )}
              </div>
            )}
            {!owing && tier === 'free' && plan.onSale && <p className="ac-muted">Tax is added where the law asks for it. You pay on Stripe’s page, so your card details never reach this app.</p>}
          </Section>

          {storage && (
            <Section id="storage" title="Storage" note={`Storage here is temporary. Files are deleted ${keptFor(storage.keepHours)} after you add them.`}>
              <p className="ac-used"><strong>{size(storage.used)}</strong> of {size(storage.limit)} used <span>{size(Math.max(0, storage.limit - storage.used))} free</span></p>
              <StorageMap storage={storage} />
              <ul className="ac-kinds">
                {storage.kinds.map((k) => <li key={k.id} style={{ '--dot': KIND[k.id].color } as CSSProperties}><span>{KIND[k.id].label}</span><b>{size(k.bytes)}</b><small>{files(k.files)}</small></li>)}
              </ul>
              <h3 className="ac-sub">Active folders</h3>
              {storage.folders.length ? (
                <ul className="ac-rows">
                  {storage.folders.map((f) => (
                    <li key={f.id}><Folder size={19} strokeWidth={1.6} aria-hidden="true" />
                      <div><b>{f.name}</b><small>{files(f.files)}{f.nextDelete ? ` · next deletion in ${until(f.nextDelete)}` : ''}</small></div>
                      <span>{size(f.bytes)}</span></li>
                  ))}
                </ul>
              ) : <p className="ac-muted">No files stored right now. Files you upload or convert will appear here.</p>}
            </Section>
          )}

          {saving && (
            <Section id="saving" title="Where to save files" note="Choose where finished files go.">
              <fieldset className="ac-places" disabled={Boolean(busy)}>
                <legend className="visually-hidden">Where to save files</legend>
                {([
                  ['app', <HardDrive key="i" size={20} strokeWidth={1.6} />, 'My SMS App', storage ? `Kept for ${keptFor(storage.keepHours)}, then deleted` : 'Temporary storage'],
                  ['device', <Smartphone key="i" size={20} strokeWidth={1.6} />, 'This device', 'Saved to your phone or computer. No copy stays here'],
                  ['drive', <FaGoogleDrive key="i" size={19} />, 'Google Drive', saving.drive.email ? `Connected as ${saving.drive.email}` : 'Not connected'],
                ] as Array<[SaveTo, ReactNode, string, string]>).map(([id, icon, title, text]) => {
                  const off = id === 'drive' && !saving.drive.email;
                  return (
                    <div key={id} className="ac-place">
                      <label className={off ? 'is-off' : undefined}>
                        <input type="radio" name="save-to" checked={saving.to === id} disabled={off} onChange={() => saveTo(id)} />
                        {icon}<span><b>{title}</b><small>{text}</small></span>
                      </label>
                      {id === 'drive' && <button type="button" className="ws-ghost" onClick={() => drive(!off)}>{off ? 'Connect' : 'Disconnect'}</button>}
                    </div>
                  );
                })}
              </fieldset>
              <p className="ac-muted">My SMS App can only see the files it puts in your Drive, never the rest.</p>
            </Section>
          )}

          <Section id="services" title="Services" note="What is active on your account.">
            <ul className="ac-rows">
              {services.map((s) => (
                <li key={s.name} className={s.on ? undefined : 'is-off'}>{s.on ? <Check size={18} className="ac-yes" aria-hidden="true" /> : <Minus size={18} className="ac-no" aria-hidden="true" />}
                  <div><b>{s.name}</b><small>{s.text}</small></div>
                  <span>{s.state}</span></li>
              ))}
            </ul>
          </Section>

          <Section id="limits" title="File types and sizes" note={`The largest single file on the ${TIER_NAME[tier]} plan. ZIP packs several finished files into one download.`}>
            <table className="ac-table">
              <thead><tr><th scope="col">Type</th><th scope="col">Largest file</th><th scope="col">Compress</th><th scope="col">ZIP</th></tr></thead>
              <tbody>{kinds.map((k) => <tr key={k.name}><th scope="row">{k.name}<small>{k.formats}</small></th><td>{size(k.max)}</td><td><YesNo yes={k.compress} /></td><td><YesNo yes={k.zip} /></td></tr>)}</tbody>
            </table>
          </Section>

          <Section id="settings" title="Settings" note="Password and devices.">
            {account.password ? (
              <form className="acc-form ac-form" onSubmit={changePassword}>
                <input type="hidden" name="username" autoComplete="username" value={account.email} />
                <Field label="Current password" type="password" autoComplete="current-password" maxLength={128} value={old} onChange={(e) => setOld(e.target.value)} />
                <Field label="New password" hint={<em>at least 10 characters</em>} type="password" autoComplete="new-password" minLength={10} maxLength={128} value={fresh} onChange={(e) => setFresh(e.target.value)} />
                <Submit className="ws-btn ws-btn-line ac-btn" busy={busy === 'password'}>Change password</Submit>
              </form>
            ) : <p className="ac-muted">You sign in with Google, so there is no password here.</p>}
            <div className="ac-line">
              <div><b>Other devices</b><small>Sign out everywhere except here.</small></div>
              <button type="button" className="ws-ghost" disabled={Boolean(busy)} onClick={() => run('others', async () => { await post('/auth/revoke-other-sessions'); setInfo('Your other devices are signed out.'); })}>Sign out other devices</button>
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
