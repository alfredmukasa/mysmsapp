import React, { Suspense, lazy } from 'react';
import { Link, Navigate, Route, BrowserRouter as Router, Routes } from 'react-router-dom';
import HomePage from './Pages/HomePage';
import AboutPage from './Pages/AboutPage';
import { AppNav } from './workspace/Chrome';
import './Styles/workspace.css';

// Heavy routes are code-split so their deps (Lottie, jsPDF, react-player)
// load only when the user opens them.
const VideoDownload = lazy(() => import('./Pages/VideoDownload'));
const Messages = lazy(() => import('./Pages/Messages'));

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

const App = () => (
  <Router>
    <div className="app-shell">
      <AppNav />
      <div className="app-content" id="workspace-start" tabIndex={-1}>
        <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/tools/*" element={<Navigate to="/" replace />} />
          {/* Redirects from the previous standalone tool routes */}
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
          <Route path="*" element={<NotFound />} />
        </Routes>
        </Suspense>
      </div>
    </div>
  </Router>
);

export default App;
