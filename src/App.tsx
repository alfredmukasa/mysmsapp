import React, { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import HomePage from './Pages/HomePage'

const FileWorkspace = lazy(() => import('./tools/FileWorkspace'))
const MessageApp = lazy(() => import('./components/message/MessageApp'))
const AboutPage = lazy(() => import('./Pages/AboutPage'))
const VideoDownload = lazy(() => import('./components/videodownloader/Videodownload'))
const legacy: Record<string,string> = {
  '/image-to-text':'txt', '/pdf-tools':'', '/image-conversion':'',
  '/pdf-to-image':'pages', '/merge-pdfs':'merge', '/word-to-pdf':'pdf',
  '/split-pdfs':'split', '/compress-pdf':'', '/pdf-to-text':'txt',
}

export default function App() {
  return <BrowserRouter><Suspense fallback={<main role="status" style={{padding:'2rem'}}>Loading…</main>}><Routes>
    <Route path="/" element={<HomePage />} />
    <Route path="/tools" element={<FileWorkspace />} />
    <Route path="/messages/*" element={<MessageApp />} />
    <Route path="/about" element={<AboutPage />} />
    <Route path="/video-downloader" element={<VideoDownload />} />
    {Object.entries(legacy).map(([from,action]) => <Route key={from} path={from} element={<Navigate replace to={action ? '/tools?action='+action : '/tools'} />} />)}
    <Route path="*" element={<Navigate replace to="/" />} />
  </Routes></Suspense></BrowserRouter>
}
