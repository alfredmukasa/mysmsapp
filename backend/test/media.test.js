const h = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let origin; let app;
test.before(async () => { origin = await h.startOrigin(); app = await h.startApp(); });
test.after(() => { origin.close(); app.close(); });

const post = (path, body, init = {}) => fetch(app.base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...init });

test('info returns metadata from an allowed source', async () => {
  const res = await post('/api/media/info', { url: `${origin.base}/speech.mp4` });
  const info = await res.json();
  assert.equal(res.status, 200, JSON.stringify(info));
  assert.equal(info.title, 'speech');
  assert.deepEqual([info.qualities[0].id, info.qualities.at(-1).id], ['best', 'audio']);
});

test('internal destinations are refused on every media route, including after a redirect', async () => {
  for (const url of ['http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1:1/x', 'file:///etc/passwd']) {
    assert.equal((await post('/api/media/info', { url })).status, 400);
    assert.equal((await post('/api/media/download', { url })).status, 400);
    assert.equal((await post('/api/media/transcribe', { url })).status, 400);
    assert.equal((await fetch(`${app.base}/api/media/stream?url=${encodeURIComponent(url)}`)).status, 400);
  }
  const redirected = await Promise.all(['/to-metadata', '/to-private'].map((path) => post('/api/media/info', { url: origin.base + path })));
  assert.deepEqual(redirected.map((r) => r.status), [400, 400]);
});

test('a site that says no is explained in plain words', async () => {
  const { refusal } = require('../media');
  const says = [
    ['ERROR: [generic] Got HTTP Error 403 caused by Cloudflare anti-bot challenge; try again with  --extractor-args "generic:impersonate"', /does not let us/],
    ['ERROR: [youtube] abc: Sign in to confirm you\u2019re not a bot. Use --cookies-from-browser', /does not let us/],
    ['ERROR: [vimeo] 1: The web client only works when logged-in. Use --cookies, --username and --password', /sign in on its own site/],
    ['ERROR: [youtube] abc: Private video. Sign in if you have been granted access', /sign in on its own site/],
    ['ERROR: Unsupported URL: https://example.com/', /no video/], ['ERROR: something new', /could not be opened/],
  ];
  for (const [said, plain] of says) { assert.match(refusal(said), plain, said); assert.doesNotMatch(refusal(said), /--|HTTP|ERROR/); }
  const gone = await post('/api/media/info', { url: `${origin.base}/not-there.mp4` });
  assert.deepEqual([gone.status, (await gone.json()).message], [400, 'There is no video we can open at that link.']);
});

test('stream supports whole-file and range requests', async () => {
  const size = fs.statSync(h.fixture('speech.mp4')).size;
  const url = `${app.base}/api/media/stream?q=best&url=${encodeURIComponent(`${origin.base}/speech.mp4`)}`;
  const whole = await fetch(url);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('content-type'), 'video/mp4');
  assert.equal(Buffer.compare(Buffer.from(await whole.arrayBuffer()), fs.readFileSync(h.fixture('speech.mp4'))), 0);
  const part = await fetch(url, { headers: { range: 'bytes=100-199' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), `bytes 100-199/${size}`);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
});

test('playback survives a site that drops the first request, and simultaneous plays share one lookup', async () => {
  const size = fs.statSync(h.fixture('speech.mp4')).size;
  const play = (name) => fetch(`${app.base}/api/media/stream?q=best&url=${encodeURIComponent(`${origin.base}${name}`)}`);
  const [one, two, down] = await Promise.all([play('/hiccup/speech.mp4'), play('/hiccup/speech.mp4'), play('/down/speech.mp4')]);
  assert.deepEqual([one.status, two.status], [200, 200]);
  for (const r of [one, two]) assert.equal((await r.arrayBuffer()).byteLength, size);
  // One dropped, one lookup of two requests at most, and one for each player.
  assert.ok(origin.hits.filter((x) => x.url === '/hiccup/speech.mp4').length <= 5, JSON.stringify(origin.hits));
  assert.equal(down.status, 502);
  assert.match((await down.json()).message, /^The video site did not answer\. Try again in a moment\.$/);
});

test('download returns a decodable file with a safe name', async () => {
  const res = await post('/api/media/download', { url: `${origin.base}/speech.mp4`, quality: 'best', title: '../../evil "name"\r\nx' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'video/mp4');
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="[\w .-]+\.mp4"$/);
  assert.doesNotMatch(res.headers.get('content-disposition'), /[/\\]/);
  const video = h.decode(h.save('dl.mp4', Buffer.from(await res.arrayBuffer())));
  assert.deepEqual([video.width, video.height], [320, 240]);
  const audio = await post('/api/media/download', { url: `${origin.base}/speech.mp4`, quality: 'audio', title: 'a' });
  assert.equal(audio.status, 200);
  assert.match(audio.headers.get('content-disposition'), /a\.mp3/);
  assert.ok((await audio.arrayBuffer()).byteLength > 5000);
});

test('a link that answers with a list of files cannot make the server open them', async () => {
  const theirs = path.join(process.env.MEDIA_TMP_DIR, 'somebody'); fs.mkdirSync(theirs);
  const file = path.join(theirs, 'media.mp4'); fs.copyFileSync(h.fixture('speech.mp4'), file);
  const playlist = (at) => `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:9\n#EXTINF:9.0,\n${at}\n#EXT-X-ENDLIST\n`;
  origin.fakes.set('/whole.mkv', playlist(file)); origin.fakes.set('/url.mkv', playlist(`file://${file}`)); origin.fakes.set('/up.mkv', playlist('../somebody/media.mp4'));
  origin.fakes.set('/joined.mkv', `ffconcat version 1.0\nfile '${file}'\n`);
  origin.fakes.set('/real.mkv', fs.readFileSync(file));
  try {
    await Promise.all(['whole', 'url', 'up', 'joined'].flatMap((name) => ['best', 'audio'].map(async (quality) => {
      const res = await post('/api/media/download', { url: `${origin.base}/${name}.mkv`, quality, title: 'x' });
      const body = Buffer.from(await res.arrayBuffer());
      assert.ok(res.status >= 400, `${name} ${quality} gave ${res.status} and ${body.length} bytes`);
      assert.ok(!body.includes(process.env.MEDIA_TMP_DIR), `says where files lie: ${body}`);
    })));
    for (const quality of ['best', 'audio']) assert.equal((await post('/api/media/download', { url: `${origin.base}/real.mkv`, quality, title: 'x' })).status, 200, `a real video, ${quality}`);
  } finally { fs.rmSync(theirs, { recursive: true }); }
});

test('unknown routes are JSON 404s', async () => {
  const res = await fetch(`${app.base}/api/nope`);
  assert.equal(res.status, 404); assert.equal((await res.json()).message, 'Not found.');
});
