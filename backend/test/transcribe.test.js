const h = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

let origin; let app;
test.before(async () => { origin = await h.startOrigin(); app = await h.startApp(); });
test.after(() => { origin.close(); app.close(); });

const post = (path, body, init = {}) => fetch(app.base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...init });
const words = (text) => text.toLowerCase().replace(/[^a-z ]/g, '');

test('transcribes the known words from an uploaded file, reporting progress first', async () => {
  const res = await fetch(`${app.base}/api/media/transcribe`, { method: 'POST', body: h.form('speech.mp4', fs.readFileSync(h.fixture('speech.mp4'))) });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const events = await h.readEvents(res);
  assert.equal(events.at(-1).event, 'done', JSON.stringify(events.at(-1)));
  assert.ok(events.some((e) => e.event === 'progress' && e.data.phase === 'transcribe'));
  assert.match(words(events.at(-1).data.text), /quick brown fox jumps over the lazy dog/);
  assert.ok(events.at(-1).data.segments.length >= 1);
});

test('transcribes the known words from a link', async () => {
  const events = await h.readEvents(await post('/api/media/transcribe', { url: `${origin.base}/speech.mp4` }));
  assert.match(words(events.at(-1).data.text || ''), /quick brown fox/);
  assert.equal(events[0].data.phase, 'fetch');
});

test('a file that is not media fails clearly, and a playlist cannot reach other files', async () => {
  for (const [name, body] of [['bad.mp4', 'not a video'], ['list.m3u8', '#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n'], ['c.txt', "ffconcat version 1.0\nfile '/etc/passwd'\n"]]) {
    const events = await h.readEvents(await fetch(`${app.base}/api/media/transcribe`, { method: 'POST', body: h.form(name, body) }));
    assert.deepEqual([events.at(-1).event, events.at(-1).data.message], ['failed', 'Could not read audio from this file.']);
  }
});

test('disconnecting stops the work, frees the slot and removes temporary files', async () => {
  const { transcriptions } = require('../jobs');
  const abort = new AbortController();
  const res = await fetch(`${app.base}/api/media/transcribe`, { method: 'POST', signal: abort.signal, body: h.form('speech.mp4', fs.readFileSync(h.fixture('speech.mp4'))) });
  assert.equal(transcriptions.active, 1);
  const busy = await post('/api/media/transcribe', { url: `${origin.base}/speech.mp4` });
  assert.equal(busy.status, 503); assert.equal(busy.headers.get('retry-after'), '15');
  await assert.rejects(h.readEvents(res, () => abort.abort()));
  // The chunk being recognised finishes first; on a loaded, emulated machine that takes a while.
  assert.ok(await h.until(() => transcriptions.active === 0, 45000), 'slot released');
  assert.ok(await h.until(() => h.leftovers().length === 0), `left ${h.leftovers()}`);
});

test('internal job routes need the token, run once per id, and can be cancelled', async () => {
  const headers = { 'x-internal-token': process.env.INTERNAL_TOKEN };
  assert.equal((await fetch(`${app.base}/internal/jobs/job-00000001`)).status, 404);
  assert.equal((await fetch(`${app.base}/internal/jobs/job-00000001`, { headers: { 'x-internal-token': 'x'.repeat(process.env.INTERNAL_TOKEN.length) } })).status, 404);
  const body = fs.readFileSync(h.fixture('speech.mp4'));
  const start = (id, extra = {}) => fetch(`${app.base}/internal/jobs/${id}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/octet-stream', ...extra }, body });
  assert.equal((await start('job-00000009', { 'x-source-size': String(body.length + 1) })).status, 400);
  assert.equal((await start('job-00000001')).status, 202);
  assert.equal((await start('job-00000001')).status, 202, 'repeat delivery is accepted without a second run');
  assert.equal((await start('job-00000002')).status, 503, 'one at a time');
  const state = async (id) => (await fetch(`${app.base}/internal/jobs/${id}`, { headers })).json();
  assert.ok(await h.until(async () => (await state('job-00000001')).status === 'done', 40000));
  assert.match(words((await state('job-00000001')).result.text), /lazy dog/);
  assert.equal((await start('job-00000003')).status, 202);
  await fetch(`${app.base}/internal/jobs/job-00000003`, { method: 'DELETE', headers });
  assert.ok(await h.until(async () => (await state('job-00000003')).status === 'cancelled', 45000));
  assert.ok(await h.until(() => h.leftovers().length === 0));
});
