import { Eye, EyeOff, LoaderCircle, Mail, MailCheck } from 'lucide-react';
import React, { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { FaApple } from 'react-icons/fa';
import { FcGoogle } from 'react-icons/fc';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, refreshConfig, useConfig, useOusted } from '../api/client';
import { nextPage, say, withNext } from '../workspace/account';

type View = 'signin' | 'signup' | 'confirm' | 'forgot' | 'reset';
const post = (path: string, json: object) => api<{ url?: string }>(`/auth/${path}`, { method: 'POST', json });

export function Field({ label, hint, ...input }: { label: string; hint?: ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  const [shown, setShown] = useState(false);
  const secret = input.type === 'password';
  return (
    <label className="acc-field">
      <span>{label}{hint}</span>
      <span className="acc-input">
        <input {...input} type={secret && shown ? 'text' : input.type} required />
        {secret && (
          <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown}>
            {shown ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        )}
      </span>
    </label>
  );
}

export function Submit({ busy, children, ...rest }: { busy: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="submit" className="ws-btn acc-go" disabled={busy} {...rest}>{busy && <LoaderCircle className="tw-spin" size={16} aria-hidden="true" />}{children}</button>;
}

const TITLES: Record<View, [string, string]> = {
  signin: ['Sign in', 'Use every tool, on any device.'],
  signup: ['Create your account', 'Your first file or recording is free.'],
  confirm: ['Confirm your email', 'One last step to finish your account.'],
  forgot: ['Forgot your password?', 'We’ll email you a link to choose a new one.'],
  reset: ['Choose a new password', 'You’ll be signed out on your other devices.'],
};

/** The secret part of an emailed link sits after the #. Take it out of the address bar and the history. */
function useLinkToken(view: View) {
  const { hash, pathname } = useLocation();
  const [token] = useState(() => new URLSearchParams(hash.slice(1)).get('token') ?? '');
  useEffect(() => { if (hash && (view === 'confirm' || view === 'reset')) window.history.replaceState(window.history.state, '', pathname); }, [hash, pathname, view]);
  return token;
}

export default function AuthPage({ view }: { view: View }) {
  const config = useConfig();
  const navigate = useNavigate();
  const { search, state } = useLocation();
  const next = nextPage(search);
  const token = useLinkToken(view);
  const [email, setEmail] = useState((state as { email?: string } | null)?.email ?? '');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(() => {
    const why = new URLSearchParams(search).get('error');
    if (why === 'account_not_linked') return 'That address already has an account with a password. Sign in with your email, or choose “Forgot your password?”.';
    return why === null ? '' : 'That sign-in did not finish. Try again, or use your email.';
  });
  const [info, setInfo] = useState('');
  const [sent, setSent] = useState(false);
  const [confirmMode, setConfirmMode] = useState(false);
  const [done, setDone] = useState(false);
  const [showEmail, setShowEmail] = useState(false);
  const ousted = useOusted();
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(''); setInfo('');
    try { await work(); } catch (e) { if (alive.current) setError(say(e)); } finally { if (alive.current) setBusy(false); }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (view === 'signin') { await post('sign-in/email', { email, password }); const fresh = await refreshConfig(); if (fresh?.user) navigate(next, { replace: true }); else { setConfirmMode(true); setSent(true); } }
      if (view === 'signup') { await post('sign-up/email', { name, email, password }); setPassword(''); const fresh = await refreshConfig(); if (fresh?.user) navigate(next, { replace: true }); else setSent(true); }
      if (view === 'forgot') { await post('request-password-reset', { email }); setSent(true); }
      if (view === 'reset') { await post('reset-password', { token, newPassword: password }); setPassword(''); setDone(true); void refreshConfig(); }
      if (view === 'confirm') { await api(`/auth/verify-email?token=${encodeURIComponent(token)}`); setDone(true); }
    });
  };
  const social = (provider: 'google' | 'apple') => {
    if (!(provider === 'google' ? google : apple)) { setError(''); setInfo(`${provider === 'google' ? 'Google' : 'Apple'} sign-in isn’t set up yet — use your email below.`); return; }
    void run(async () => {
      const { url } = await post('sign-in/social', { provider, callbackURL: next, errorCallbackURL: '/signin' });
      if (url) window.location.assign(url);
    });
  };

  const [title, lead] = TITLES[view];
  const { google, apple } = config?.providers ?? { google: false, apple: false };
  const off = config !== undefined && !config?.signIn;
  const linkBroken = (view === 'confirm' || view === 'reset') && !token;

  const confirming = view === 'signup' || confirmMode;
  let body: ReactNode;
  if (off) body = <p className="acc-text">Accounts aren’t switched on yet. Messages, image and PDF tools work without one.</p>;
  else if (done) body = (
    <>
      <p className="acc-text" role="status">{view === 'reset' ? 'Your new password is set.' : 'Your email is confirmed.'} You can sign in now.</p>
      <Link className="ws-btn acc-go" to="/signin">Sign in</Link>
    </>
  );
  else if (sent) body = (
    <>
      <p className="acc-text" role="status"><MailCheck size={20} strokeWidth={1.7} aria-hidden="true" /><span>Check <strong>{email}</strong>. {view === 'signup' ? 'We’ve sent a link to confirm your address. It works for one day.' : confirmMode ? 'If this account still needs confirming, open the link in your email, or send a new one below.' : 'If it has an account, a link is on its way. It works for 30 minutes.'}</span></p>
      <p className="acc-small">Nothing there? Look in your spam folder{confirming && <>, or <button type="button" className="acc-link" disabled={busy} onClick={() => run(async () => { try { await post('send-verification-email', { email }); } catch { /* keep it neutral whatever the account state */ } setInfo('If that account needs confirming, a link is on its way.'); })}>send it again</button></>}.</p>
    </>
  );
  else if (linkBroken) body = (
    <>
      <p className="acc-text">This link is incomplete. Open it again from the email, or ask for a new one.</p>
      <Link className="ws-btn acc-go" to={view === 'reset' ? '/forgot-password' : '/signin'}>{view === 'reset' ? 'Get a new link' : 'Sign in'}</Link>
    </>
  );
  else body = (
    <>
      {(view === 'signin' || view === 'signup') && (
        <div className="acc-social">
          <button type="button" className="ws-btn acc-oauth" disabled={busy} onClick={() => social('google')}><FcGoogle size={20} aria-hidden="true" /> Continue with Google</button>
          <button type="button" className="ws-btn acc-oauth" disabled={busy} onClick={() => social('apple')}><FaApple size={20} aria-hidden="true" /> Continue with Apple</button>
          {!showEmail && <button type="button" className="ws-btn acc-oauth" disabled={busy} onClick={() => setShowEmail(true)}><Mail size={20} strokeWidth={1.8} aria-hidden="true" /> Continue with email</button>}
        </div>
      )}
      {(showEmail || (view !== 'signin' && view !== 'signup')) && (
      <form className="acc-form" onSubmit={submit}>
        {view === 'signup' && <Field label="Your name" name="name" autoComplete="name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}
        {view !== 'confirm' && view !== 'reset' && <Field label="Email" type="email" name="email" autoComplete={view === 'signin' ? 'username' : 'email'} inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
        {(view === 'signin' || view === 'signup' || view === 'reset') && (
          <Field label={view === 'reset' ? 'New password' : 'Password'} type="password" name="password" autoComplete={view === 'signin' ? 'current-password' : 'new-password'} minLength={view === 'signin' ? undefined : 10} maxLength={128}
            hint={view === 'signin' ? undefined : <em>at least 10 characters</em>} value={password} onChange={(e) => setPassword(e.target.value)} />
        )}
        {view === 'confirm' && <p className="acc-text">Press the button to confirm that this address is yours.</p>}
        <Submit busy={busy || config === undefined}>{{ signin: 'Sign in', signup: 'Create account', confirm: 'Confirm my email', forgot: 'Email me a link', reset: 'Save new password' }[view]}</Submit>
      </form>
      )}
    </>
  );

  return (
    <main className="ws acc">
      <section className="acc-card" aria-labelledby="acc-title">
        <h1 id="acc-title">{title}</h1>
        {!done && !sent && !off && <p className="acc-lead">{lead}</p>}
        {error && <p className="ws-notice" role="alert">{error}</p>}
        {info && <p className="ws-notice is-info" role="status">{info}</p>}
        {ousted && view === 'signin' && !error && !info && <p className="ws-notice is-info" role="status">You were signed out on this device.</p>}
        {body}
      </section>
      {!off && (
        <p className="acc-more">
          {view === 'signin' && <><Link to="/forgot-password" state={{ email }}>Forgot your password?</Link><span>New here? <Link to={withNext('/signup', next)} state={{ email }}>Create an account</Link></span></>}
          {view === 'signup' && <span>Already have an account? <Link to={withNext('/signin', next)} state={{ email }}>Sign in</Link></span>}
          {(view === 'forgot' || (view === 'reset' && !done)) && <Link to="/signin" state={{ email }}>Back to sign in</Link>}
        </p>
      )}
    </main>
  );
}
