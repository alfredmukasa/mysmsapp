/** Dark unless somebody chose cream. public/theme.js puts the choice back before the page is drawn. */
import { useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light';
const KEY = 'mysms.theme';
const listeners = new Set<() => void>();
const current = (): Theme => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

function show(theme: Theme) {
  if (theme === 'light') document.documentElement.dataset.theme = 'light';
  else delete document.documentElement.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#fdfaf1' : '#0a0a0c');
  listeners.forEach((tell) => tell());
}
// Another tab of the site follows at once.
window.addEventListener('storage', (e) => { if (e.key === KEY) show(e.newValue === 'light' ? 'light' : 'dark'); });

export function setTheme(theme: Theme) {
  try { localStorage.setItem(KEY, theme); } catch { /* storage is off: it lasts until the page is left */ }
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!calm && 'startViewTransition' in document) document.startViewTransition(() => show(theme));
  else show(theme);
}

export const useTheme = () => useSyncExternalStore((tell) => { listeners.add(tell); return () => { listeners.delete(tell); }; }, current);
