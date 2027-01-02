import React from 'react';
import { Link } from 'react-router-dom';
import { useConfig } from '../api/client';

const AboutPage = () => {
  const config = useConfig();
  const support = config?.supportEmail;
  return (
    <main className="tool-page">
      <div className="container">
        <div className="workspace-shell about-page">
          <p className="eyebrow">About us</p>
          <h1>One practical digital toolkit</h1>
          <p>
            Stationarry brings file conversion, text extraction, media tools and message drafting
            into one simple workspace. It started from a plain idea: the small jobs we all do online
            &mdash; turning a photo into a PDF, pulling the words out of a document, saving a video,
            writing a message worth sending &mdash; should take seconds, not a hunt through a dozen
            cluttered sites.
          </p>

          <h2>What we believe</h2>
          <p>
            Tools should be fast, honest and respectful of your files. Wherever the work can be done
            on your own device, we do it there, so your images and PDFs do not leave your browser unless you choose
            to save the results to Cloud or Google Drive. When
            a job needs the server &mdash; video, transcription, or converting Office documents &mdash;
            we keep your files only as long as the job needs them, then remove them.
          </p>

          <h2>How it is run</h2>
          <p>
            We are a small, independent team. The app runs on Cloudflare&rsquo;s global network, so it
            is quick wherever you are, and payments are handled entirely by Stripe, which means your
            card details never touch our systems. There are no adverts and we do not sell your data.
          </p>

          <h2>What it costs</h2>
          <p>
            Messages and most image and PDF tools are free, with no account. Everyone also gets one
            free try of the server tools. Beyond that, a plan of $6 a month unlocks the tools, and Max at $15 adds storage and larger files &mdash;
            see <Link to="/pricing">pricing</Link> for the details, and the <Link to="/docs">documentation</Link>{' '}
            for how each tool works.
          </p>

          <h2>Contact us</h2>
          <p>
            We read every message and aim to reply within two business days.
            {support
              ? <> Email us at <a href={`mailto:${support}`}>{support}</a>.</>
              : <> You can reach us by email once support is set up, or from your{' '}
                  <Link to="/account">account</Link> page.</>}
            {' '}For anything about your plan or a charge, your <Link to="/account">account</Link> page
            links straight to your receipts and billing.
          </p>

          <p className="about-legal">
            By using Stationarry you agree to our <Link to="/terms">Terms &amp; Conditions</Link> and{' '}
            <Link to="/refunds">Refund Policy</Link>. The <Link to="/policies/privacy">Privacy Policy</Link> says what we keep.
            To report a shared file, use <Link to="/report">this form</Link>.
          </p>
        </div>
      </div>
    </main>
  );
};

export default AboutPage;
