/**
 * Media helpers for the Video tool: probe / download / stream via yt-dlp,
 * audio extraction via ffmpeg, and offline transcription via Transformers.js (Whisper).
 *
 * Binaries are provisioned by npm packages (no Homebrew / system install):
 *   yt-dlp  → youtube-dl-exec,  ffmpeg → ffmpeg-static,  ffprobe → ffprobe-static.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/* ---- binary paths ---- */

const ffmpegPath = safe(() => require('ffmpeg-static'));
const ytdlpPath = resolveYtdlp();
const ffmpegDir = ffmpegPath ? path.dirname(ffmpegPath) : '';

function safe(fn) { try { return fn(); } catch { return null; } }

function resolveYtdlp() {
  const envp = process.env.YTDLP_PATH;
  if (envp && fs.existsSync(envp)) return envp;
  const local = path.join(__dirname, 'bin', 'yt-dlp');
  if (fs.existsSync(local)) return local;
  return null;
}

function binsReady() {
  return [ytdlpPath, ffmpegPath].every((p) => p && fs.existsSync(p));
}

function missingBinsMessage() {
  const miss = [];
  if (!ytdlpPath || !fs.existsSync(ytdlpPath)) miss.push('yt-dlp');
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) miss.push('ffmpeg');
  return `Media tools not installed (${miss.join(', ')}). Run "npm install" then "npm run setup:media" in backend/.`;
}

/* ---- temp storage (saved briefly, then deleted) ---- */

const TMP_ROOT = path.join(__dirname, 'tmp');
fs.mkdirSync(TMP_ROOT, { recursive: true });

function newTempDir() {
  const dir = path.join(TMP_ROOT, crypto.randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function rmrf(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }

/** Delete abandoned temp dirs older than ~30 min (each request also cleans its own). */
function sweepTemp() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  let entries = [];
  try { entries = fs.readdirSync(TMP_ROOT); } catch { return; }
  for (const name of entries) {
    const dir = path.join(TMP_ROOT, name);
    try {
      if (fs.statSync(dir).mtimeMs < cutoff) rmrf(dir);
    } catch { /* ignore */ }
  }
}

/* ---- process helpers ---- */

function run(bin, args, { onStderr } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { const s = d.toString(); err += s; onStderr && onStderr(s); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(cleanErr(err) || `exited ${code}`))));
  });
}

function cleanErr(err) {
  const line = (err || '').split('\n').reverse().find((l) => /error/i.test(l));
  if (!line) return '';
  return line.replace(/^ERROR:\s*/i, '').replace(/^\[[^\]]+\]\s*/, '').trim();
}

/* ---- quality selectors ---- */

const SELECTORS = {
  best: 'bestvideo*+bestaudio/best',
  '1080': 'bestvideo[height<=1080]+bestaudio/best[height<=1080]/best[height<=1080]',
  '720': 'bestvideo[height<=720]+bestaudio/best[height<=720]/best[height<=720]',
  '480': 'bestvideo[height<=480]+bestaudio/best[height<=480]/best[height<=480]',
  audio: 'bestaudio/best',
};

const TIERS = [
  { id: '1080', label: '1080p', h: 1080 },
  { id: '720', label: '720p', h: 720 },
  { id: '480', label: '480p', h: 480 },
];

/* ---- public API ---- */

/** Read video metadata and a short list of available quality options. */
async function probe(url) {
  const json = await run(ytdlpPath, ['-J', '--no-warnings', '--no-playlist', url]);
  let info;
  try { info = JSON.parse(json); } catch { throw new Error('Could not read that link.'); }

  const formats = Array.isArray(info.formats) ? info.formats : [];
  const heights = formats.map((f) => f.height).filter((h) => typeof h === 'number');
  const maxH = heights.length ? Math.max(...heights) : 0;

  const qualities = [{ id: 'best', label: 'Best available' }];
  for (const t of TIERS) if (!maxH || t.h <= maxH) qualities.push({ id: t.id, label: t.label });
  qualities.push({ id: 'audio', label: 'Audio only (mp3)' });

  const thumb = info.thumbnail
    || (Array.isArray(info.thumbnails) && info.thumbnails.length ? info.thumbnails[info.thumbnails.length - 1].url : '');

  return {
    title: info.title || info.id || 'Video',
    uploader: info.uploader || info.channel || info.extractor_key || '',
    durationSec: Number(info.duration) || 0,
    thumbnail: thumb || '',
    source: info.extractor_key || info.extractor || 'web',
    qualities,
  };
}

/** Download to a temp dir and return { dir, file }. Caller streams the file then deletes dir. */
async function downloadToTemp(url, qualityId) {
  const dir = newTempDir();
  const audioOnly = qualityId === 'audio';
  const args = [
    url,
    '-f', SELECTORS[qualityId] || SELECTORS.best,
    '-o', path.join(dir, 'media.%(ext)s'),
    '--no-playlist', '--no-warnings', '--restrict-filenames',
    '--ffmpeg-location', ffmpegDir,
  ];
  if (audioOnly) args.push('-x', '--audio-format', 'mp3');
  else args.push('--merge-output-format', 'mp4');

  try {
    await run(ytdlpPath, args);
  } catch (e) {
    rmrf(dir);
    throw e;
  }
  const files = fs.readdirSync(dir).filter((f) => !f.startsWith('.'));
  if (!files.length) { rmrf(dir); throw new Error('Nothing was downloaded.'); }
  return { dir, file: path.join(dir, files[0]), ext: audioOnly ? 'mp3' : 'mp4' };
}

/** Pipe a progressive (single-file) stream to `res` for in-app playback. Nothing is persisted. */
function streamFormat(url, qualityId, res) {
  const selector = qualityId === 'audio'
    ? 'bestaudio[ext=m4a]/bestaudio/best'
    : 'best[ext=mp4][protocol^=http]/best[ext=mp4]/best';
  res.setHeader('Content-Type', qualityId === 'audio' ? 'audio/mp4' : 'video/mp4');
  const p = spawn(ytdlpPath, [
    url, '-f', selector, '-o', '-', '--no-playlist', '--no-warnings', '--ffmpeg-location', ffmpegDir,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => { err += d.toString(); });
  p.stdout.pipe(res);
  p.on('error', () => { if (!res.headersSent) res.status(500).end(); });
  p.on('close', (code) => { if (code !== 0 && !res.headersSent) res.status(400).end(cleanErr(err) || 'stream failed'); });
  res.on('close', () => { try { p.kill('SIGKILL'); } catch { /* ignore */ } });
}

/** ffmpeg → 16 kHz mono f32le PCM as a Float32Array. */
function extractPcm(input) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, [
      '-i', input, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le',
      '-hide_banner', '-loglevel', 'error', 'pipe:1',
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let err = '';
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(cleanErr(err) || 'audio extraction failed'));
      let buf = Buffer.concat(chunks);
      const usable = buf.length - (buf.length % 4);
      const f32 = new Float32Array(buf.buffer, buf.byteOffset, usable / 4);
      resolve(Float32Array.from(f32)); // copy off the pooled buffer
    });
  });
}

/* ---- transcription (Transformers.js Whisper, offline after first model fetch) ---- */

let asrPromise = null;
function getAsr(onProgress) {
  if (!asrPromise) {
    asrPromise = (async () => {
      const tf = await import('@huggingface/transformers');
      tf.env.cacheDir = path.join(__dirname, '.cache', 'transformers');
      tf.env.allowLocalModels = false;
      return tf.pipeline('automatic-speech-recognition', 'Xenova/whisper-base', {
        dtype: 'q8',
        progress_callback: (p) => {
          if (onProgress && p.status === 'progress' && p.file && /\.onnx$/.test(p.file)) {
            onProgress({ phase: 'model', pct: Math.round(p.progress || 0) });
          }
        },
      });
    })();
  }
  return asrPromise;
}

const SR = 16000;
const WINDOW = 30 * SR; // 30-second windows → true per-window progress

async function transcribePcm(float32, onProgress, shouldAbort) {
  const asr = await getAsr(onProgress);
  const total = Math.max(1, Math.ceil(float32.length / WINDOW));
  const segments = [];
  let full = '';
  for (let i = 0; i < total; i++) {
    if (shouldAbort && shouldAbort()) throw new Error('aborted');
    const slice = float32.subarray(i * WINDOW, Math.min((i + 1) * WINDOW, float32.length));
    if (slice.length < SR * 0.1) break; // skip < 0.1s tail
    const out = await asr(slice, { return_timestamps: true, chunk_length_s: 30, stride_length_s: 5 });
    const base = i * 30;
    for (const c of out.chunks || []) {
      const text = (c.text || '').trim();
      if (!text) continue;
      segments.push({
        start: (c.timestamp && c.timestamp[0] != null ? c.timestamp[0] : 0) + base,
        end: (c.timestamp && c.timestamp[1] != null ? c.timestamp[1] : 0) + base,
        text,
      });
    }
    full += `${out.text || ''} `;
    onProgress && onProgress({ phase: 'transcribe', done: i + 1, total, pct: Math.round(((i + 1) / total) * 100) });
  }
  return { text: full.trim(), segments };
}

/** Transcribe a remote URL: download audio → PCM → whisper. */
async function transcribeFromUrl(url, onProgress, shouldAbort) {
  const dir = newTempDir();
  const audio = path.join(dir, 'audio.m4a');
  try {
    onProgress && onProgress({ phase: 'fetch' });
    await run(ytdlpPath, [
      url, '-f', 'bestaudio/best', '-o', audio, '--no-playlist', '--no-warnings', '--ffmpeg-location', ffmpegDir,
    ]);
    if (shouldAbort && shouldAbort()) throw new Error('aborted');
    onProgress && onProgress({ phase: 'extract' });
    const pcm = await extractPcm(audio);
    return await transcribePcm(pcm, onProgress, shouldAbort);
  } finally {
    rmrf(dir);
  }
}

/** Transcribe an already-saved local file (uploaded). Caller removes the file afterward. */
async function transcribeFromFile(filePath, onProgress, shouldAbort) {
  onProgress && onProgress({ phase: 'extract' });
  const pcm = await extractPcm(filePath);
  return transcribePcm(pcm, onProgress, shouldAbort);
}

module.exports = {
  binsReady,
  missingBinsMessage,
  sweepTemp,
  rmrf,
  probe,
  downloadToTemp,
  streamFormat,
  transcribeFromUrl,
  transcribeFromFile,
};
