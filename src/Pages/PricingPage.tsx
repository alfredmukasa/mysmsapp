import { Check } from 'lucide-react';
import React from 'react';
import { Link } from 'react-router-dom';
import { priceOf, useConfig } from '../api/client';
import { withNext } from '../workspace/account';
import { freePoints, maxPoints, money, planPoints } from '../workspace/plan';

const Points = ({ items }: { items: string[] }) => (
  <ul className="acc-list">{items.map((t) => <li key={t}><Check size={16} aria-hidden="true" /> {t}</li>)}</ul>
);

export default function PricingPage() {
  const config = useConfig();
  const user = config?.user;
  // A copy of the site without accounts (or without its server) has nothing to sign up to.
  const closed = config !== undefined && !config?.signIn;
  const max = config?.plan?.tiers?.max;
  return (
    <main className="ws acc is-wide">
      <header className="price-head">
        <h1>Pricing</h1>
        <p>Messages and most image and PDF tools are free, with no account.</p>
      </header>
      <div className={`acc-grid price-grid${max ? ' has-max' : ''}`}>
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
          {!closed && <Link className="ws-btn acc-go" to={user ? '/account' : withNext('/signup', '/account')}>{user?.paid ? 'See your plan' : 'Get the monthly plan'}</Link>}
        </section>
        {max && (
          <section className="acc-card" aria-labelledby="price-max">
            <h2 id="price-max">Max</h2>
            <p className="acc-price"><strong>{money(max.cents)}</strong> a month</p>
            <Points items={maxPoints(config)} />
            {!closed && <Link className="ws-btn acc-go is-quiet" to={user ? '/account' : withNext('/signup', '/account')}>Get Max</Link>}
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
