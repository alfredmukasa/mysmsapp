/* Runs before the page is drawn, so somebody who chose the cream theme, or a sidebar with only icons, never sees it jump. See src/workspace/theme.ts and Chrome.tsx. */
try {
  if (localStorage.getItem('mysms.theme') === 'light') {
    document.documentElement.dataset.theme = 'light';
    document.querySelector('meta[name="theme-color"]').content = '#fdfaf1';
  }
  if (localStorage.getItem('mysms.rail') === 'icons') document.documentElement.dataset.rail = 'icons';
} catch (e) { /* storage is off: dark, with names */ }
