#!/usr/bin/env node
/**
 * Provisions the yt-dlp binary (self-contained, no Python needed) into backend/bin/,
 * and verifies ffmpeg/ffprobe (installed as npm packages ffmpeg-static / ffprobe-static).
 * No Homebrew / system install. Idempotent; pass --force to re-download yt-dlp.
 *
 * Usage: node scripts/setup-media.mjs [--force]
 */
import { existsSync, mkdirSync, chmodSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const BIN = join(__dirname, '..', 'bin');
const FORCE = process.argv.includes('--force');

// yt-dlp publishes platform binaries on each GitHub release. *_macos is a self-contained
// PyInstaller build (bundles Python) so the host needs no Python of its own.
const ASSET = process.platform === 'darwin'
  ? 'yt-dlp_macos'
  : process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp_linux';
const YTDLP_URL = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ASSET}`;

const log = (...a) => console.log('[setup-media]', ...a);

async function downloadYtdlp() {
  const target = join(BIN, 'yt-dlp');
  if (existsSync(target) && !FORCE) { log('yt-dlp already present — skipping (use --force)'); return target; }
  mkdirSync(BIN, { recursive: true });
  log(`downloading ${ASSET}…`);
  const res = await fetch(YTDLP_URL, { redirect: 'follow' });
  if (!res.ok) throw new Error(`GET ${YTDLP_URL} → ${res.status}`);
  writeFileSync(target, Buffer.from(await res.arrayBuffer()));
  chmodSync(target, 0o755);
  return target;
}

function version(bin, args) {
  if (!bin || !existsSync(bin)) return null;
  const r = spawnSync(bin, args, { encoding: 'utf8' });
  return (r.stdout || r.stderr || '').split('\n')[0].trim();
}

async function main() {
  const ytdlp = await downloadYtdlp();
  const ffmpeg = require('ffmpeg-static');

  const yv = version(ytdlp, ['--version']);
  const fv = version(ffmpeg, ['-version']);
  log('yt-dlp :', yv || `MISSING (${ytdlp})`);
  log('ffmpeg :', fv || `MISSING (${ffmpeg})`);
  if (!yv || !fv) { console.error('[setup-media] A binary is missing. Re-run `npm install`.'); process.exit(1); }
  log('OK — media tools ready.');
}

main().catch((e) => {
  console.error('[setup-media] FAILED:', e.message);
  console.error('Fix: ensure network access, or drop a yt-dlp binary at backend/bin/yt-dlp manually.');
  process.exit(1);
});
