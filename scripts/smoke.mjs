/**
 * Quick, read-only checks against a running copy of the app. Uploads nothing. Passing means routing and access rules are right, not that every tool works:
 * run the browser tests and the runbook's manual checks for that.
 *
 *   npm run smoke -- https://app.example.com
 *   ACCESS_TOKEN=<CF_Authorization cookie> npm run smoke -- https://…   also checks the container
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

for (const path of ['/', '/messages', '/messages/generate', '/video-downloader', '/about', '/no/such/page']) {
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
// A local build uses a pretend sign-in, so this can only be judged on a real address.
const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin);
if (local) console.log('– sign-in checks skipped on a local address');
else for (const [method, path] of [['POST', '/api/uploads'], ['GET', '/api/jobs'], ['POST', '/api/media/info'], ['POST', '/api/media/transcribe'], ['POST', '/api/convert-to-image'], ['GET', '/api/health/container']]) {
  await check(`${method} ${path} refuses strangers`, async () => { const r = await get(path, { method, headers: { origin, 'cf-access-jwt-assertion': 'forged.token.value', cookie: 'CF_Authorization=forged; mysms_local_user=admin%40example.test' } }); return ![401, 503].includes(r.status) && `status ${r.status}`; });
}
if (process.env.ACCESS_TOKEN) {
  await check('container starts with every tool', async () => { const r = await get('/api/convert/capabilities', { headers: { cookie: `CF_Authorization=${process.env.ACCESS_TOKEN}` } }); const c = await r.json(); return !(r.ok && c.office && c.imagemagick && c.pdf) && `status ${r.status}`; });
} else console.log('– container not checked (set ACCESS_TOKEN)');
const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
