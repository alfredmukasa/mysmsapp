import { Check, CreditCard, LogOut, Sparkles } from 'lucide-react';
import React, { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { api, priceOf, refreshConfig, useConfig } from '../api/client';
import { say } from '../workspace/account';
import { Field, Submit } from './AuthPage';

type Plan = { active: boolean; status: string; renews: number | null; ending: boolean; onSale: boolean };
type Account = { email: string; name: string; password: boolean; paid: boolean; freeLeft: boolean; free: { bytes: number; seconds: number }; plan: Plan };
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const size = (bytes: number) => (bytes >= 1024 ** 3 ? `${Math.round(bytes / 1024 ** 3)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);

export default function AccountPage() {
  const config = useConfig();
  const navigate = useNavigate();
  const [query, setQuery] = useSearchParams();
  const [account, setAccount] = useState<Account | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [old, setOld] = useState('');
  const [fresh, setFresh] = useState('');
  const [remove, setRemove] = useState(false);
  const [proof, setProof] = useState('');
  const signedIn = Boolean(config?.user);
  const justPaid = query.has('paid');

  const load = useCallback(() => api<Account>('/account').then(setAccount).catch((e) => setError(say(e))), []);
  useEffect(() => { if (signedIn) void load(); }, [signedIn, load]);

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
  const open = (what: 'checkout' | 'portal') => run(what, async () => { window.location.assign((await api<{ url: string }>(`/billing/${what}`, { method: 'POST', json: {} })).url); });
  const leave = async () => { await refreshConfig(); navigate('/', { replace: true }); };
  const changePassword = (e: FormEvent) => {
    e.preventDefault();
    void run('password', async () => {
      await api('/auth/change-password', { method: 'POST', json: { currentPassword: old, newPassword: fresh, revokeOtherSessions: true } });
      setOld(''); setFresh(''); setInfo('Your password is changed, and your other devices are signed out.');
    });
  };
  const deleteAccount = (e: FormEvent) => {
    e.preventDefault();
    void run('delete', async () => { await api('/auth/delete-user', { method: 'POST', json: account?.password ? { password: proof } : {} }); await leave(); });
  };

  const price = priceOf(config);
  const plan = account?.plan;
  const owing = plan?.status === 'past_due' || plan?.status === 'unpaid';
  return (
    <main className="ws acc is-wide">
      <header className="acc-head">
        <div><h1>Your account</h1><p>{config.user.email}</p></div>
        <button type="button" className="ws-ghost" disabled={Boolean(busy)} onClick={() => run('out', async () => { await api('/auth/sign-out', { method: 'POST', json: {} }); await leave(); })}><LogOut size={15} /> Sign out</button>
      </header>
      {error && <p className="ws-notice" role="alert">{error}</p>}
      {info && <p className="ws-notice is-info" role="status">{info}</p>}

      <div className="acc-grid" aria-busy={!account}>
        <section className="acc-card" aria-labelledby="acc-plan">
          <h2 id="acc-plan">Plan</h2>
          {account && plan && (account.paid || owing ? (
            <>
              <p className="acc-price"><strong>{price}</strong> a month <span className={`acc-badge${account.paid && !owing ? ' is-on' : ''}`}>{owing ? 'Payment failed' : plan.ending ? 'Ending' : 'Active'}</span></p>
              <p className="acc-text">
                {owing ? 'Your last payment did not go through. Update your card to keep the plan.'
                  : !plan.active ? 'You are an administrator, so every tool is open to you.'
                    : plan.renews && (plan.ending ? `You can use everything until ${day(plan.renews)}. You will not be charged again.` : `Renews on ${day(plan.renews)}.`)}
              </p>
              {(plan.active || owing) && <Submit type="button" busy={busy === 'portal'} onClick={() => open('portal')}>{busy !== 'portal' && <CreditCard size={16} />} {owing ? 'Update card' : 'Change card or cancel'}</Submit>}
            </>
          ) : (
            <>
              <p className="acc-text"><Sparkles size={18} strokeWidth={1.7} aria-hidden="true" /><span>{account.freeLeft
                ? `You have 1 free try: a file up to ${size(account.free.bytes)}, or a recording up to ${Math.round(account.free.seconds / 60)} minute${account.free.seconds >= 90 ? 's' : ''}.`
                : 'You have used your free try.'}</span></p>
              <p className="acc-price"><strong>{price}</strong> a month</p>
              <ul className="acc-list">
                {['Video links, downloads and transcripts', 'Word, Excel, PowerPoint and photo formats', `Recordings up to ${size(config.uploads.maxTranscribeBytes)}, documents up to ${size(config.uploads.maxConvertBytes)}`, 'Cancel any time'].map((t) => <li key={t}><Check size={16} aria-hidden="true" /> {t}</li>)}
              </ul>
              {plan.onSale ? <Submit type="button" busy={busy === 'checkout'} onClick={() => open('checkout')}>Get the monthly plan</Submit> : <p className="acc-small">The monthly plan isn’t on sale yet.</p>}
              {plan.onSale && <p className="acc-small">Tax is added where the law asks for it. You pay on Stripe’s page, so your card details never reach this app.</p>}
            </>
          ))}
        </section>

        <section className="acc-card" aria-labelledby="acc-safety">
          <h2 id="acc-safety">Safety</h2>
          {account?.password && (
            <form className="acc-form" onSubmit={changePassword}>
              <input type="hidden" name="username" autoComplete="username" value={account.email} />
              <Field label="Current password" type="password" autoComplete="current-password" maxLength={128} value={old} onChange={(e) => setOld(e.target.value)} />
              <Field label="New password" hint={<em>at least 10 characters</em>} type="password" autoComplete="new-password" minLength={10} maxLength={128} value={fresh} onChange={(e) => setFresh(e.target.value)} />
              <Submit className="ws-btn acc-go is-quiet" busy={busy === 'password'}>Change password</Submit>
            </form>
          )}
          {account && !account.password && <p className="acc-text">You sign in with Google, so there is no password here.</p>}
          <div className="acc-rows">
            <button type="button" className="ws-ghost" disabled={Boolean(busy)} onClick={() => run('others', async () => { await api('/auth/revoke-other-sessions', { method: 'POST', json: {} }); setInfo('Your other devices are signed out.'); })}>Sign out other devices</button>
            <button type="button" className="ws-ghost is-danger" aria-expanded={remove} onClick={() => setRemove(!remove)}>Delete account</button>
          </div>
          {remove && account && (
            <form className="acc-form acc-danger" onSubmit={deleteAccount}>
              <p className="acc-text">This deletes your account, files and transcripts for good{plan?.active ? ', and ends your plan today' : ''}. It cannot be undone.</p>
              {account.password && <Field label="Your password" type="password" autoComplete="current-password" maxLength={128} value={proof} onChange={(e) => setProof(e.target.value)} />}
              <Submit busy={busy === 'delete'}>Delete my account</Submit>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
