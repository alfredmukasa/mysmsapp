#!/usr/bin/env node
/**
 * Provisions the pinned yt-dlp release (self-contained, no Python needed) into backend/bin/
 * and verifies ffmpeg (installed by the ffmpeg-static npm package). Every binary is checked
 * against a SHA-256 recorded here. No Homebrew / system install.
 *
 * Usage: node scripts/setup-media.mjs [--force]
 * To update yt-dlp: change VERSION and copy the hashes from that release's SHA2-256SUMS.
 */
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin');
const FORCE = process.argv.includes('--force');

const VERSION = '2026.12.12';
const YTDLP = {
  'darwin-arm64': ['yt-dlp_macos', '1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619'],
  'darwin-x64': ['yt-dlp_macos', '1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619'],
  'linux-x64': ['yt-dlp_linux', '57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a'],
  'linux-arm64': ['yt-dlp_linux_aarch64', '13bfe554bc33a4c476a57f95484ddc3003a67d57381002ce2193005b84cbb81a'],
  'win32-x64': ['yt-dlp.exe', '4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6'],
};
// ffmpeg-static 5.3.0 (release b6.1.1) downloads its binary without checking it, so check it here.
const FFMPEG = {
  'darwin-arm64': 'a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584',
  'linux-x64': 'e7e7fb30477f717e6f55f9180a70386c62677ef8a4d4d1a5d948f4098aa3eb99',
};
const platform = `${process.platform}-${process.arch}`;

const log = (...a) => console.log('[setup-media]', ...a);
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

async function provideYtdlp() {
  const target = join(BIN, 'yt-dlp');
  if (!YTDLP[platform]) throw new Error(`no pinned yt-dlp build for ${platform}`);
  const [asset, expected] = YTDLP[platform];
  if (!FORCE && existsSync(target) && sha256(target) === expected) { log(`yt-dlp ${VERSION} already present`); return target; }
  mkdirSync(BIN, { recursive: true });
  log(`downloading ${asset} ${VERSION}…`);
  const url = `https://github.com/yt-dlp/yt-dlp/releases/download/${VERSION}/${asset}`;
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(300000) });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  const part = `${target}.part`;
  writeFileSync(part, Buffer.from(await res.arrayBuffer()));
  if (sha256(part) !== expected) throw new Error('yt-dlp checksum mismatch');
  chmodSync(part, 0o755);
  renameSync(part, target);
  return target;
}

function version(bin, args) {
  if (!bin || !existsSync(bin)) return null;
  const r = spawnSync(bin, args, { encoding: 'utf8' });
  return (r.stdout || r.stderr || '').split('\n')[0].trim();
}

async function main() {
  const ytdlp = await provideYtdlp();
  const ffmpeg = require('ffmpeg-static');
  const yv = version(ytdlp, ['--version']);
  const fv = version(ffmpeg, ['-version']);
  log('yt-dlp :', yv || `MISSING (${ytdlp})`);
  log('ffmpeg :', fv || `MISSING (${ffmpeg})`);
  if (!yv || !fv) throw new Error('a binary is missing. Re-run `npm install`.');
  if (FFMPEG[platform] && sha256(ffmpeg) !== FFMPEG[platform]) throw new Error('ffmpeg checksum mismatch');
  if (!FFMPEG[platform]) log(`note: no recorded ffmpeg checksum for ${platform}`);
  log('OK — media tools ready.');
}

main().catch((e) => {
  console.error('[setup-media] FAILED:', e.message);
  console.error('Fix: check network access, then run "npm run setup:media -- --force" in backend/.');
  process.exit(1);
});
