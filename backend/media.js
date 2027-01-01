/**
 * Media helpers for the Video tool: probe / download / stream via yt-dlp,
 * audio extraction via ffmpeg, and offline transcription via Transformers.js (Whisper).
 *
 * Binaries (no Homebrew / system install): yt-dlp is a pinned, checksum-verified release
 * fetched by scripts/setup-media.mjs; ffmpeg comes from the ffmpeg-static npm package.
 *
 * Remote traffic goes through lib/egress.js, which keeps private networks out of reach.
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const egress = require('./lib/egress');
const { run, start, killTree, cleanErr } = require('./lib/proc');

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

const TMP_ROOT = process.env.MEDIA_TMP_DIR || path.join(__dirname, 'tmp');
fs.mkdirSync(TMP_ROOT, { recursive: true });

function newTempDir() {
  const dir = path.join(TMP_ROOT, crypto.randomUUID());
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function rmrf(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }

/** Delete temp dirs abandoned by a crash (each request also cleans its own). */
function sweepTemp() {
  const cutoff = Date.now() - 6 * 60 * 60 * 1000; // longer than any permitted job
  let entries = [];
  try { entries = fs.readdirSync(TMP_ROOT); } catch { return; }
  for (const name of entries) {
    const dir = path.join(TMP_ROOT, name);
    try {
      if (fs.statSync(dir).mtimeMs < cutoff) rmrf(dir);
    } catch { /* ignore */ }
  }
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

const MAX_DOWNLOAD = `${Number(process.env.MAX_DOWNLOAD_MB) || 1024}M`;
const MAX_SECONDS = Number(process.env.MAX_MEDIA_SECONDS) || 4 * 60 * 60;

const DEMUXERS = 'mov,matroska,webm,avi,mp3,wav,flac,ogg,aac,asf,flv,mpeg,mpegts,mpegvideo,m4v,amr,aiff,caf,3gp,mp4,w64,ac3,eac3,opus,ape,wv';
/* What ffmpeg and ffprobe may open: sound and video only. Without this a list of other files, sent under the name of
   a video, would make them open those files. */
const ONLY_MEDIA = `-protocol_whitelist file,pipe -format_whitelist ${DEMUXERS}`;
// yt-dlp wants it said for each of its steps: a setting for ffmpeg's input in general is quietly ignored.
const STEPS = ['VideoRemuxer', 'VideoConvertor', 'ExtractAudio', 'Merger', 'FixupM3u8', 'FixupM4a', 'FixupStretched', 'FixupTimestamp', 'FixupDuration', 'FixupDuplicateMoov'];
const ONLY_MEDIA_ARGS = STEPS.flatMap((step) => [`${step}+ffmpeg_i`, `${step}+ffprobe`]).flatMap((tool) => ['--postprocessor-args', `${tool}:${ONLY_MEDIA}`]);

/** Every yt-dlp call: ignore local config, no plugins, bounded network, guarded egress. */
async function ytdlp(args, url, options = {}) {
  const link = egress.parsePublicUrl(url).href;
  const net = await egress.ytdlpNetwork();
  return [
    ytdlpPath,
    ['--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--no-playlist', '--no-warnings', '--no-progress',
      '--socket-timeout', '20', '--retries', '2', '--hls-prefer-native', '--ffmpeg-location', ffmpegDir,
      ...ONLY_MEDIA_ARGS, ...net.args, ...args, '--', link],
    { ...options, env: net.env },
  ];
}

/* The site, or the way to it, was slow or dropped the line: worth one more try. */
const HICCUP = /timed out|connection (reset|refused|aborted|broken)|remote end closed|incomplete ?read|HTTP Error 50[234]/i;
/* Why a site said no, in words for people. What it really said is only useful to whoever runs the tool. */
const REFUSALS = [
  [/not a bot|anti-bot|captcha|impersonat|HTTP Error 4(03|29)/i, 'That site does not let us open its videos.'],
  [/logged.?in|log ?in\b|sign in|cookies|credentials|private video|members.only|confirm your age|HTTP Error 401/i, 'That video can only be opened by people who sign in on its own site.'],
  [/unsupported url|no video|not available|unavailable|been removed|does not exist|HTTP Error 4(04|10)/i, 'There is no video we can open at that link.'],
];
const refusal = (said) => (REFUSALS.find(([says]) => says.test(said)) || [0, 'That video could not be opened.'])[1];
async function runYtdlp(args, url, options) {
  for (let first = true; ; first = false) {
    try { return await run(...(await ytdlp(args, url, options))); } catch (e) {
      if (e.aborted || e.timedOut || !e.stderr) throw e;
      if (!HICCUP.test(e.stderr)) throw Object.assign(new Error(refusal(e.stderr)), { stderr: e.stderr });
      if (!first) throw Object.assign(new Error('The video site did not answer. Try again in a moment.'), { status: 502 });
    }
  }
}

/* ---- public API ---- */

/** Read video metadata and a short list of available quality options. */
async function probe(url, { signal } = {}) {
  const json = await runYtdlp(['-J'], url, { signal, timeoutMs: 60000 });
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
    thumbnail: /^https?:\/\//i.test(thumb || '') ? thumb : '',
    source: info.extractor_key || info.extractor || 'web',
    qualities,
  };
}

/** Download to a temp dir and return { dir, file }. Caller streams the file then deletes dir. */
async function downloadToTemp(url, qualityId, { signal } = {}) {
  const dir = newTempDir();
  const audioOnly = qualityId === 'audio';
  const args = [
    '-f', SELECTORS[qualityId] || SELECTORS.best,
    '-o', path.join(dir, 'media.%(ext)s'),
    '--restrict-filenames', '--max-filesize', MAX_DOWNLOAD,
  ];
  if (audioOnly) args.push('-x', '--audio-format', 'mp3');
  else args.push('--merge-output-format', 'mp4', '--remux-video', 'mp4');

  try {
    await runYtdlp(args, url, { signal, timeoutMs: 15 * 60 * 1000 });
    const want = audioOnly ? 'media.mp3' : 'media.mp4';
    const files = fs.readdirSync(dir).filter((f) => /^media\.[a-z0-9]+$/i.test(f));
    const name = files.includes(want) ? want : files[0];
    if (!name) throw new Error('Nothing was downloaded. The file may be over the size limit.');
    return { dir, file: path.join(dir, name), ext: path.extname(name).slice(1).toLowerCase() };
  } catch (e) {
    rmrf(dir);
    throw e;
  }
}

/* ---- in-app playback ----
   The player asks for byte ranges (Safari refuses to play without them), so resolve the
   direct media address once and relay range requests to it. Sources that only offer a
   segmented stream fall back to piping yt-dlp, which cannot seek. */
const resolved = new Map();
const RESOLVE_TTL = 5 * 60 * 1000;

/** Players ask for several ranges at once: they all share one lookup. */
function resolveDirect(url, qualityId) {
  const key = `${qualityId}\n${url}`;
  const hit = resolved.get(key);
  if (hit && hit.at > Date.now() - RESOLVE_TTL) return hit.value;
  if (resolved.size > 200) resolved.clear();
  const entry = { at: Date.now(), value: findDirect(url, qualityId) };
  resolved.set(key, entry);
  entry.value.catch(() => { if (resolved.get(key) === entry) resolved.delete(key); });
  return entry.value;
}

async function findDirect(url, qualityId) {
  const selector = qualityId === 'audio' ? 'bestaudio[ext=m4a]/bestaudio/best' : 'best[ext=mp4][protocol^=http]/best[ext=mp4]/best';
  const info = JSON.parse(await runYtdlp(['-J', '-f', selector], url, { timeoutMs: 60000 }));
  const picked = info.url ? info : (info.requested_downloads || [])[0] || {};
  return {
    selector,
    direct: /^https?$/.test(picked.protocol || '') ? picked.url : null,
    headers: picked.http_headers || info.http_headers || {},
    ext: picked.ext || info.ext || '',
  };
}

const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', m4a: 'audio/mp4', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' };

/** Relay a single-file stream to `res` for in-app playback. Nothing is persisted. */
async function streamFormat(url, qualityId, req, res) {
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  const target = await resolveDirect(url, qualityId);
  const type = MIME[target.ext] || (qualityId === 'audio' ? 'audio/mp4' : 'video/mp4');
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', 'private, no-store');

  if (target.direct) {
    const headers = { ...target.headers, 'accept-encoding': 'identity' };
    const range = /^bytes=\d*-\d*$/.test(req.headers.range || '') ? req.headers.range : '';
    if (range) headers.range = range;
    const up = await egress.guardedGet(target.direct, headers, { signal: abort.signal });
    if (![200, 206, 416].includes(up.statusCode)) { up.resume(); throw new Error('The video source refused playback.'); }
    res.status(up.statusCode);
    for (const h of ['content-length', 'content-range', 'last-modified', 'etag']) if (up.headers[h]) res.setHeader(h, up.headers[h]);
    if (up.statusCode === 206 || up.headers['accept-ranges'] === 'bytes') res.setHeader('Accept-Ranges', 'bytes');
    up.on('error', () => { if (res.headersSent) return res.destroy(); res.removeHeader('Content-Length'); return res.status(502).json({ message: 'The video source stopped responding.' }); });
    up.pipe(res);
    return;
  }

  const [bin, args, options] = await ytdlp(['-f', target.selector, '-o', '-'], url);
  if (abort.signal.aborted) return;
  const p = start(bin, args, options);
  let err = '';
  res.setHeader('Accept-Ranges', 'none');
  p.stderr.on('data', (d) => { err = (err + d.toString()).slice(-8192); });
  p.stdout.pipe(res, { end: false });
  p.on('error', () => { if (!res.headersSent) res.status(500).end(); else res.destroy(); });
  p.on('close', (code) => {
    if (code === 0) return res.end();
    if (!res.headersSent) return res.status(400).json({ message: cleanErr(err) || 'stream failed' });
    return res.destroy(); // truncated: never let it look complete
  });
  abort.signal.addEventListener('abort', () => killTree(p), { once: true });
}

/* Containers that hold media. Playlist formats are left out on purpose: they can point
   ffmpeg at other files or addresses. */

/** ffmpeg → 16 kHz mono PCM on disk, so long files do not have to fit in memory. */
async function extractPcm(input, output, signal, maxSeconds = MAX_SECONDS) {
  try {
    await run(ffmpegPath, [
      '-nostdin', '-hide_banner', '-loglevel', 'error',
      '-protocol_whitelist', 'file,pipe', '-format_whitelist', DEMUXERS,
      '-i', input, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', '16000', '-t', String(maxSeconds + 1),
      '-f', 's16le', '-y', output,
    ], { signal, timeoutMs: 20 * 60 * 1000 });
  } catch (e) {
    if (e.aborted || e.timedOut) throw e;
    if (/matches no streams/i.test(e.stderr || '')) throw new Error('This file has no audio track.');
    throw new Error('Could not read audio from this file.');
  }
  const samples = Math.floor(fs.statSync(output).size / 2);
  if (samples / SR > maxSeconds) {
    throw new Error(maxSeconds < MAX_SECONDS
      ? `The free try is for recordings up to ${Math.round(maxSeconds / 60)} minute${maxSeconds >= 90 ? 's' : ''}. Longer ones need the monthly plan.`
      : `Recordings can be up to ${Math.round(MAX_SECONDS / 3600)} hours long.`);
  }
  return samples;
}

/* ---- transcription (Transformers.js Whisper) ---- */

const MODEL_DIR = path.join(__dirname, '.cache', 'transformers');
const MODEL = require('./model.json');
const modelInstalled = () => MODEL.files.every((f) => fs.existsSync(path.join(MODEL_DIR, MODEL.id, f.path)));

/** CPUs this process may really use. A container's quota does not show up in the core count,
    and extra inference threads only fight over it (measured: 57 s instead of 23 s). */
function cpuCount() {
  const cores = os.availableParallelism();
  try {
    const [quota, period] = fs.readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(' ').map(Number);
    if (quota > 0 && period > 0) return Math.max(1, Math.min(cores, Math.ceil(quota / period)));
  } catch { /* not in a container */ }
  return cores;
}

let asrPromise = null;
function getAsr(onProgress) {
  if (!asrPromise) {
    asrPromise = (async () => {
      const tf = await import('@huggingface/transformers');
      const local = modelInstalled();
      tf.env.cacheDir = MODEL_DIR;
      tf.env.localModelPath = MODEL_DIR;
      tf.env.allowLocalModels = local;
      tf.env.allowRemoteModels = !local; // the image ships the pinned model and never downloads
      return tf.pipeline('automatic-speech-recognition', MODEL.id, {
        dtype: 'q8',
        session_options: { intraOpNumThreads: cpuCount(), interOpNumThreads: 1 },
        progress_callback: (p) => {
          if (onProgress && p.status === 'progress' && p.file && /\.onnx$/.test(p.file)) {
            onProgress({ phase: 'model', pct: Math.round(p.progress || 0) });
          }
        },
      });
    })();
    asrPromise.catch(() => { asrPromise = null; }); // allow a retry after a failed load
  }
  return asrPromise;
}

const SR = 16000;
const WINDOW = 30 * SR; // the most the model hears at once, and so the longest part
const LOOK = 10 * SR; // how far back from there to look for a pause
const FRAME = SR / 50; // 20 ms
const PAUSE = 15; // frames: a breath of 0.3 s

/** Where each part starts and ends. Cuts fall in the quietest moment of the last ten seconds
    of a window, so a word is not split between two parts. */
async function planParts(fd, samples) {
  const cuts = [0];
  const raw = Buffer.alloc(LOOK * 2);
  for (let start = 0; samples - start > WINDOW;) {
    const from = start + WINDOW - LOOK;
    await fd.read(raw, 0, raw.length, from * 2);
    const loudness = [];
    for (let i = 0; i < LOOK; i += FRAME) {
      let sum = 0;
      for (let n = i; n < i + FRAME; n++) sum += Math.abs(raw.readInt16LE(n * 2));
      loudness.push(sum);
    }
    let around = 0;
    let best = Infinity;
    let end = loudness.length;
    loudness.forEach((v, f) => {
      around += v - (f >= PAUSE ? loudness[f - PAUSE] : 0);
      if (f >= PAUSE - 1 && around <= best) { best = around; end = f + 1; }
    });
    start = from + Math.round((end - PAUSE / 2) * FRAME); // the middle of that pause
    cuts.push(start);
  }
  return [...cuts, samples];
}

/** `onPart(n, segments)` hands over each piece, up to 30 seconds long, as soon as it is ready. */
async function transcribePcm(file, samples, onProgress, signal, onPart) {
  const asr = await getAsr(onProgress);
  const segments = [];
  let full = '';
  const fd = await fs.promises.open(file, 'r');
  try {
    const cuts = await planParts(fd, samples);
    const total = cuts.length - 1;
    if (onProgress) onProgress({ phase: 'transcribe', done: 0, total, pct: 0 });
    for (let i = 0; i < total; i++) {
      if (signal && signal.aborted) throw new Error('aborted');
      const count = cuts[i + 1] - cuts[i];
      if (count < SR * 0.1) break; // nothing to hear
      const raw = Buffer.alloc(count * 2);
      await fd.read(raw, 0, raw.length, cuts[i] * 2);
      const slice = new Float32Array(count);
      for (let n = 0; n < count; n++) slice[n] = raw.readInt16LE(n * 2) / 32768;
      const out = await asr(slice, { return_timestamps: true, chunk_length_s: 30, stride_length_s: 5 });
      const base = cuts[i] / SR;
      const part = [];
      for (const c of out.chunks || []) {
        const text = (c.text || '').trim();
        if (!text) continue;
        const from = c.timestamp && c.timestamp[0] != null ? c.timestamp[0] : 0;
        const to = c.timestamp && c.timestamp[1] != null ? c.timestamp[1] : count / SR;
        part.push({ start: from + base, end: to + base, text, part: i });
      }
      segments.push(...part);
      if (onPart) onPart(i, part);
      full += `${out.text || ''} `;
      if (onProgress) onProgress({ phase: 'transcribe', done: i + 1, total, pct: Math.round(((i + 1) / total) * 100) });
    }
  } finally {
    await fd.close();
  }
  return { text: full.trim(), segments };
}

/** Transcribe a remote URL: download audio → PCM → whisper. */
async function transcribeFromUrl(url, onProgress, signal, onPart, maxSeconds) {
  const dir = newTempDir();
  try {
    if (onProgress) onProgress({ phase: 'fetch' });
    await runYtdlp(['-f', 'bestaudio/best', '-o', path.join(dir, 'audio.%(ext)s'), '--max-filesize', MAX_DOWNLOAD], url, { signal, timeoutMs: 15 * 60 * 1000 });
    const name = fs.readdirSync(dir).find((f) => /^audio\.[a-z0-9]+$/i.test(f));
    if (!name) throw new Error('Nothing was downloaded. The file may be over the size limit.');
    if (onProgress) onProgress({ phase: 'extract' });
    const pcm = path.join(dir, 'audio.pcm');
    const samples = await extractPcm(path.join(dir, name), pcm, signal, maxSeconds);
    rmrf(path.join(dir, name));
    return await transcribePcm(pcm, samples, onProgress, signal, onPart);
  } finally {
    rmrf(dir);
  }
}

/** Transcribe an already-saved local file (uploaded). Caller removes the file afterward. */
async function transcribeFromFile(filePath, onProgress, signal, onPart, maxSeconds) {
  const dir = newTempDir();
  try {
    if (onProgress) onProgress({ phase: 'extract' });
    const pcm = path.join(dir, 'audio.pcm');
    const samples = await extractPcm(filePath, pcm, signal, maxSeconds);
    return await transcribePcm(pcm, samples, onProgress, signal, onPart);
  } finally {
    rmrf(dir);
  }
}

module.exports = {
  TMP_ROOT,
  refusal,
  binsReady,
  missingBinsMessage,
  modelInstalled,
  newTempDir,
  sweepTemp,
  rmrf,
  probe,
  downloadToTemp,
  streamFormat,
  transcribeFromUrl,
  transcribeFromFile,
};
