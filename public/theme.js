/* Runs before the page is drawn, so somebody who chose the cream theme never sees a dark flash. See src/workspace/theme.ts. */
try {
  if (localStorage.getItem('mysms.theme') === 'light') {
    document.documentElement.dataset.theme = 'light';
    document.querySelector('meta[name="theme-color"]').content = '#fdfaf1';
  }
} catch (e) { /* storage is off: dark */ }
