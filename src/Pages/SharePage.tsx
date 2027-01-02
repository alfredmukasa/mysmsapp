/** Share files with people by invitation. What is being prepared is on the left, everything that was shared is on the right. */
import { ChevronDown, Clock, LockKeyhole, Send, ShieldCheck, SlidersHorizontal, Users, X } from 'lucide-react';
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useConfig, type SharingRules } from '../api/client';
import { exactly, useTransfers, type MySharing } from '../share/mine';
import { MyTransfers } from '../share/MyTransfers';
import { Bar, CodeStep, FileRow, secondsLeft, useDropped } from '../share/parts';
import { becomesZip, cancel, pick, problemWith, send, setRules, unpick, usePicked, useSending, type Rules } from '../share/send';
import { withNext } from '../workspace/account';
import { TapBox } from '../workspace/DropBox';
import { useTouch } from '../workspace/useDrop';
import { FileIcon } from '../workspace/fileVisuals';
import { money, size } from '../workspace/plan';
import { usePageTitle } from '../workspace/usePageTitle';
import '../Styles/share.css';
import '../Styles/transfers.css';

export default function SharePage() {
  usePageTitle('Share files', 'Send files to the people you choose. Each one is checked for malware first, and deletes itself within a week.');
  const config = useConfig();
  const rules = config?.sharing;
  const signedIn = Boolean(config?.user);
  const now = useSending();
  const { files } = usePicked();
  const touch = useTouch();
  const mine = useTransfers(Boolean(rules) && signedIn);
  const [me, setMe] = useState<MySharing | null>(null);
  const load = useCallback(() => api<MySharing>('/sharing').then(setMe, () => undefined), []);
  useEffect(() => { if (rules && signedIn) void load(); else setMe(null); }, [rules, signedIn, load, config?.user?.tier]);
  const ready = Boolean(rules && me?.on && me.premium && me.proven);
  const over = useDropped((more) => { if (ready) pick(more); });
  const sent = now.step === 'sending' ? now.files : null;
  const left = useMemo(() => { const going = new Set(sent); return files.filter((f) => !going.has(f)); }, [files, sent]);

  if (config === undefined || (rules && signedIn && !me)) return <main className="ws sh" aria-busy="true" />;
  if (!rules) return <main className="ws sh"><div className="sh-stage sh-card sh-hi"><h1>Sharing files is off right now</h1><p>Please check back soon.</p></div></main>;
  const uploading = now.step === 'sending' ? mine?.transfers.find((t) => t.status === 'uploading' && t.created > Date.now() - 24 * 3_600_000 && t.count === (becomesZip(now.files, rules) ? 1 : now.files.length) && t.bytes === now.total)?.id : undefined;
  return (
    <main className={`ws sh ${signedIn ? 'is-page' : ''}`}>
      {signedIn && <header className="sh-top"><h1>Share files</h1><p>Only the people you invite can open them.</p></header>}
      <div className={signedIn ? 'sh-work' : 'sh-stage is-small'}>
        {!me?.premium ? <Offer signedIn={signedIn} rules={rules} cents={config?.plan?.tiers?.premium?.cents ?? 2500} />
          : !me.on ? <div className="sh-card sh-hi"><h1>Sharing is paused</h1><p>Nothing new can be sent, and links do not open for now.</p></div>
            : !me.proven ? (
              <div className="sh-card sh-hi"><h1>Confirm your email</h1><p>People you invite see <b>{me.email}</b> as the sender. We check once that it is yours.</p>
                <CodeStep path="/sharing/address" yes="Confirm" check={async (code) => { await api('/sharing/address/confirm', { method: 'POST', json: { code } }); await load(); }} />
              </div>
            ) : (
              <>
                {me.check.status === 'down' && <p className="ws-notice" role="status">The malware check isn’t working right now. You can send files, but nobody is invited until it is back.</p>}
                <TapBox art="share" small={Boolean(files.length)} over={over} onFiles={pick} title={touch ? 'Choose your files' : 'Drop files here'} hint={`Up to ${size(rules.fileBytes)} each`} />
                {now.step === 'sending' && (
                  <section className="sh-card" aria-label="Uploading">
                    <FileRow icon={<span className="sh-kind"><FileIcon name={now.files.length === 1 ? now.name : 'files.zip'} size={22} /></span>} name={now.name} small={now.getting ? (now.getting === 'zip' ? 'Putting them into one ZIP' : 'Making them smaller') : size(now.total)}><button type="button" className="sh-ic" aria-label="Stop" title="Stop" onClick={cancel}><X size={20} strokeWidth={1.8} /></button></FileRow>
                    <div className="sh-going"><Bar part={now.part} label={now.getting ? 'Getting ready' : 'Uploading'} /><div className="sh-meta"><span>{Math.floor(now.part * 100)}%</span><span>{now.waiting ? 'Waiting for the internet' : now.left ? secondsLeft(now.left) : ''}</span></div></div>
                    <p className="sh-note">Next, each file is checked for malware. Then people are invited.</p>
                  </section>
                )}
                {left.length > 0 && <Chosen files={left} me={me} next={now.step === 'sending'} />}
              </>
            )}
      </div>
      {signedIn && (mine ? <MyTransfers mine={mine} hide={uploading} canSend={ready} /> : <div className="sh-side" aria-busy="true" />)}
    </main>
  );
}

/** For people without Premium: what it does, before what it costs. */
function Offer({ signedIn, rules, cents }: { signedIn: boolean; rules: SharingRules; cents: number }) {
  return (
    <section className="sh-card sh-offer">
      <h1>Share files safely</h1>
      <ul>
        <li><Users size={19} strokeWidth={1.8} aria-hidden="true" />Only the people you invite can open them</li>
        <li><LockKeyhole size={19} strokeWidth={1.8} aria-hidden="true" />They confirm it’s them with a code by email</li>
        <li><ShieldCheck size={19} strokeWidth={1.8} aria-hidden="true" />Every file is checked for malware first</li>
        <li><Clock size={19} strokeWidth={1.8} aria-hidden="true" />Files are deleted after {Math.max(...rules.days)} days at most</li>
      </ul>
      <Link className="sh-main" to="/pricing">Get Premium, {money(cents)} a month</Link>
      <p className="sh-note">{signedIn ? <Link to="/account/file-sharing">How your files are protected</Link> : <>Have Premium? <Link to={withNext('/signin', '/share')}>Sign in</Link></>}</p>
    </section>
  );
}

/** More rows than this only make the page slow. All of them are sent. */
const MOST = 200;
/** What was chosen, who gets it, and for how long. During an upload these are the next ones. */
function Chosen({ files, me, next }: { files: File[]; me: MySharing; next: boolean }) {
  const now = useSending();
  const { rules } = usePicked();
  const [missing, setMissing] = useState<{ what: 'people' | 'agree' | 'files'; say: string } | null>(null);
  const wrong = useMemo(() => problemWith(files, me.rules), [files, me.rules]);
  const people = useRef<HTMLInputElement>(null);
  const agree = useRef<HTMLInputElement>(null);
  useEffect(() => { setMissing(null); }, [files, rules]);
  const days = rules.days ?? me.prefs.days;
  const go = () => {
    if (wrong) { setMissing({ what: 'files', say: wrong }); return; }
    if (people.current?.value.trim()) { setMissing({ what: 'people', say: 'Check the last email address.' }); people.current.focus(); return; }
    if (!rules.people.length) { setMissing({ what: 'people', say: 'Who is it for? Add an email address.' }); people.current?.focus(); return; }
    if (!rules.agree) { setMissing({ what: 'agree', say: 'Confirm that you may share these files.' }); agree.current?.focus(); return; }
    void send(me.rules);
  };
  return (
    <div className="sh-in">
      <div className="sh-sum"><h2>{files.length === 1 ? '1 file' : `${files.length.toLocaleString('en')} files`}{next && ' next'}</h2><span>{size(files.reduce((n, f) => n + f.size, 0))} total</span></div>
      <ul className="sh-box sh-chosen">
        {files.slice(0, MOST).map((f: File & { path?: string }) => <One key={`${f.path ?? f.webkitRelativePath ?? ''}${f.name} ${f.size} ${f.lastModified}`} file={f} />)}
        {files.length > MOST && <li className="sh-more">and {(files.length - MOST).toLocaleString('en')} more</li>}
      </ul>
      {wrong ? <p className="sh-err" role="alert">{wrong}</p> : becomesZip(files, me.rules) && <p className="sh-note is-left">They are sent as one ZIP.</p>}
      {!next && !wrong && (
        <>
          <To ref={people} most={me.rules.people} people={rules.people} set={(list) => setRules({ people: list })} bad={missing?.what === 'people' ? missing.say : ''} />
          <Options me={me} rules={rules} days={days} />
          <label className="sh-agree"><input ref={agree} type="checkbox" checked={Boolean(rules.agree)} aria-describedby={missing?.what === 'agree' ? 'sh-missing' : undefined} onChange={(e) => setRules({ agree: e.target.checked })} /><span>I may share these files, and they follow the <Link to="/policies/acceptable-use" target="_blank">rules</Link>.</span></label>
          {missing?.what === 'agree' && <p id="sh-missing" className="sh-err" role="alert">{missing.say}</p>}
          {now.step === 'failed' && <p className="sh-err" role="alert">{now.message}</p>}
          {now.step === 'failed' && now.code === 'premium_needed' ? <Link className="sh-main" to="/pricing">See plans</Link>
            : <button type="button" className="sh-main" onClick={go}><Send size={18} strokeWidth={2} aria-hidden="true" />{now.step === 'failed' ? 'Try again' : 'Send'}</button>}
          <p className="sh-safe"><ShieldCheck size={16} strokeWidth={1.9} aria-hidden="true" /><span>Checked for malware first. Opened only with a code we email to each person. <Link to="/account/file-sharing">How it works</Link></span></p>
        </>
      )}
    </div>
  );
}

/** One chosen file. A photo shows itself. */
function One({ file }: { file: File }) {
  const [look, setLook] = useState('');
  useEffect(() => {
    if (!/\.(jpe?g|png|gif|webp|avif|bmp)$/i.test(file.name) || file.size > 25 * 1024 ** 2) return undefined;
    const url = URL.createObjectURL(file); setLook(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <li>
      <span className="sh-thumb">{look ? <img src={look} alt="" decoding="async" loading="lazy" onError={() => setLook('')} /> : <FileIcon name={file.name} size={27} />}</span>
      <b title={file.name}>{file.name}</b><span className="sh-size">{size(file.size)}</span>
      <button type="button" className="sh-ic" aria-label={`Remove ${file.name}`} onClick={() => unpick(file)}><X size={17} strokeWidth={1.9} /></button>
    </li>
  );
}

const EMAIL = /^[^\s@<>"',;:\\()[\]]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
/** Email addresses, one by one or pasted all at once. */
const To = React.forwardRef<HTMLInputElement, { people: string[]; most: number; set: (people: string[]) => void; bad: string }>(({ people, most, set, bad }, ref) => {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const id = useId();
  const add = (value: string) => {
    const parts = value.split(/[\s,;]+/).filter(Boolean);
    if (!parts.length) { setError(''); return; }
    const good = parts.filter((x) => EMAIL.test(x)).map((x) => x.toLowerCase());
    const all = [...new Set([...people, ...good])];
    const rest = parts.filter((x) => !EMAIL.test(x));
    if (all.length > most) { setError(`You can share with up to ${most} people at a time.`); setText(value); return; }
    if (good.length) set(all);
    setText(rest.join(' ')); setError(rest.length ? `“${rest[0]}” is not an email address.` : '');
  };
  const says = error || bad;
  return (
    <div className="sh-to">
      <label htmlFor={id}>Send to</label>
      <div className="sh-box">
        {people.length > 0 && <ul aria-label="People">{people.map((p) => <li key={p}><span>{p}</span><button type="button" aria-label={`Remove ${p}`} onClick={() => set(people.filter((x) => x !== p))}><X size={14} strokeWidth={2.2} /></button></li>)}</ul>}
        <input ref={ref} id={id} type="email" multiple inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={people.length ? 'Add another' : 'Email address'} value={text} aria-invalid={Boolean(says)} aria-describedby={says ? `${id}e` : undefined}
          onChange={(e) => { const v = e.target.value; if (/[,;\s]/.test(v)) add(v); else { setText(v); setError(''); } }}
          onPaste={(e) => { const v = e.clipboardData.getData('text'); if (/[,;\s]/.test(v.trim())) { e.preventDefault(); add(`${text} ${v}`); } }}
          onBlur={() => add(text)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(text); } else if (e.key === 'Backspace' && !text && people.length) set(people.slice(0, -1)); }} />
      </div>
      {says && <p id={`${id}e`} className="sh-err" role="alert">{says}</p>}
    </div>
  );
});

const Switch = ({ text, on, set }: { text: string; on: boolean; set: (on: boolean) => void }) => <label>{text}<input type="checkbox" role="switch" checked={on} onChange={(e) => set(e.target.checked)} /></label>;
const Pick = ({ id, value, from, set }: { id: string; value: number; from: Array<[number, string]>; set: (v: number) => void }) => <span className="sh-pick"><select id={id} value={value} onChange={(e) => set(Number(e.target.value))}>{from.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select><ChevronDown size={15} strokeWidth={2.2} aria-hidden="true" /></span>;
/** How long, and behind More the rest. What is always so is not here, because nobody can change it. */
function Options({ me, rules, days }: { me: MySharing; rules: Rules; days: number }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="sh-box sh-opts">
      <div>
        <Clock size={19} strokeWidth={1.8} aria-hidden="true" /><label htmlFor={`${id}d`}>Deleted after</label>
        <Pick id={`${id}d`} value={days} set={(v) => setRules({ days: v })} from={me.rules.days.map((d) => [d, `${d} day${d > 1 ? 's' : ''}`])} />
        <button type="button" className="sh-set" aria-expanded={open} aria-controls={`${id}m`} aria-label="More settings" onClick={() => setOpen(!open)}><SlidersHorizontal size={18} strokeWidth={1.8} aria-hidden="true" /><span>More</span></button>
      </div>
      <div id={`${id}m`} className="sh-rest" hidden={!open}>
        <div><label htmlFor={`${id}l`}>Downloads for each person</label><Pick id={`${id}l`} value={rules.limit ?? me.rules.usualLimit} set={(v) => setRules({ limit: v })} from={me.rules.limits.map((n) => [n, String(n)])} /></div>
        <Switch text="Tell me about downloads" on={rules.notify ?? me.prefs.notify} set={(v) => setRules({ notify: v })} />
        <Switch text="Delete once everybody has the files" on={rules.early ?? me.prefs.early} set={(v) => setRules({ early: v })} />
        <Switch text="Make files smaller first" on={Boolean(rules.smaller)} set={(v) => setRules({ smaller: v })} />
        <p>If you send them now, they end around {exactly(Date.now() + days * 86_400_000)}.</p>
      </div>
    </div>
  );
}
