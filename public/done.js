// The last page in the small window where Google Drive, Dropbox or OneDrive was opened.
const { mark, ok } = document.documentElement.dataset;
if (mark) new BroadcastChannel('mysms.from').postMessage({ mark, ok: ok === '1' });
window.close();
