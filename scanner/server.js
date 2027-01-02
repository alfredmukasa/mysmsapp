/** Starts ClamAV, keeps its signatures fresh, and serves app.js. */
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createApp } from './app.js';

const { INTERNAL_TOKEN = '', PORT = '8080', HOST = '0.0.0.0', MAX_FILE_BYTES = '0', CLAMD_SOCKET = '/work/clamd.sock', WORK_DIR = '/work/in', CLAMD_CONF = '/app/clamd.conf', FRESHCLAM_CONF = '/app/freshclam.conf' } = process.env;
const FRESH_MS = 3 * 60 * 60_000;
const log = (event, fields = {}) => console.log(JSON.stringify({ event, ...fields }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** With CLAMD_CONF empty, a ClamAV that is running already is used (on a developer's machine). */
const own = Boolean(CLAMD_CONF);
let clamd = null;
const update = () => new Promise((resolve) => {
  const p = spawn('freshclam', [`--config-file=${FRESHCLAM_CONF}`, '--stdout'], { stdio: ['ignore', 'pipe', 'inherit'] });
  p.stdout.resume();
  p.on('error', () => resolve(1));
  p.on('close', (code) => { log('signatures.updated', { code }); resolve(code); });
});
function start() {
  clamd = spawn('clamd', [`--config-file=${CLAMD_CONF}`], { stdio: ['ignore', 'inherit', 'inherit'] });
  clamd.on('error', () => log('clamd.missing'));
  clamd.on('close', async (code) => { log('clamd.stopped', { code }); await wait(3000); start(); });
}

mkdirSync(WORK_DIR, { recursive: true });
// A check that hangs is ended by ending ClamAV, which then starts afresh. The file itself was not released.
createApp({ token: INTERNAL_TOKEN, socket: CLAMD_SOCKET, dir: WORK_DIR, maxBytes: Number(MAX_FILE_BYTES), onStuck: () => clamd?.kill('SIGKILL') })
  .listen(Number(PORT), HOST, () => log('scanner.listening'));
if (own) {
  // Without signatures ClamAV does not start, /readyz stays at 503 and nothing is checked or shared.
  for (let pause = 5000; await update() > 1; pause = Math.min(pause * 2, 60_000)) await wait(pause);
  start();
  setInterval(update, FRESH_MS);
}
