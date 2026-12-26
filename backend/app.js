const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const media = require('./media');
const jobs = require('./jobs');
const { convert, capabilities } = require('./convert');
const { gate } = require('./lib/proc');
const { parsePublicUrl } = require('./lib/egress');

const MB = 1024 * 1024;
const MAX_UPLOAD = (Number(process.env.MAX_UPLOAD_MB) || 1024) * MB; // transcription
const MAX_CONVERT = (Number(process.env.MAX_CONVERT_MB) || 100) * MB;
const conversions = gate(Number(process.env.MAX_CONVERSIONS) || 2);
const downloads = gate(Number(process.env.MAX_DOWNLOADS) || 2);

const app = express();
app.disable('x-powered-by');

// Behind the Cloudflare Worker everything is same-origin. For direct access in local
// development allow the Vite ports plus any origins in ALLOWED_ORIGIN (comma-separated).
const allowedOrigins = ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:5000', 'http://localhost:3000'];
if (process.env.ALLOWED_ORIGIN) allowedOrigins.push(...process.env.ALLOWED_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean));
app.use(cors({ origin: allowedOrigins, methods: ['GET', 'POST'], credentials: true }));
app.use(express.json({ limit: '64kb' }));
app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); next(); });

/* ---- helpers ---- */

/** Each upload gets its own directory, so cleanup is one delete whatever happened. */
const uploader = (limit) => {
  const handler = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => { req.workDir = req.workDir || media.newTempDir(); cb(null, req.workDir); },
      filename: (req, file, cb) => cb(null, 'upload'),
    }),
    limits: { fileSize: limit, files: 1, fields: 10, fieldSize: 16 * 1024 },
    defParamCharset: 'utf8', // how browsers send file names
  }).single('file');
  return (req, res, next) => handler(req, res, (error) => {
    res.on('close', () => { if (req.workDir) media.rmrf(req.workDir); });
    if (!error) return next();
    if (req.workDir) media.rmrf(req.workDir);
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: `Files can be up to ${Math.round(limit / MB)} MB.` });
    return res.status(400).json({ message: 'That upload could not be read.' });
  });
};

/** Save a raw request body to disk with a hard size limit. */
async function saveBody(req, limit) {
  const dir = media.newTempDir();
  const file = path.join(dir, 'upload');
  let size = 0;
  const meter = new Transform({
    transform(chunk, enc, cb) {
      size += chunk.length;
      if (size > limit) cb(Object.assign(new Error(`Files can be up to ${Math.round(limit / MB)} MB.`), { status: 413 }));
      else cb(null, chunk);
    },
  });
  try {
    await pipeline(req, meter, fs.createWriteStream(file, { flags: 'wx' }));
    const expected = Number(req.headers['x-source-size']);
    if (expected && expected !== size) throw Object.assign(new Error('The upload was incomplete.'), { status: 400 });
    return { dir, file };
  } catch (e) { media.rmrf(dir); throw e; }
}

/** Abort signal tied to the client connection. `req` closes as soon as its body is read,
    so only `res` can tell us the client really left. */
const clientGone = (res) => {
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); });
  return abort.signal;
};

const sendError = (res, e, status, fallback) => {
  if (res.headersSent) return res.destroy();
  if (e && e.retryAfter) res.setHeader('Retry-After', String(e.retryAfter));
  return res.status((e && e.status) || status).json({ message: (e && e.message) || fallback });
};

const guardBins = (req, res, next) => (media.binsReady() ? next() : res.status(503).json({ message: media.missingBinsMessage() }));
/** Send a finished file under its name. Headers are plain ASCII, so the full name goes in `filename*`. */
const sendAs = (res, file, name, done) => {
  const plain = name.replace(/[^\w .()-]/g, '_');
  const full = encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  res.sendFile(path.resolve(file), { headers: { 'Content-Disposition': `attachment; filename="${plain}"; filename*=UTF-8''${full}` } }, done);
};
const safeName = (value, fallback) => String(value || '').replace(/\s+/g, ' ').replace(/[^\w .-]/g, '').replace(/^[ .]+/, '').slice(0, 80).trim() || fallback;

/* ---- health ---- */

app.get('/healthz', (req, res) => res.json({ ok: true }));
app.get('/readyz', async (req, res) => {
  const convertTools = await capabilities();
  const ready = media.binsReady() && media.modelInstalled() && convertTools.office && convertTools.imagemagick;
  res.status(ready ? 200 : 503).json({ ready, media: media.binsReady(), model: media.modelInstalled(), ...convertTools });
});

/* ---- configuration for the browser (the Worker answers this itself on Cloudflare) ---- */

app.get('/api/config', (req, res) => res.json({
  hosted: false,
  user: null,
  uploads: { sessions: false, maxTranscribeBytes: MAX_UPLOAD, maxConvertBytes: MAX_CONVERT },
}));

/* ---- Video tool: info / stream / download / transcribe ---- */

app.post('/api/media/info', guardBins, async (req, res) => {
  try {
    const url = parsePublicUrl(req.body && req.body.url).href;
    res.json(await media.probe(url, { signal: clientGone(res) }));
  } catch (e) { sendError(res, e, 400, 'Could not read that link.'); }
});

app.get('/api/media/stream', guardBins, async (req, res) => {
  try {
    const url = parsePublicUrl(req.query.url).href;
    await media.streamFormat(url, String(req.query.q || 'best'), req, res);
  } catch (e) { sendError(res, e, 400, 'This video cannot be played here.'); }
});

app.post('/api/media/download', guardBins, async (req, res) => {
  let release;
  try {
    const { quality, title } = req.body || {};
    const url = parsePublicUrl(req.body && req.body.url).href;
    release = downloads.enter();
    const job = await media.downloadToTemp(url, quality || 'best', { signal: clientGone(res) });
    res.download(job.file, `${safeName(title, 'video')}.${job.ext}`, () => media.rmrf(job.dir));
  } catch (e) { sendError(res, e, 400, 'Download failed.'); } finally { if (release) release(); }
});

// SSE transcription — accepts { url } (JSON) or a multipart "file" upload.
app.post('/api/media/transcribe', guardBins, uploader(MAX_UPLOAD), async (req, res) => {
  let release;
  let url;
  try {
    if (!req.file) url = parsePublicUrl(req.body && req.body.url).href;
    release = jobs.transcriptions.enter();
  } catch (e) { return sendError(res, e, 400, 'Paste a valid video link or drop a file.'); }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const signal = clientGone(res);
  let lastModelPct = -1;
  const send = (event, data) => { if (!signal.aborted) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const onProgress = (p) => {
    if (p.phase === 'model') { // throttle noisy model-download progress
      if (p.pct === lastModelPct) return;
      lastModelPct = p.pct;
    }
    send('progress', p);
  };
  const onPart = (part, segments) => send('part', { part, segments });
  const beat = setInterval(() => { if (!signal.aborted) res.write(': keep-alive\n\n'); }, 15000);
  try {
    send('done', req.file
      ? await media.transcribeFromFile(req.file.path, onProgress, signal, onPart)
      : await media.transcribeFromUrl(url, onProgress, signal, onPart));
  } catch (e) {
    send('failed', { message: (e && e.message) || 'Transcription failed.' });
  } finally {
    clearInterval(beat);
    release();
    if (!signal.aborted) res.end();
  }
  return undefined;
});

/* ---- File conversion ---- */

app.get('/api/convert/capabilities', async (req, res) => res.json(await capabilities()));

async function sendConversion(req, res, source, originalName, options, dir) {
  let release;
  try {
    release = conversions.enter();
    const result = await convert(source, originalName, options, dir, clientGone(res));
    const name = `${path.basename(originalName, path.extname(originalName))}.${result.ext}`;
    sendAs(res, result.file, name, () => media.rmrf(dir));
  } catch (e) {
    media.rmrf(dir);
    sendError(res, e.expose || e.retryAfter ? e : { message: 'Conversion failed for this file.' }, 500, 'Conversion failed for this file.');
  } finally { if (release) release(); }
}

app.post('/api/convert-to-image', uploader(MAX_CONVERT), (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'No file uploaded.' });
  return sendConversion(req, res, req.file.path, req.file.originalname, req.body || {}, req.workDir);
});

/* ---- Worker-only routes. The Worker never forwards public requests to /internal. ---- */

const internal = express.Router();
internal.use((req, res, next) => {
  const expected = process.env.INTERNAL_TOKEN || '';
  const given = String(req.headers['x-internal-token'] || '');
  const ok = expected.length >= 16 && given.length === expected.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  return ok ? next() : res.status(404).json({ message: 'Not found.' });
});

internal.post('/convert', async (req, res) => {
  try {
    const { dir, file } = await saveBody(req, MAX_CONVERT);
    res.on('close', () => media.rmrf(dir));
    await sendConversion(req, res, file, path.basename(String(req.query.name || 'file')), req.query, dir);
  } catch (e) { sendError(res, e, 500, 'Conversion failed for this file.'); }
});

internal.post('/jobs/:id', guardBins, async (req, res) => {
  try {
    if (!/^[\w-]{8,64}$/.test(req.params.id)) return res.status(400).json({ message: 'Bad job id.' });
    if (jobs.get(req.params.id)) { req.resume(); return res.status(202).json(jobs.get(req.params.id)); }
    const source = req.is('application/json') ? { url: parsePublicUrl(req.body.url).href } : await saveBody(req, MAX_UPLOAD);
    try { return res.status(202).json(jobs.start(req.params.id, source, Number(req.get('x-max-seconds')) || undefined)); } catch (e) { if (source.dir) media.rmrf(source.dir); throw e; }
  } catch (e) { return sendError(res, e, 500, 'Could not start the job.'); }
});
internal.get('/jobs/:id', (req, res) => {
  const state = jobs.get(req.params.id, Math.max(0, Math.floor(Number(req.query.from)) || 0));
  return state ? res.json(state) : res.status(404).json({ message: 'Unknown job.' });
});
internal.delete('/jobs/:id', (req, res) => { jobs.cancel(req.params.id); jobs.drop(req.params.id); res.json({ ok: true }); });
app.use('/internal', internal);

/* ---- fallbacks ---- */

app.use((req, res) => res.status(404).json({ message: 'Not found.' }));
app.use((error, req, res, next) => sendError(res, { message: error.status ? 'That request could not be read.' : 'Something went wrong.', status: error.status }, 500));

const activeWork = () => conversions.active + downloads.active + jobs.transcriptions.active;
module.exports = { app, activeWork };
