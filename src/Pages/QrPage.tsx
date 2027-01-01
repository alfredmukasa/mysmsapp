/** Makes QR codes. The code holds the words themselves, so it never expires and nothing is sent anywhere. */
import React, { useEffect, useRef, useState } from 'react';
import { MotionConfig, motion } from 'framer-motion';
import { AtSign, Briefcase, Building2, Check, Contact, Copy, Download, Globe, KeyRound, Link as LinkIcon, type LucideIcon, Mail, Phone, QrCode, ShieldCheck, Type, User, Wifi } from 'lucide-react';
import { noteDone } from '../workspace/activity';
import { AreaBox, Choice, Field, TextBox, Tick } from '../workspace/fields';
import { PageTop } from '../workspace/PageTop';
import { EMPTY, fullLink, payload, qrCanvas, qrSvg, scanWarning, type QrFields, type QrKind, type QrLook } from '../workspace/qr';
import { usePageTitle } from '../workspace/usePageTitle';

const KINDS: Array<{ id: QrKind; label: string; Icon: LucideIcon; does: string }> = [
  { id: 'link', label: 'Link', Icon: LinkIcon, does: 'Opens a web page.' },
  { id: 'contact', label: 'Contact card', Icon: Contact, does: 'Saves a person to the phone’s contacts.' },
  { id: 'email', label: 'Email', Icon: Mail, does: 'Starts an email that is ready to send.' },
  { id: 'phone', label: 'Phone', Icon: Phone, does: 'Calls a number.' },
  { id: 'wifi', label: 'Wi-Fi', Icon: Wifi, does: 'Joins a Wi-Fi network without typing the password.' },
  { id: 'text', label: 'Text', Icon: Type, does: 'Shows your words on the screen.' },
];
type Boxed = [keyof QrFields, string, LucideIcon, { placeholder?: string; inputMode?: 'url' | 'email' | 'tel'; half?: boolean; hint?: string }?];
const FORMS: Record<Exclude<QrKind, 'text' | 'wifi'>, Boxed[]> = {
  link: [['link', 'Web address', Globe, { placeholder: 'www.example.com/menu', inputMode: 'url', hint: 'For example: www.example.com/menu' }]],
  email: [['to', 'Write to', AtSign, { placeholder: 'name@example.com', inputMode: 'email', half: true }], ['subject', 'Subject', Type, { placeholder: 'Booking for Friday', half: true }]],
  phone: [['phone', 'Phone number', Phone, { placeholder: '+1 902 555 0100', inputMode: 'tel', hint: 'Start with + and the country code, so it works from anywhere.' }]],
  contact: [
    ['first', 'First name', User, { placeholder: 'Grace', half: true }], ['last', 'Last name', User, { placeholder: 'Okello', half: true }],
    ['company', 'Company', Building2, { placeholder: 'Lakeside Dental', half: true }], ['role', 'Job title', Briefcase, { placeholder: 'Office manager', half: true }],
    ['cphone', 'Phone', Phone, { placeholder: '+1 902 555 0100', inputMode: 'tel', half: true }], ['cemail', 'Email', Mail, { placeholder: 'grace@example.com', inputMode: 'email', half: true }],
    ['site', 'Website', Globe, { placeholder: 'https://www.example.com', inputMode: 'url', hint: 'For example: https://www.example.com' }],
  ],
};
/** Dark squares on a light background, which every phone can read. */
const PAIRS: Array<[string, string, string]> = [['Black', '#000000', '#ffffff'], ['Navy', '#14285a', '#ffffff'], ['Forest', '#0f4a33', '#f1faf4'], ['Wine', '#6b1230', '#fff5f6'], ['Plum', '#43206b', '#f8f3ff'], ['Coffee', '#4a2c17', '#fdf6ec']];

/** What scanning it will do, in words, so a wrong address is noticed before it is printed. */
const sumUp = (kind: QrKind, f: QrFields) => ({
  link: `Opens ${fullLink(f.link)}`, text: 'Shows your words', wifi: `Joins ${f.ssid}`, email: `Writes to ${f.to.trim()}`, phone: `Calls ${f.phone.trim()}`,
  contact: `Saves ${[f.first, f.last].map((s) => s.trim()).filter(Boolean).join(' ') || f.company.trim()} as a contact`,
}[kind]);

const Swatch = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => (
  <label className="qr-swatch"><input type="color" value={value} onChange={(e) => onChange(e.target.value)} /><span>{label}<small>{value.toUpperCase()}</small></span></label>
);

/** What a person types for each kind of code. The first ones are always there; the rest follow once something is typed. */
const TYPED: Record<QrKind, Array<keyof QrFields>> = { link: ['link'], text: ['text'], wifi: ['ssid', 'password'], email: ['to', 'subject', 'body'], phone: ['phone'], contact: ['first', 'last', 'company', 'role', 'cphone', 'cemail', 'site'] };
const FIRST: Partial<Record<QrKind, number>> = { contact: 2, email: 1 };

const LINE = 'Make a code for a link, Wi-Fi, a contact card and more.';

const QrPage = () => {
  usePageTitle('QR code', LINE);
  const [kind, setKind] = useState<QrKind>('link');
  const [f, setF] = useState<QrFields>(EMPTY);
  const [look, setLook] = useState<QrLook>({ dark: '#000000', paper: '#ffffff', size: 1024, level: 'M' });
  const [made, setMade] = useState<{ png: string; svg: string; blob: Blob; svgBlob: Blob } | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [begun, setBegun] = useState(false); // a box that is being emptied must not vanish under the cursor
  const urls = useRef<string[]>([]);
  const free = () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current = []; };
  useEffect(() => free, []);
  const set = (k: keyof QrFields) => (v: string) => { setF((now) => ({ ...now, [k]: v })); setBegun(true); };
  const typed = TYPED[kind].some((k) => f[k].trim());
  const more = typed || begun;
  const box = ([k, label, Icon, { half, hint, ...rest } = {}]: Boxed) => <Field key={k} label={label} Icon={Icon} wide={!half} hint={hint}><TextBox value={f[k]} onChange={set(k)} autoComplete="off" {...rest} /></Field>;
  const what = payload(kind, f);
  const data = 'data' in what ? what.data : '';
  const now = KINDS.find((k) => k.id === kind)!;

  useEffect(() => {
    if (!data) { setMade(null); setError(''); return undefined; }
    let gone = false;
    const timer = setTimeout(async () => {
      try {
        const canvas = await qrCanvas(data, look);
        const [svg, blob] = [new Blob([await qrSvg(data, look)], { type: 'image/svg+xml' }), await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('The code could not be made.'))), 'image/png'))];
        if (gone) return;
        free();
        urls.current = [URL.createObjectURL(blob), URL.createObjectURL(svg)];
        setMade({ png: urls.current[0], svg: urls.current[1], blob, svgBlob: svg }); setError('');
      } catch (e) { if (!gone) { setMade(null); setError(e instanceof Error ? e.message : 'The code could not be made.'); } }
    }, 180);
    return () => { gone = true; clearTimeout(timer); };
  }, [data, look]);

  const warning = scanWarning(look.dark, look.paper);
  // Only which kind of code it was: the list never holds what was typed.
  const note = (blob: Blob) => void noteDone('qr-code', 'QR code', now.label, [{ blob }]);
  const copy = async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': made!.blob })]); note(made!.blob); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { setError('Your browser did not allow copying. Download the picture instead.'); } };
  return (
    <main className="ws">
      <PageTop title="QR code" line={LINE} Icon={QrCode} from={{ Icon: now.Icon, label: now.label.split(' ')[0].toUpperCase() }} to={{ Icon: QrCode, label: 'QR CODE' }} />
      <div className="ws-grid qr">
        <section className="ws-list" aria-label="What the code holds">
          <MotionConfig reducedMotion="user">
            <fieldset className="qr-kinds">
              <legend>What should it do when someone scans it?</legend>
              <div>
                {KINDS.map(({ id, label, Icon }) => (
                  <label key={id} className={id === kind ? 'is-on' : ''}>
                    <input type="radio" name="qr-kind" checked={id === kind} onChange={() => { setKind(id); setBegun(false); }} />
                    {id === kind && <motion.i layoutId="qr-kind" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />}
                    <Icon size={21} strokeWidth={1.7} aria-hidden="true" /><span>{label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          </MotionConfig>
          <div className="ws-panel qr-form">
            <div className="ws-panel-head"><span>{now.label}</span><em>{now.does}</em></div>
            <div className="ws-settings" key={kind}>
              {kind === 'text' && <Field label="Your words"><AreaBox value={f.text} onChange={set('text')} placeholder="Table 4. Please order at the bar." /></Field>}
              {kind === 'wifi' && <Field label="Network name" Icon={Wifi} wide={!more || f.security === 'nopass'}><TextBox value={f.ssid} onChange={set('ssid')} autoComplete="off" placeholder="Cafe Guest" /></Field>}
              {kind === 'wifi' && more && (
                <div className="qr-more">
                  {f.security !== 'nopass' && <Field label="Wi-Fi password" Icon={KeyRound} wide={false}><TextBox value={f.password} onChange={set('password')} autoComplete="off" spellCheck={false} placeholder="At least 8 characters" /></Field>}
                  <Choice label="Security" value={f.security as 'WPA' | 'WEP' | 'nopass'} onChange={set('security')} options={[['WPA', 'WPA'], ['WEP', 'WEP'], ['nopass', 'No password']]} />
                  <Tick label="This network is hidden" on={Boolean(f.hidden)} onChange={(on) => set('hidden')(on ? 'yes' : '')} />
                  {f.security !== 'nopass' && <p className="tl-hint is-wide">Anyone who scans the code can join, and can read this password.</p>}
                </div>
              )}
              {kind !== 'text' && kind !== 'wifi' && FORMS[kind].slice(0, FIRST[kind]).map(box)}
              {kind !== 'text' && kind !== 'wifi' && more && <div className="qr-more">{FORMS[kind].slice(FIRST[kind] ?? 99).map(box)}</div>}
              {kind === 'email' && more && <Field label="Message"><AreaBox value={f.body} onChange={set('body')} placeholder="Hello, I would like to book a table for four." /></Field>}
            </div>
          </div>
          {typed && <div className="ws-panel qr-form is-more">
            <div className="ws-panel-head"><span>Colours and size</span></div>
            <div className="ws-settings">
              <div className="qr-pairs is-wide" role="group" aria-label="Ready colours">
                {PAIRS.map(([name, dark, paper]) => <button key={name} type="button" className={look.dark === dark && look.paper === paper ? 'is-on' : ''} aria-pressed={look.dark === dark && look.paper === paper} aria-label={name} title={name} style={{ background: paper, color: dark }} onClick={() => setLook({ ...look, dark, paper })}><i /><i /><i /><i /></button>)}
              </div>
              <Swatch label="Squares" value={look.dark} onChange={(dark) => setLook({ ...look, dark })} />
              <Swatch label="Background" value={look.paper} onChange={(paper) => setLook({ ...look, paper })} />
              <Choice label="Picture size" value={String(look.size) as '512' | '1024' | '2048'} onChange={(s) => setLook({ ...look, size: Number(s) })} options={[['512', 'Small'], ['1024', 'Medium'], ['2048', 'Large, for print']]} />
              <Tick label="Extra strong: still works if part of it is dirty or covered" on={look.level === 'H'} onChange={(on) => setLook({ ...look, level: on ? 'H' : 'M' })} />
            </div>
          </div>}
        </section>
        <aside className="ws-side">
          <div className="ws-panel tl-code">
            {/* The corners of a phone's scanner. Light runs over the code each time a new one is ready. */}
            <div className={`qr-view${made ? ' is-ready' : ''}`}>
              <b aria-hidden="true" /><b aria-hidden="true" /><b aria-hidden="true" /><b aria-hidden="true" />
              {made ? <><img src={made.png} alt="Your QR code" /><s key={made.png} aria-hidden="true" /></> : <p className="tl-blank">{error || ('missing' in what ? what.missing : 'Making your code…')}</p>}
            </div>
            {made && warning && <p className="ws-err" role="alert">{warning}</p>}
            {made && error && <p className="ws-err" role="alert">{error}</p>}
            {made && (
              <>
                <p className="qr-sum">{sumUp(kind, f)}</p>
                <a className="ws-btn" href={made.png} download="qr-code.png" onClick={() => note(made.blob)}><Download size={16} /> Download PNG</a>
                <div className="tl-two">
                  <a className="ws-ghost" href={made.svg} download="qr-code.svg" onClick={() => note(made.svgBlob)}><Download size={14} /> SVG for print</a>
                  <button type="button" className="ws-ghost" onClick={copy}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}</button>
                </div>
                <p className="tl-hint">It never expires. Try it with your phone before you print it.</p>
              </>
            )}
          </div>
        </aside>
      </div>
      <p className="tl-safe"><ShieldCheck size={16} aria-hidden="true" /><span>Your code is made on your device. What you type is not sent anywhere.</span></p>
    </main>
  );
};
export default QrPage;
