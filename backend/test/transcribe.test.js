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

test('a longer recording arrives in parts, cut between words, that add up to the whole transcript', async () => {
  const events = await h.readEvents(await fetch(`${app.base}/api/media/transcribe`, { method: 'POST', body: h.form('speech-long.mp4', fs.readFileSync(h.fixture('speech-long.mp4'))) }));
  const { event, data } = events.at(-1);
  assert.equal(event, 'done', JSON.stringify(data));
  const parts = events.filter((e) => e.event === 'part').map((e) => e.data);
  assert.deepEqual(parts.map((p) => p.part), [0, 1, 2]);
  assert.deepEqual(parts.flatMap((p) => p.segments), data.segments);
  parts.forEach((p) => p.segments.forEach((s) => assert.equal(s.part, p.part))); // so the end result keeps its headings
  data.segments.forEach((s, i) => assert.ok(s.end >= s.start && (i === 0 || s.start >= data.segments[i - 1].start), JSON.stringify(s)));
  // The same words are said twelve times over. A cut in the middle of a word would damage one of them.
  // (The model hears "brown" as "round" in places; that is not about the cuts.)
  const whole = /the quick (brown|round) fox jumps over the lazy dog this is a test of the video transcription service/g;
  assert.equal(words(data.text).replace(/ +/g, ' ').match(whole).length, 12, data.text);
  assert.deepEqual(events.filter((e) => e.data.phase === 'transcribe').map((e) => [e.data.done, e.data.total]), [[0, 3], [1, 3], [2, 3], [3, 3]]);
  // Each part is sent before the progress that counts it, and long before the end.
  assert.ok(events.findIndex((e) => e.event === 'part') < events.findIndex((e) => e.data.done === 1));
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
  const finished = await state('job-00000001');
  assert.match(words(finished.result.text), /lazy dog/);
  assert.deepEqual(finished.parts, [finished.result.segments]);
  assert.deepEqual((await (await fetch(`${app.base}/internal/jobs/job-00000001?from=1`, { headers })).json()).parts, [], 'only parts not yet collected');
  assert.equal((await start('job-00000003')).status, 202);
  await fetch(`${app.base}/internal/jobs/job-00000003`, { method: 'DELETE', headers });
  assert.ok(await h.until(async () => (await state('job-00000003')).status === 'cancelled', 45000));
  assert.ok(await h.until(() => h.leftovers().length === 0));
});
