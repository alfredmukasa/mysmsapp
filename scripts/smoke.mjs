/**
 * Quick, read-only checks against a running copy of the app. Uploads nothing. Passing means routing and access rules are right, not that every tool works:
 * run the browser tests and the runbook's manual checks for that.
 *
 *   npm run smoke -- https://app.example.com
 *   SESSION=<value of the __Secure-mysms.session_token cookie> npm run smoke -- https://…   also checks the container
 */
const origin = (process.argv[2] ?? '').replace(/\/$/, '');
if (!/^https?:\/\//.test(origin)) { console.error('Usage: npm run smoke -- https://app.example.com'); process.exit(1); }
const results = [];
const check = async (label, work) => {
  try { const problem = await work(); results.push(!problem); console.log(`${problem ? '✖' : '✔'} ${label}${problem ? `: ${problem}` : ''}`); }
  catch (e) { results.push(false); console.log(`✖ ${label}: ${e.message}`); }
};
const get = (path, init) => fetch(origin + path, { redirect: 'manual', signal: AbortSignal.timeout(120_000), ...init });
const isJson = (r) => (r.headers.get('content-type') ?? '').includes('application/json');

for (const path of ['/', '/messages', '/messages/generate', '/video-downloader', '/about', '/signin', '/signup', '/account', '/no/such/page']) {
  await check(`page ${path}`, async () => { const r = await get(path); const html = await r.text(); return r.status !== 200 ? `status ${r.status}` : !html.includes('id="root"') && 'not the app'; });
}
await check('app code never calls localhost', async () => {
  const html = await (await get('/')).text();
  for (const src of [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1])) if (/localhost:5050/.test(await (await get(src)).text())) return src;
  return '';
});
await check('unknown API routes are JSON 404s', async () => { const r = await get('/api/no-such-route'); return (r.status !== 404 || !isJson(r)) && `status ${r.status}`; });
await check('health', async () => { const r = await get('/api/health'); return r.status !== 200 && `status ${r.status}`; });
await check('configuration is private and uncached', async () => { const r = await get('/api/config'); return !(r.headers.get('cache-control') ?? '').includes('no-store') && 'cacheable'; });
await check('protective headers', async () => {
  const r = await get('/');
  const missing = ['content-security-policy', 'x-frame-options', 'x-content-type-options', 'strict-transport-security', 'referrer-policy'].filter((h) => !r.headers.get(h));
  return missing.length > 0 && `missing ${missing.join(', ')}`;
});
await check('payment messages without a signature are refused', async () => { const r = await get('/api/billing/webhook', { method: 'POST', body: '{"type":"customer.subscription.created"}', headers: { 'stripe-signature': 't=1,v1=00' } }); return ![400, 503].includes(r.status) && `status ${r.status}`; });
for (const [method, path] of [['POST', '/api/uploads'], ['GET', '/api/jobs'], ['POST', '/api/media/info'], ['POST', '/api/media/transcribe'], ['POST', '/api/convert-to-image'], ['GET', '/api/account'], ['POST', '/api/billing/checkout'], ['GET', '/api/health/container']]) {
  await check(`${method} ${path} refuses strangers`, async () => { const r = await get(path, { method, headers: { origin, cookie: '__Secure-mysms.session_token=forged.token; mysms.session_token=forged.token' } }); return ![401, 503].includes(r.status) && `status ${r.status}`; });
}
if (process.env.SESSION) {
  await check('container starts with every tool', async () => { const r = await get('/api/convert/capabilities', { headers: { cookie: `__Secure-mysms.session_token=${process.env.SESSION}` } }); const c = await r.json(); return !(r.ok && c.office && c.imagemagick && c.pdf) && `status ${r.status}`; });
} else console.log('– container not checked (set SESSION)');
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
