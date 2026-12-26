/** Design preview of the account pages with sample data. Never part of the real build (see vite.config.ts here). */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import 'bootstrap/dist/css/bootstrap.css';
import '@fontsource-variable/geist';
import '../src/index.css';
import '../src/Styles/workspace.css';
import '../src/Styles/account.css';
import './preview.css';
import AccountPage from '../src/Pages/AccountPage';
import PricingPage from '../src/Pages/PricingPage';
import { AppNav, Footer, TopBar } from '../src/workspace/Chrome';
import { refreshConfig } from '../src/api/client';
import { pretend, state, VIEWS, type View } from './pretend';

window.fetch = pretend as typeof fetch;

const Elsewhere = () => <main className="ws"><h1>Not in this preview</h1><p>Only the account and pricing pages are here.</p><Link to="/account">Back to the account</Link></main>;

function Preview() {
  const [view, setView] = useState<View>('free');
  const show = (v: View) => { state.reset(v); void refreshConfig().then(() => setView(v)); };
  return (
    <MemoryRouter initialEntries={['/account']}>
      <div className="pv-bar" role="group" aria-label="Preview as">
        <span>Sample data. Show as</span>
        {VIEWS.map(([id, label]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => show(id)}>{label}</button>)}
      </div>
      <div className="app-shell">
        <AppNav /><TopBar />
        <div className="app-content" id="workspace-start" tabIndex={-1}>
          <Routes>
            <Route path="/account" element={<AccountPage key={view} />} />
            <Route path="/pricing" element={<PricingPage />} />
            <Route path="*" element={<Elsewhere />} />
          </Routes>
          <Footer />
        </div>
      </div>
    </MemoryRouter>
  );
}
state.reset('free');
createRoot(document.getElementById('root')!).render(<Preview />);
