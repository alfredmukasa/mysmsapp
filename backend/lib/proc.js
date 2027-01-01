/** Subprocess helpers: argument arrays only, no shell, bounded time and output, whole-group kill. */
const { spawn } = require('child_process');
const fs = require('fs');

const PAGE = 4096;
/** Resident memory (MiB) of a whole process group on Linux; -1 where /proc is absent (e.g. macOS). */
function groupRssMb(pgid) {
  let pids;
  try { pids = fs.readdirSync('/proc'); } catch { return -1; }
  let pages = 0;
  for (const p of pids) {
    if (p < '0' || p > '9') continue;
    let stat;
    try { stat = fs.readFileSync(`/proc/${p}/stat`, 'latin1'); } catch { continue; }
    const close = stat.lastIndexOf(')');
    if (close < 0) continue;
    const f = stat.slice(close + 2).split(' '); // fields from 3 (state) on
    if (Number(f[2]) !== pgid) continue; // field 5: process-group id
    pages += Number(f[21]) || 0; // field 24: resident pages
  }
  return (pages * PAGE) / (1024 * 1024);
}

/** Subprocesses never see application secrets, only what they need to run. */
const baseEnv = (extra = {}) => {
  const env = { PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: process.env.HOME || '/tmp', TMPDIR: process.env.TMPDIR || '/tmp' };
  return { ...env, ...extra };
};

function killTree(child) {
  if (!child.pid || child.exitCode !== null) return;
  try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
}

function start(bin, args, { env, cwd } = {}) {
  return spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], env: baseEnv(env), cwd, detached: process.platform !== 'win32' });
}

class ProcessError extends Error {
  constructor(message, { stderr = '', timedOut = false, aborted = false, oversized = false } = {}) {
    super(message); this.stderr = stderr; this.timedOut = timedOut; this.aborted = aborted; this.oversized = oversized;
  }
}

function run(bin, args, { env, cwd, timeoutMs = 120000, signal, maxOutput = 32 * 1024 * 1024, maxRssMb = 0 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(new ProcessError('aborted', { aborted: true })); return; }
    const child = start(bin, args, { env, cwd });
    const out = [];
    let size = 0;
    let err = '';
    let reason = '';
    const stop = (why) => { reason = reason || why; killTree(child); };
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    // Last line of defence against a file crafted to exhaust memory on a shared container.
    const watch = maxRssMb ? setInterval(() => { if (groupRssMb(child.pid) > maxRssMb) stop('memory'); }, 100) : null;
    const onAbort = () => stop('aborted');
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d) => { size += d.length; if (size > maxOutput) stop('output'); else out.push(d); });
    child.stderr.on('data', (d) => { err = (err + d.toString()).slice(-16384); });
    const finish = () => { clearTimeout(timer); if (watch) clearInterval(watch); if (signal) signal.removeEventListener('abort', onAbort); };
    child.on('error', (e) => { finish(); reject(e); });
    child.on('close', (code, killedBy) => {
      finish();
      // Nobody here stopped it, so the system did: that happens when the memory of the whole container runs out.
      if (!reason && killedBy === 'SIGKILL') reason = 'memory';
      if (reason === 'aborted') return reject(new ProcessError('aborted', { aborted: true }));
      if (reason === 'timeout') return reject(new ProcessError('This took too long and was stopped.', { stderr: err, timedOut: true }));
      if (reason === 'memory') return reject(new ProcessError('This used too much memory and was stopped.', { stderr: err, oversized: true }));
      if (reason) return reject(new ProcessError('The tool produced too much output.', { stderr: err }));
      if (code !== 0) return reject(new ProcessError(cleanErr(err) || `exited ${code}`, { stderr: err }));
      return resolve(Buffer.concat(out).toString());
    });
  });
}

function cleanErr(err) {
  const line = (err || '').split('\n').reverse().find((l) => /error/i.test(l));
  if (!line) return '';
  const said = line.replace(/^ERROR:\s*/i, '').replace(/^\[[^\]]+\]\s*/, '').trim().slice(0, 300);
  // Where files lie on the server is nobody's business, and says nothing to the person.
  return /^Postprocessing\b|(^|[\s"'(]|file:)\/[\w.-]+\//i.test(said) ? 'This file could not be processed.' : said;
}

/** Small counting gate. Work beyond the limit is refused so the caller can retry later. */
function gate(limit) {
  let active = 0;
  return {
    get active() { return active; },
    enter() {
      if (active >= limit) throw Object.assign(new Error('The server is busy. Try again in a moment.'), { status: 503, retryAfter: 15 });
      active += 1;
      let open = true;
      return () => { if (open) { open = false; active -= 1; } };
    },
  };
}

module.exports = { run, start, killTree, cleanErr, gate, ProcessError };
