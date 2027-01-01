const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

process.env.INTERNAL_TOKEN = 'test-internal-token-0123456789';
process.env.MEDIA_TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mysms-test-'));

const fixture = (name) => path.join(__dirname, 'fixtures', name);
const listen = (server) => new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });

/** A tiny origin with byte ranges, standing in for a public video site. */
async function startOrigin() {
  const hits = []; const fakes = new Map();
  const server = http.createServer((req, res) => {
    hits.push({ url: req.url, range: req.headers.range || '' });
    if (req.url === '/to-metadata') { res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' }); return res.end(); }
    if (req.url === '/to-private') { res.writeHead(302, { location: 'http://10.0.0.1/video.mp4' }); return res.end(); }
    // A site having a bad moment: the first request for this address is dropped.
    if (req.url === '/hiccup/speech.mp4' && hits.filter((h) => h.url === req.url).length === 1) return req.socket.destroy();
    if (req.url === '/down/speech.mp4') return req.socket.destroy();
    // Something else under the name of a video: a test puts here what these addresses answer.
    const fake = fakes.get(req.url);
    if (fake) { res.writeHead(200, { 'content-type': 'video/x-matroska', 'content-length': Buffer.byteLength(fake) }); return res.end(req.method === 'HEAD' ? undefined : fake); }
    if (!req.url.endsWith('/speech.mp4')) { res.writeHead(404); return res.end(); }
    const data = fs.readFileSync(fixture('speech.mp4'));
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const from = m ? Number(m[1]) : 0;
    const to = m && m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
    const headers = { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': to - from + 1 };
    if (m) headers['content-range'] = `bytes ${from}-${to}/${data.length}`;
    res.writeHead(m ? 206 : 200, headers);
    return res.end(req.method === 'HEAD' ? undefined : data.subarray(from, to + 1));
  });
  const port = await listen(server);
  process.env.EGRESS_TEST_HOSTS = `127.0.0.1:${port}`;
  return { base: `http://127.0.0.1:${port}`, hits, fakes, close: () => server.close() };
}

async function startApp() {
  const { app } = require('../app');
  const server = http.createServer(app);
  const port = await listen(server);
  return { base: `http://127.0.0.1:${port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

/** Decode the first frame/image to raw RGB, proving the file really is what it says. */
function decode(file) {
  const ffmpeg = require('ffmpeg-static');
  const probe = (() => { try { execFileSync(ffmpeg, ['-hide_banner', '-i', file], { stdio: 'pipe' }); return ''; } catch (e) { return e.stderr.toString(); } })();
  const [, width, height] = /Stream.*Video.*?,\s(\d+)x(\d+)/.exec(probe) || [];
  const rgb = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
  return { width: Number(width), height: Number(height), rgb };
}

/** A ZIP, which is what Word and OpenDocument files are, from names and their text. */
function zip(files) {
  const { crc32 } = require('node:zlib');
  const parts = []; const list = []; let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text); const label = Buffer.from(name);
    const about = Buffer.alloc(26); about.writeUInt16LE(20, 0); about.writeUInt32LE(crc32(data), 10); about.writeUInt32LE(data.length, 14); about.writeUInt32LE(data.length, 18); about.writeUInt16LE(label.length, 22);
    const end = Buffer.alloc(14); end.writeUInt32LE(at, 10);
    list.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), about, end, label);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), about, label, data); at += 30 + label.length + data.length;
  }
  const index = Buffer.concat(list); const n = Object.keys(files).length;
  const tail = Buffer.alloc(22); tail.write('PK\x05\x06', 'latin1'); tail.writeUInt16LE(n, 8); tail.writeUInt16LE(n, 10); tail.writeUInt32LE(index.length, 12); tail.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, index, tail]);
}

const save = (name, buffer) => { const f = path.join(process.env.MEDIA_TMP_DIR, name); fs.writeFileSync(f, buffer); return f; };
const form = (name, data, fields = {}) => { const f = new FormData(); f.append('file', new Blob([data]), name); Object.entries(fields).forEach(([k, v]) => f.append(k, v)); return f; };

async function readEvents(res, onEvent = () => {}) {
  const events = [];
  let buf = '';
  const dec = new TextDecoder();
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    for (let i = buf.indexOf('\n\n'); i >= 0; i = buf.indexOf('\n\n')) {
      const raw = buf.slice(0, i); buf = buf.slice(i + 2);
      const event = /^event: (.*)$/m.exec(raw)?.[1];
      if (!event) continue;
      const item = { event, data: JSON.parse(/^data: (.*)$/m.exec(raw)[1]), at: Date.now() };
      events.push(item); onEvent(item);
    }
  }
  return events;
}
const leftovers = () => fs.readdirSync(process.env.MEDIA_TMP_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const until = async (check, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await check()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };

module.exports = { fixture, startOrigin, startApp, decode, save, zip, form, readEvents, leftovers, until };
