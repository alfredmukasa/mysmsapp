import './mainAddress'; // first: nothing else should start at the other address
import React from 'react';
import { createRoot } from 'react-dom/client';
import 'bootstrap/dist/css/bootstrap.css';  // Import Bootstrap CSS
import 'bootstrap/dist/js/bootstrap.bundle.min.js';
import '@fontsource-variable/geist';  // Geist variable font (UI typeface)
import './index.css';  // Import your custom CSS file, which includes Tailwind CSS
import App from './App.tsx';  // Your App component
import { watchForUpdates } from './workspace/fresh';
import '@fortawesome/fontawesome-free/css/all.min.css';
//import './App.css'; // Add CSS for modern styling


watchForUpdates();
createRoot(document.getElementById('root')!).render(
  <App />
);
