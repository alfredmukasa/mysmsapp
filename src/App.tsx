import React, { Suspense, lazy } from 'react';
import { Link, Navigate, Route, BrowserRouter as Router, Routes, useLocation } from 'react-router-dom';
import HomePage from './Pages/HomePage';
import AboutPage from './Pages/AboutPage';
import { AppNav, AuthHeader, Footer, TopBar } from './workspace/Chrome';
import { AccountPrompt } from './workspace/AccountPrompt';
import { SaveNotice } from './workspace/SaveNotice';
import './Styles/workspace.css';
import './Styles/account.css';
import './Styles/tools.css';

// Heavy routes are code-split so their deps (Lottie, jsPDF, react-player)
// load only when the user opens them.
const ToolsPage = lazy(() => import('./Pages/ToolsPage'));
const ToolPage = lazy(() => import('./Pages/ToolPage'));
const VideoDownload = lazy(() => import('./Pages/VideoDownload'));
const Messages = lazy(() => import('./Pages/Messages'));
const AuthPage = lazy(() => import('./Pages/AuthPage'));
const AccountPage = lazy(() => import('./Pages/AccountPage'));
const PricingPage = lazy(() => import('./Pages/PricingPage'));
const DocsPage = lazy(() => import('./Pages/DocsPage'));
const TermsPage = lazy(() => import('./Pages/TermsPage'));
const RefundPage = lazy(() => import('./Pages/RefundPage'));
const SettingsPage = lazy(() => import('./Pages/SettingsPage'));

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
  return (
    <div className={isAuth ? 'app-shell is-auth' : 'app-shell'}>
      {isAuth ? <AuthHeader /> : <><AppNav /><TopBar /></>}
      <div className="app-content" id="workspace-start" tabIndex={-1}>
        <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/tools" element={<ToolsPage />} />
          <Route path="/tools/:id" element={<ToolPage />} />
          {/* Redirects from the previous standalone tool routes */}
          <Route path="/pdf-tools" element={<Navigate to="/tools/pdf" replace />} />
          <Route path="/merge-pdfs" element={<Navigate to="/tools/merge-pdf" replace />} />
          <Route path="/split-pdfs" element={<Navigate to="/tools/split-pdf" replace />} />
          <Route path="/compress-pdf" element={<Navigate to="/tools/compress-pdf" replace />} />
          <Route path="/pdf-to-image" element={<Navigate to="/tools/pdf" replace />} />
          <Route path="/pdf-to-text" element={<Navigate to="/tools/pdf-to-text" replace />} />
          <Route path="/word-to-pdf" element={<Navigate to="/tools/word-to-pdf" replace />} />
          <Route path="/image-conversion" element={<Navigate to="/tools/convert-picture" replace />} />
          <Route path="/image-to-text" element={<Navigate to="/tools/picture-to-text" replace />} />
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
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/:section" element={<SettingsPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
        </Suspense>
        {!isAuth && <Footer />}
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
