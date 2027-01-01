import { Check } from 'lucide-react';
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, priceOf, useConfig } from '../api/client';
import { say, withNext } from '../workspace/account';
import { RANK, freePoints, maxPoints, money, planPoints, premiumPoints } from '../workspace/plan';
import { Submit } from './AuthPage';

const Points = ({ items }: { items: string[] }) => (
  <ul className="acc-list">{items.map((t) => <li key={t}><Check size={16} aria-hidden="true" /> {t}</li>)}</ul>
);

export default function PricingPage() {
  const config = useConfig();
  const user = config?.user;
  // A copy of the site without accounts (or without its server) has nothing to sign up to.
  const closed = config !== undefined && !config?.signIn;
  const max = config?.plan?.tiers?.max;
  const premium = config?.plan?.tiers?.premium;
  const mine = user?.tier ?? 'free';
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const buy = async (plan: 'monthly' | 'max' | 'premium') => {
    if (busy) return;
    setBusy(plan); setError('');
    try { window.location.assign((await api<{ url: string }>('/billing/checkout', { method: 'POST', json: { plan } })).url); } catch (e) { setError(say(e)); setBusy(''); }
  };
  const notYet = <p className="acc-small">Not on sale yet.</p>;
  return (
    <main className="ws acc is-wide">
      <header className="price-head">
        <h1>Pricing</h1>
        <p>Messages and most image and PDF tools are free, with no account.</p>
      </header>
      {error && <p className="ws-notice" role="alert">{error}</p>}
      <div className={`acc-grid price-grid${max ? ' has-max' : ''}${premium ? ' has-four' : ''}`}>
        <section className="acc-card" aria-labelledby="price-free">
          <h2 id="price-free">Free try</h2>
          <p className="acc-price"><strong>$0</strong> once</p>
          <Points items={freePoints(config)} />
          {!closed && (user
            ? user.paid || !user.freeLeft
              ? <p className="acc-small">{user.paid ? 'Your plan already covers this.' : 'You have used your free try.'}</p>
              : <Link className="ws-btn acc-go is-quiet" to="/">Use your free try</Link>
            : <Link className="ws-btn acc-go is-quiet" to="/signup">Create an account</Link>)}
        </section>
        <section className="acc-card is-plan" aria-labelledby="price-plan">
          <h2 id="price-plan">Monthly plan</h2>
          <p className="acc-price"><strong>{priceOf(config)}</strong> a month</p>
          <Points items={planPoints(config)} />
          {!closed && (!user ? <Link className="ws-btn acc-go" to={withNext('/signup', '/pricing')}>Get the monthly plan</Link>
            : user.paid ? <Link className="ws-btn acc-go" to="/account">See your plan</Link>
              : config?.plan?.onSale ? <Submit type="button" busy={busy === 'monthly'} onClick={() => buy('monthly')}>Get the monthly plan</Submit> : notYet)}
        </section>
        {max && (
          <section className="acc-card" aria-labelledby="price-max">
            <h2 id="price-max">Max</h2>
            <p className="acc-price"><strong>{money(max.cents)}</strong> a month</p>
            <Points items={maxPoints(config)} />
            {!closed && (!user ? <Link className="ws-btn acc-go is-quiet" to={withNext('/signup', '/pricing')}>Get Max</Link>
              : RANK[mine] >= RANK.max ? <Link className="ws-btn acc-go is-quiet" to="/account">See your plan</Link>
                : config?.plan?.onSale ? <Submit type="button" className="ws-btn acc-go is-quiet" busy={busy === 'max'} onClick={() => buy('max')}>Get Max</Submit> : notYet)}
          </section>
        )}
        {premium && (
          <section className="acc-card" aria-labelledby="price-premium">
            <h2 id="price-premium">Premium</h2>
            <p className="acc-price"><strong>{money(premium.cents)}</strong> a month</p>
            <Points items={premiumPoints(config)} />
            {!closed && (!user ? <Link className="ws-btn acc-go is-quiet" to={withNext('/signup', '/pricing')}>Get Premium</Link>
              : mine === 'premium' ? <Link className="ws-btn acc-go is-quiet" to="/account">See your plan</Link>
                : config?.plan?.onSale ? <Submit type="button" className="ws-btn acc-go is-quiet" busy={busy === 'premium'} onClick={() => buy('premium')}>Get Premium</Submit> : notYet)}
          </section>
        )}
      </div>
      <p className="acc-small price-note">{closed ? 'Accounts are not open yet.' : 'Prices are in US dollars. Tax is added where the law asks for it. You pay on Stripe’s page, so your card details never reach this app.'}</p>
      {!closed && (
        <p className="acc-small price-note">
          Cancel any time. See our <Link to="/refunds">Refund Policy</Link> and{' '}
          <Link to="/terms">Terms &amp; Conditions</Link>.
        </p>
      )}
    </main>
  );
}
