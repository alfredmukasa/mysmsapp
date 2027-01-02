/** Says that something is wrong with shared files. Works without an account, and never asks for the file itself. */
import { Flag } from 'lucide-react';
import React, { useId, useRef, useState } from 'react';
import { ApiProblem, api } from '../api/client';

const KINDS: Array<[id: string, text: string]> = [
  ['malware', 'It may harm a device'], ['phishing', 'It is a scam or pretends to be somebody'], ['privacy', 'It shows somebody’s private things'], ['copyright', 'It is my work, or my client’s'],
  ['harassment', 'It threatens or bullies somebody'], ['child_safety', 'A child may be in danger'], ['illegal', 'It is illegal in another way'], ['other', 'Something else'],
];

type Props = {
  /** Where the report goes: the open invitation, or the page for everybody. */
  path: string;
  /** The link they came with. It is only used to find the case, and never shown. */
  link?: string;
  /** The page for everybody also asks where it was seen, and takes a second look at a decision. */
  whole?: boolean;
  start?: string;
};
export function ReportForm({ path, link, whole = false, start = '' }: Props) {
  const id = useId();
  const [category, setCategory] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [number, setNumber] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const owner = category === 'copyright';
  const again = category === 'appeal';
  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const given = new FormData(e.currentTarget);
    const text = (name: string) => String(given.get(name) ?? '').trim();
    const bad = (name: string, say: string) => { setError(say); (form.current?.elements.namedItem(name) as HTMLElement | null)?.focus(); };
    if (!category) { bad('category', 'Choose what is wrong.'); return; }
    if (owner && !text('name')) { bad('name', 'Write your name.'); return; }
    if (owner && !text('contact')) { bad('contact', 'Write how we can reach you.'); return; }
    if (owner && !text('work')) { bad('work', 'Write which work it is about.'); return; }
    if (owner && !given.has('goodFaith')) { bad('goodFaith', 'Confirm both statements.'); return; }
    if (owner && !given.has('accurate')) { bad('accurate', 'Confirm both statements.'); return; }
    if (again && !text('reference')) { bad('reference', 'Write the case number.'); return; }
    if ((again || category === 'other') && !text('details')) { bad('details', again ? 'Say why the decision is wrong.' : 'Say what is wrong.'); return; }
    setBusy(true); setError('');
    try {
      const r = await api<{ number: string }>(path, { method: 'POST', json: {
        category, details: text('details'), contact: text('contact'), reference: link ?? text('reference'), website: text('website'),
        ...(owner ? { name: text('name'), role: text('role'), work: text('work'), goodFaith: given.has('goodFaith'), accurate: given.has('accurate') } : {}),
      } });
      setNumber(r.number);
    } catch (x) { setError(x instanceof ApiProblem ? x.message : 'Check your internet and try again.'); }
    setBusy(false);
  };
  if (number) return <div className="rp-done" role="status"><h2>Thank you</h2><p>We will look at it. Keep this case number:</p><b>{number}</b></div>;
  return (
    <form ref={form} className="rp" noValidate onSubmit={(e) => { void submit(e); }}>
      <label htmlFor={`${id}k`}>What is wrong?</label>
      <select id={`${id}k`} name="category" value={category} onChange={(e) => { setCategory(e.target.value); setError(''); }}>
        <option value="" disabled>Choose one</option>
        {KINDS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
        {whole && <option value="appeal">A decision about my files or account is wrong</option>}
      </select>
      {category === 'child_safety' && (
        <p className="rp-note" role="note">
          If a child is in danger now, call the police first. You can also report to <a href="https://report.cybertip.org" target="_blank" rel="noreferrer">CyberTipline</a> or
          to your country’s hotline at <a href="https://www.inhope.org" target="_blank" rel="noreferrer">INHOPE</a>. Please don’t copy or send the material to anybody.
        </p>
      )}
      {whole && (again
        ? <><label htmlFor={`${id}r`}>Case number</label><input id={`${id}r`} name="reference" placeholder="R-0000-0000-0000" autoComplete="off" autoCapitalize="characters" maxLength={40} /></>
        : <><label htmlFor={`${id}r`}>Link, or the sender’s email <small>optional</small></label><input id={`${id}r`} name="reference" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={2000} /></>)}
      {owner && (
        <>
          <label htmlFor={`${id}n`}>Your name</label><input id={`${id}n`} name="name" autoComplete="name" maxLength={200} />
          <label htmlFor={`${id}o`}>You are</label>
          <select id={`${id}o`} name="role" defaultValue="Owner"><option>Owner</option><option>Acting for the owner</option></select>
          <label htmlFor={`${id}w`}>The work, and where it can be seen</label><textarea id={`${id}w`} name="work" rows={2} maxLength={1000} />
        </>
      )}
      <label htmlFor={`${id}d`}>{again ? 'Why is it wrong?' : 'What should we know?'}{!again && category !== 'other' && <small> optional</small>}</label>
      <textarea id={`${id}d`} name="details" rows={3} maxLength={2000} />
      <label htmlFor={`${id}c`}>Your email{!owner && <small> optional</small>}</label>
      <input id={`${id}c`} name="contact" type="email" autoComplete="email" maxLength={200} />
      {owner && (
        <>
          <label className="rp-check"><input type="checkbox" name="goodFaith" /><span>I believe in good faith that this use is not allowed by the owner, their agent or the law.</span></label>
          <label className="rp-check"><input type="checkbox" name="accurate" /><span>What I wrote is accurate, and I am the owner or may act for them.</span></label>
        </>
      )}
      <span className="rp-trap" aria-hidden="true"><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></span>
      {error && <p className="sh-err" role="alert">{error}</p>}
      <button className="sh-main" disabled={busy}>Send report</button>
      <p className="sh-note">Please don’t send us the file or a code. The sender never learns who reported it.</p>
    </form>
  );
}

/** The small way in, below whatever the page shows. */
export function Report(props: Props) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="sh-report" onClick={() => setOpen(true)}><Flag size={14} strokeWidth={1.8} aria-hidden="true" />Report abuse</button>;
  return <section className="sh-card rp-card" aria-label="Report abuse"><ReportForm {...props} /></section>;
}
