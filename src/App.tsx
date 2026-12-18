import React from 'react';
import { Link, Navigate, Route, BrowserRouter as Router, Routes } from 'react-router-dom';
import HomePage from './Pages/HomePage';
import PDFTools from './Pages/PDFTools';
import ImageConversion from './Pages/ImageConversion';
import ImageToText from './Pages/ImageToText';
import VideoDownload from './Pages/VideoDownload';
import Messages from './Pages/Messages';
import AboutPage from './Pages/AboutPage';
import { AppNav } from './workspace/Chrome';
import ToolsLayout from './workspace/ToolsLayout';
import './Styles/workspace.css';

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
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/tools" element={<ToolsLayout />}>
            <Route index element={<Navigate to="/tools/documents" replace />} />
            <Route path="documents" element={<PDFTools />} />
            <Route path="documents/:tool" element={<PDFTools />} />
            <Route path="images" element={<ImageConversion />} />
            <Route path="text" element={<ImageToText />} />
          </Route>
          {/* Redirects from the previous standalone tool routes */}
          <Route path="/pdf-tools" element={<Navigate to="/tools/documents" replace />} />
          <Route path="/merge-pdfs" element={<Navigate to="/tools/documents/merge" replace />} />
          <Route path="/split-pdfs" element={<Navigate to="/tools/documents/split" replace />} />
          <Route path="/compress-pdf" element={<Navigate to="/tools/documents/compress" replace />} />
          <Route path="/pdf-to-image" element={<Navigate to="/tools/documents/to-image" replace />} />
          <Route path="/pdf-to-text" element={<Navigate to="/tools/documents/to-text" replace />} />
          <Route path="/word-to-pdf" element={<Navigate to="/tools/documents/word" replace />} />
          <Route path="/image-conversion" element={<Navigate to="/tools/images" replace />} />
          <Route path="/image-to-text" element={<Navigate to="/tools/text" replace />} />
          <Route path="/video-downloader" element={<VideoDownload />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/messages/generate" element={<Messages />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </div>
    </div>
  </Router>
);

export default App;
