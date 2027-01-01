import React from 'react';
import { Link } from 'react-router-dom';
import { priceOf, useConfig } from '../api/client';

/** Plain-English refund policy for the monthly plan. Review with a professional before relying on it. */
const RefundPage = () => {
  const config = useConfig();
  return (
    <main className="tool-page">
      <div className="container">
        <div className="workspace-shell about-page">
          <p className="eyebrow">Legal</p>
          <h1>Refund Policy</h1>
          <p className="legal-updated">Last updated: December 2026</p>
          <p>
            We want you to be happy with Stationarry. This policy explains when we give refunds for the
            monthly plan. It sits alongside our <Link to="/terms">Terms &amp; Conditions</Link>.
          </p>

          <h2>Try before you pay</h2>
          <p>
            Most tools are free, and everyone gets one free try of the server tools, so you can see how
            the service works before you ever pay. We encourage you to use it before starting a plan.
          </p>

          <h2>Cancel any time</h2>
          <p>
            The plan is {priceOf(config)} a month with no lock-in. You can cancel whenever you like from
            your <Link to="/account#settings">account</Link>. When you cancel, your plan stays active until the end
            of the month you have already paid for, and you are not charged again.
          </p>

          <h2>14-day money-back guarantee</h2>
          <p>
            If you are not satisfied, contact us within <strong>14 days</strong> of your first payment and
            we will refund that payment in full, no questions asked. This applies to your first month only.
          </p>

          <h2>Renewals</h2>
          <p>
            Because you can cancel at any time and keep access to the end of the period, monthly renewal
            charges are generally non-refundable once taken. If a renewal was charged in error, or you were
            billed after cancelling, contact us and we will put it right.
          </p>

          <h2>How refunds are paid</h2>
          <p>
            Approved refunds go back to your original payment method through Stripe, usually within five to
            ten business days, depending on your bank or card provider. Plans bought on this website are sold through
            Link, a Stripe service, so your statement shows LINK.COM and you can ask Link for help too.
          </p>

          <h2>How to ask for a refund</h2>
          <p>
            Contact us through the <Link to="/about">about</Link> page with the email on your account and we
            will sort it out. If the law where you live gives you stronger rights than this policy, those
            rights still apply.
          </p>
        </div>
      </div>
    </main>
  );
};

export default RefundPage;
