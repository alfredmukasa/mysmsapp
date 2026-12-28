/** The site is replaced while people have it open, and then a part of the old one can't be fetched any more. */
import { lazy, type ComponentType } from 'react';
import Missing from './Missing';

const TRIED = 'fresh-tried';

/** Says so in plain words, wherever the failure ends up being shown. */
export function watchForUpdates() {
  window.addEventListener('vite:preloadError', (e) => {
    const { payload } = e as Event & { payload?: Error };
    if (payload) payload.message = navigator.onLine ? 'The site was just updated. Reload the page and try again.' : 'You are offline. Connect to the internet and try again.';
  });
}

/** A page of its own file. If that file is gone the site is loaded again, once, which finds the new one. */
export const page = <P extends object>(load: () => Promise<{ default: ComponentType<P> }>) => lazy(async (): Promise<{ default: ComponentType<P> }> => {
  const tried = sessionStorage.getItem(TRIED);
  sessionStorage.removeItem(TRIED);
  try { return await load(); } catch {
    if (!navigator.onLine || tried) return { default: Missing };
    sessionStorage.setItem(TRIED, '1');
    window.location.reload();
    return new Promise<never>(() => {}); // this page is on its way out
  }
});
