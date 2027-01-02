import React from 'react';
import { Link } from 'react-router-dom';
import { priceOf, useConfig } from '../api/client';
import { money } from '../workspace/plan';

/** Plain-English terms for the service. Review with a professional before relying on them. */
const TermsPage = () => {
  const config = useConfig();
  return (
    <main className="tool-page">
      <div className="container">
        <div className="workspace-shell about-page">
          <p className="eyebrow">Legal</p>
          <h1>Terms &amp; Conditions</h1>
          <p className="legal-updated">Last updated: January 2027</p>
          <p>
            These terms are the agreement between you and Stationarry (&ldquo;we&rdquo;, &ldquo;us&rdquo;)
            when you use our website and tools. By using the service you accept them. Please read them
            alongside our <Link to="/refunds">Refund Policy</Link> and <Link to="/policies/privacy">Privacy Policy</Link>.
          </p>

          <h2>1. The service</h2>
          <p>
            Stationarry provides file conversion, text extraction, media tools and message drafting.
            Many tools run in your browser and are free to use without an account. Some tools run on our
            servers and need either your one free try or an active monthly plan.
          </p>

          <h2>2. Your account</h2>
          <p>
            You are responsible for keeping your sign-in details safe and for activity under your
            account. You must give accurate information and be old enough to enter a contract where you
            live. We may suspend or close an account that breaks these terms or is used to harm others.
          </p>

          <h2>3. Acceptable use</h2>
          <p>
            Use the service lawfully. Do not upload content you have no right to use, attempt to break,
            overload or probe the service, or use it to create or spread anything illegal, harmful or
            infringing. We may remove content or limit use to protect the service and its users. The{' '}
            <Link to="/policies/acceptable-use">Acceptable Use Policy</Link> and the <Link to="/policies/copyright">Copyright Policy</Link> are
            part of these terms.
          </p>

          <h2>4. Your files and content</h2>
          <p>
            Your files remain yours. We process them only to perform the task you ask for. Files handled
            on the server are kept only as long as the job needs them and are then removed. If you choose to
            save finished files to Cloud storage, we keep them for the time your plan states (24 hours, 7 days
            or 30 days) and then delete them, so it is not a backup. If you connect Google Drive, we can only
            see the files this app puts there, and you can disconnect it at any time. When you add files from a
            link or a cloud drive, we fetch only the files you choose and pass them on to your browser. If you
            connect Dropbox or OneDrive, we can list and read your files there, never change them, until you disconnect it. We do not sell
            your data or use your files to train models.
          </p>
          {config?.sharing && (
            <p>
              Premium members can share files with people they invite by email. Each file is read by a malware scanner first, and
              files that cannot be checked are not shared. Shared files are deleted after seven days at the latest. You confirm
              each time that you may share the files. Anybody can report them, and we may hold or remove them and close the account.{' '}
              <Link to="/policies/file-sharing">How file sharing works</Link> has the details.
            </p>
          )}

          <h2>5. Plans and payment</h2>
          <p>
            The monthly plan costs {priceOf(config)} a month{config?.plan?.tiers ? `, Max costs ${money(config.plan.tiers.max.cents)}${config.plan.tiers.premium ? ` and Premium costs ${money(config.plan.tiers.premium.cents)}` : ''} a month` : ''}. Plans are
            billed through Stripe. A plan renews
            automatically each month until you cancel, which you can do at any time from your{' '}
            <Link to="/account#settings">account</Link>; your access then continues to the end of the paid period.
            Prices are in US dollars and tax is added where the law requires. Plans bought on this website are sold through
            Link, a Stripe service, which adds the tax and sends your receipt. Your card statement shows LINK.COM. Refunds are governed by our{' '}
            <Link to="/refunds">Refund Policy</Link>.
          </p>

          <h2>6. Availability</h2>
          <p>
            We work to keep the service running but cannot promise it will always be available or
            error-free. We may change, pause or withdraw features. The service is provided &ldquo;as
            is&rdquo;, without warranties beyond those the law gives you and cannot exclude.
          </p>

          <h2>7. Our liability</h2>
          <p>
            To the extent the law allows, we are not liable for indirect or consequential loss, or for
            lost data, profit or goodwill. Nothing here limits liability that cannot be limited by law.
            Keep your own copies of important files.
          </p>

          <h2>8. Changes to these terms</h2>
          <p>
            We may update these terms from time to time. When we do, we will change the date above and,
            for significant changes, let you know. Continuing to use the service means you accept the
            updated terms.
          </p>

          <h2>9. Contact</h2>
          <p>
            Questions about these terms? See the <Link to="/about">about</Link> page for how to reach us.
          </p>
        </div>
      </div>
    </main>
  );
};

export default TermsPage;
