import React, { Suspense, useEffect } from 'react';
import { Link, Navigate, Route, BrowserRouter as Router, Routes, useLocation } from 'react-router-dom';
import HomePage from './Pages/HomePage';
import AboutPage from './Pages/AboutPage';
import { AppNav, AuthHeader, Footer, OpenHeader, TopBar } from './workspace/Chrome';
import { AccountPrompt } from './workspace/AccountPrompt';
import { SaveNotice } from './workspace/SaveNotice';
import { page } from './workspace/fresh';
import { watchSignIn } from './api/client';
import './Styles/workspace.css';
import './Styles/drop.css';
import './Styles/account.css';
import './Styles/tools.css';
import './Styles/light.css';

// Heavy routes are code-split so their deps (Lottie, jsPDF, react-player)
// load only when the user opens them.
const QrPage = page(() => import('./Pages/QrPage'));
const SharePage = page(() => import('./Pages/SharePage'));
const OpenPage = page(() => import('./Pages/OpenPage'));
const CompressPage = page(() => import('./Pages/CompressPage'));
const ScanPage = page(() => import('./Pages/ScanPage'));
const VideoDownload = page(() => import('./Pages/VideoDownload'));
const Messages = page(() => import('./Pages/Messages'));
const AuthPage = page(() => import('./Pages/AuthPage'));
const AccountPage = page(() => import('./Pages/AccountPage'));
const PricingPage = page(() => import('./Pages/PricingPage'));
const DocsPage = page(() => import('./Pages/DocsPage'));
const FileSharingPage = page(() => import('./Pages/FileSharingPage'));
const ReportPage = page(() => import('./Pages/ReportPage'));
const PolicyPage = page(() => import('./Pages/PolicyPage'));
const TermsPage = page(() => import('./Pages/TermsPage'));
const RefundPage = page(() => import('./Pages/RefundPage'));
const SettingsPage = page(() => import('./Pages/SettingsPage'));

const RouteFallback = () => (
  <main className="ws">
    <div className="route-loading" role="status" aria-live="polite">
      <span className="route-spin" aria-hidden="true" />
      Loading…
    </div>
  </main>
);

const NotFound = () => (
  <main className="tool-page">
    <div className="container">
      <div className="workspace-shell">
        <p className="eyebrow">404</p>
        <h1>Page not found</h1>
        <Link className="btn btn-primary mt-3" to="/">Back to home</Link>
      </div>
    </div>
  </main>
);

const AUTH_PATHS = new Set(['/signin', '/signup', '/forgot-password', '/reset-password', '/confirm-email']);

const Shell = () => {
  const { pathname } = useLocation();
  const isAuth = AUTH_PATHS.has(pathname);
  const isLink = /^\/d(\/|$)/.test(pathname); // somebody was sent files: they came for that, not for the tools
  useEffect(watchSignIn, []);
  return (
    <div className={isAuth || isLink ? 'app-shell is-auth' : 'app-shell'}>
      {isAuth ? <AuthHeader /> : isLink ? <OpenHeader /> : <><AppNav /><TopBar /></>}
      <div className="app-content" id="workspace-start" tabIndex={-1}>
        <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/share" element={<SharePage />} />
          <Route path="/d" element={<OpenPage />} />
          {/* From when a link was enough. Those open nothing any more, and the page says so. */}
          <Route path="/d/:old" element={<OpenPage />} />
          <Route path="/report" element={<ReportPage />} />
          <Route path="/policies/:id" element={<PolicyPage />} />
          <Route path="/compress" element={<CompressPage />} />
          <Route path="/scan" element={<ScanPage />} />
          <Route path="/qr-code" element={<QrPage />} />
          {/* There was a page of tools once. The QR code has its own page now, and Convert does the rest. */}
          <Route path="/tools/web" element={<Navigate to="/qr-code" replace />} />
          <Route path="/tools/qr-code" element={<Navigate to="/qr-code" replace />} />
          <Route path="/tools" element={<Navigate to="/" replace />} />
          <Route path="/tools/:id" element={<Navigate to="/" replace />} />
          <Route path="/passport-photo" element={<Navigate to="/" replace />} />
          {/* Redirects from the standalone tool routes before that */}
          <Route path="/pdf-tools" element={<Navigate to="/" replace />} />
          <Route path="/merge-pdfs" element={<Navigate to="/" replace />} />
          <Route path="/split-pdfs" element={<Navigate to="/" replace />} />
          <Route path="/compress-pdf" element={<Navigate to="/" replace />} />
          <Route path="/pdf-to-image" element={<Navigate to="/" replace />} />
          <Route path="/pdf-to-text" element={<Navigate to="/" replace />} />
          <Route path="/word-to-pdf" element={<Navigate to="/" replace />} />
          <Route path="/image-conversion" element={<Navigate to="/" replace />} />
          <Route path="/image-to-text" element={<Navigate to="/" replace />} />
          <Route path="/video-downloader" element={<VideoDownload />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/messages/generate" element={<Messages />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/docs" element={<DocsPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/refunds" element={<RefundPage />} />
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/signin" element={<AuthPage key="signin" view="signin" />} />
          <Route path="/signup" element={<AuthPage key="signup" view="signup" />} />
          <Route path="/confirm-email" element={<AuthPage key="confirm" view="confirm" />} />
          <Route path="/forgot-password" element={<AuthPage key="forgot" view="forgot" />} />
          <Route path="/reset-password" element={<AuthPage key="reset" view="reset" />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/account/file-sharing" element={<FileSharingPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/:section" element={<SettingsPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </Suspense>
        {!isAuth && !isLink && <Footer />}
      </div>
      <SaveNotice />
      <AccountPrompt />
    </div>
  );
};

const App = () => (
  <Router>
    <Shell />
  </Router>
);

export default App;
