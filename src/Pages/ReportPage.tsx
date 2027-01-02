/** Reports for people without an account or a working link. It is there whether or not files can be shared. */
import React from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ReportForm } from '../share/ReportForm';
import { usePageTitle } from '../workspace/usePageTitle';
import '../Styles/share.css';
import '../Styles/transfers.css';

const KNOWN = ['copyright', 'appeal'];
export default function ReportPage() {
  usePageTitle('Report a shared file', 'Tell us about a shared file that is harmful, private, illegal or yours. No account needed.');
  const [query] = useSearchParams();
  const about = query.get('about') ?? '';
  return (
    <main className="ws sh is-gift">
      <div className="sh-stage">
        <section className="sh-card rp-card">
          <h1>Report a shared file</h1>
          <p className="rp-lead">You don’t need an account. See <Link to="/policies/acceptable-use">what is not allowed</Link>.</p>
          <ReportForm key={about} path="/reports" whole start={KNOWN.includes(about) ? about : ''} />
        </section>
      </div>
    </main>
  );
}
