try {
  require('dotenv').config();
} catch (error) {
  /* dotenv is optional; env vars can also be set directly */
}

const express = require('express');
const cors = require('cors');
const media = require('./media');
const app = express();

// --- SMS (Twilio) ---
// Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER to backend/.env
// (copy backend/.env.example). The client is created lazily so the server still
// runs when Twilio is not installed or not configured.
let twilioClient = null;
let twilioResolved = false;
const getTwilioClient = () => {
  if (twilioResolved) return twilioClient;
  twilioResolved = true;
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const token = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !token) return (twilioClient = null);
  try {
    const twilio = require('twilio');
    twilioClient = twilio(sid, token);
  } catch (error) {
    console.error('Twilio SDK not installed. Run "npm install" in backend/.', error.message);
    twilioClient = null;
  }
  return twilioClient;
};

// When the frontend is served same-origin (Cloudflare Worker proxies /api/* to
// this container) CORS is moot. For direct/cross-origin access in dev or other
// hosts, allow localhost plus any origins in ALLOWED_ORIGIN (comma-separated).
const allowedOrigins = ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:5000', 'http://localhost:3000'];
if (process.env.ALLOWED_ORIGIN) allowedOrigins.push(...process.env.ALLOWED_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean));
app.use(cors({
  origin: allowedOrigins,
  methods: ['GET', 'POST'],
  credentials: true
}));
app.use(express.json());

app.post('/api/send-sms', async (req, res) => {
  const { to, body } = req.body || {};
  if (!to || !body) {
    return res.status(400).json({ ok: false, message: 'A phone number (to) and message (body) are required.' });
  }

  const from = process.env.TWILIO_FROM_NUMBER;
  const client = getTwilioClient();
  if (!client || !from) {
    return res.status(501).json({
      ok: false,
      configured: false,
      message:
        'SMS sending is not configured. Add TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER to backend/.env.',
    });
  }

  try {
    const message = await client.messages.create({ to, from, body });
    res.json({ ok: true, sid: message.sid, status: message.status });
  } catch (error) {
    console.error('send-sms error:', error.message);
    res.status(502).json({ ok: false, message: error.message || 'Failed to send SMS.' });
  }
});

// Inbound SMS webhook — set this public URL as the Messaging webhook in the
// Twilio console once the backend is deployed. Twilio posts form-encoded data.
app.post('/api/sms/incoming', express.urlencoded({ extended: false }), (req, res) => {
  const { From, Body } = req.body || {};
  console.log('Inbound SMS from %s: %s', From, Body);
  res.type('text/xml').send('<Response></Response>');
});


// --- File conversion to JPG/PNG/WebP (Office, RAW, PSD, HEIC, TIFF ...) ---
// Uses tools installed on the server: LibreOffice (`soffice`) for Office files,
// ImageMagick (`magick`) or macOS `sips` for images. Missing tools return a clear 501.
const multer = require('multer');
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const run = promisify(execFile);
const upload = multer({ dest: os.tmpdir(), limits: { fileSize: 100 * 1024 * 1024 } });

/* ---- Video tool: info / stream / download / transcribe (yt-dlp + offline Whisper) ---- */
// Capped at 100 MB: when deployed behind a Cloudflare Worker the request body
// passes through the Worker, whose limit is 100 MB. The client caps uploads too.
const MAX_UPLOAD = Number(process.env.MAX_UPLOAD_MB || 100) * 1024 * 1024;
const mediaUpload = multer({ dest: os.tmpdir(), limits: { fileSize: MAX_UPLOAD } });

const guardBins = (res) => {
  if (media.binsReady()) return true;
  res.status(503).json({ message: media.missingBinsMessage() });
  return false;
};

app.post('/api/media/info', async (req, res) => {
  if (!guardBins(res)) return;
  const { url } = req.body || {};
  if (!url || !/^https?:\/\//i.test(url)) return res.status(400).json({ message: 'Paste a valid video link.' });
  try {
    res.json(await media.probe(url.trim()));
  } catch (e) {
    res.status(400).json({ message: e.message || 'Could not read that link.' });
  }
});

app.get('/api/media/stream', (req, res) => {
  if (!guardBins(res)) return;
  const url = String(req.query.url || '');
  const q = String(req.query.q || 'best');
  if (!/^https?:\/\//i.test(url)) return res.status(400).end('bad url');
  media.streamFormat(url, q, res);
});

app.post('/api/media/download', async (req, res) => {
  if (!guardBins(res)) return;
  const { url, quality, title } = req.body || {};
  if (!url || !/^https?:\/\//i.test(url)) return res.status(400).json({ message: 'Paste a valid video link.' });
  let job;
  try {
    job = await media.downloadToTemp(url.trim(), quality || 'best');
  } catch (e) {
    return res.status(400).json({ message: e.message || 'Download failed.' });
  }
  const safe = String(title || 'video').replace(/[^\w\s.-]/g, '').trim().slice(0, 80) || 'video';
  res.download(job.file, `${safe}.${job.ext}`, () => media.rmrf(job.dir));
});

// SSE transcription — accepts { url } (JSON) or a multipart "file" upload.
app.post('/api/media/transcribe', mediaUpload.single('file'), async (req, res) => {
  if (!media.binsReady()) return res.status(503).json({ message: media.missingBinsMessage() });
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  if (res.flushHeaders) res.flushHeaders();

  let aborted = false;
  req.on('close', () => { aborted = true; }); // client navigated away — stop the work
  const shouldAbort = () => aborted;

  let lastModelPct = -1;
  const send = (event, data) => { if (!aborted) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const onProgress = (p) => {
    if (p.phase === 'model') { // throttle noisy model-download progress
      if (p.pct === lastModelPct) return;
      lastModelPct = p.pct;
    }
    send('progress', p);
  };

  const uploaded = req.file ? req.file.path : null;
  try {
    let result;
    if (uploaded) {
      result = await media.transcribeFromFile(uploaded, onProgress, shouldAbort);
    } else {
      const url = (req.body && req.body.url) || '';
      if (!/^https?:\/\//i.test(url)) throw new Error('Paste a valid video link or drop a file.');
      result = await media.transcribeFromUrl(url.trim(), onProgress, shouldAbort);
    }
    send('done', result);
  } catch (e) {
    if (e && e.message === 'aborted') { /* client left; nothing to send */ }
    else send('failed', { message: (e && e.message) || 'Transcription failed.' });
  } finally {
    if (uploaded) fs.rm(uploaded, { force: true }, () => {});
    if (!aborted) res.end();
  }
});

const has = async (bin) => {
  try { await run('which', [bin]); return true; } catch { return false; }
};

// ImageMagick 7 ships `magick`; ImageMagick 6 (Debian/Ubuntu) ships `convert`.
// Use whichever exists so the converter works on Linux and macOS alike.
let imBinCache;
const imageMagickBin = async () => {
  if (imBinCache !== undefined) return imBinCache;
  if (await has('magick')) imBinCache = 'magick';
  else if (await has('convert')) imBinCache = 'convert';
  else imBinCache = null;
  return imBinCache;
};
const OFFICE = new Set(['doc','docx','docm','dot','dotx','odt','rtf','txt','md','csv','xls','xlsx','xlsm','ods','ppt','pptx','pptm','pps','ppsx','odp','key','pages','numbers','pub','wpd','html','htm','xps']);
const FORMATS = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', pdf: 'pdf' };

const toImage = async (input, ext, format, quality, width, workDir) => {
  const out = path.join(workDir, `out.${format === 'jpeg' ? 'jpg' : format}`);
  const im = await imageMagickBin();
  if (im) {
    const args = [`${input}[0]`, '-background', 'white', '-alpha', 'remove', '-alpha', 'off'];
    if (width) args.push('-resize', `${width}x`);
    args.push('-quality', String(quality), out);
    await run(im, args);
    return out;
  }
  if (process.platform === 'darwin' && await has('sips')) {
    if (format === 'webp') throw Object.assign(new Error('WebP output needs ImageMagick (brew install imagemagick).'), { status: 501 });
    const args = ['-s', 'format', format, '-s', 'formatOptions', String(quality)];
    if (width) args.push('--resampleWidth', String(width));
    args.push(input, '--out', out);
    await run('sips', args);
    return out;
  }
  throw Object.assign(new Error('No image converter found. Install ImageMagick (brew install imagemagick).'), { status: 501 });
};

app.get('/api/convert/capabilities', async (req, res) => {
  res.json({
    office: await has('soffice'),
    imagemagick: !!(await imageMagickBin()),
    sips: process.platform === 'darwin' && await has('sips'),
  });
});

app.post('/api/convert-to-image', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'No file uploaded.' });
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'conv-'));
  try {
    const ext = path.extname(req.file.originalname).slice(1).toLowerCase();
    const format = FORMATS[(req.body.format || 'jpg').toLowerCase()];
    if (!format) return res.status(400).json({ message: 'Format must be jpg, png, webp or pdf.' });
    const quality = Math.min(100, Math.max(10, Number(req.body.quality) || 85));
    const width = Number(req.body.width) || 0;
    // Give the upload its real extension so the converters recognise it.
    let input = path.join(workDir, `in.${ext || 'bin'}`);
    fs.renameSync(req.file.path, input);

    if (OFFICE.has(ext)) {
      if (!(await has('soffice'))) {
        return res.status(501).json({ message: 'Office conversion needs LibreOffice on the server (brew install --cask libreoffice).' });
      }
      await run('soffice', ['--headless', '--convert-to', 'pdf', '--outdir', workDir, input], { timeout: 120000 });
      input = path.join(workDir, 'in.pdf');
      if (format === 'pdf') {
        return res.download(input, path.basename(req.file.originalname, path.extname(req.file.originalname)) + '.pdf',
          () => fs.rmSync(workDir, { recursive: true, force: true }));
      }
    } else if (format === 'pdf') {
      return res.status(400).json({ message: 'PDF output is only available for Office documents.' });
    }
    const result = await toImage(input, ext, format, quality, width, workDir);
    const name = path.basename(req.file.originalname, path.extname(req.file.originalname)) + path.extname(result);
    res.download(result, name, () => fs.rmSync(workDir, { recursive: true, force: true }));
  } catch (error) {
    fs.rmSync(workDir, { recursive: true, force: true });
    console.error('convert error:', error.message);
    res.status(error.status || 500).json({ message: error.status ? error.message : 'Conversion failed for this file.' });
  }
});

// Default 5050 — on macOS port 5000 is used by AirPlay Receiver (ControlCenter).
const PORT = process.env.PORT || 5050;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

// Clean up any abandoned media temp files periodically.
media.sweepTemp();
setInterval(media.sweepTemp, 5 * 60 * 1000);