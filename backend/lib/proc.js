/** Subprocess helpers: argument arrays only, no shell, bounded time and output, whole-group kill. */
const { spawn } = require('child_process');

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
  constructor(message, { stderr = '', timedOut = false, aborted = false } = {}) {
    super(message); this.stderr = stderr; this.timedOut = timedOut; this.aborted = aborted;
  }
}

function run(bin, args, { env, cwd, timeoutMs = 120000, signal, maxOutput = 32 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(new ProcessError('aborted', { aborted: true })); return; }
    const child = start(bin, args, { env, cwd });
    const out = [];
    let size = 0;
    let err = '';
    let reason = '';
    const stop = (why) => { reason = reason || why; killTree(child); };
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    const onAbort = () => stop('aborted');
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d) => { size += d.length; if (size > maxOutput) stop('output'); else out.push(d); });
    child.stderr.on('data', (d) => { err = (err + d.toString()).slice(-16384); });
    const finish = () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); };
    child.on('error', (e) => { finish(); reject(e); });
    child.on('close', (code) => {
      finish();
      if (reason === 'aborted') return reject(new ProcessError('aborted', { aborted: true }));
      if (reason === 'timeout') return reject(new ProcessError('This took too long and was stopped.', { stderr: err, timedOut: true }));
      if (reason) return reject(new ProcessError('The tool produced too much output.', { stderr: err }));
      if (code !== 0) return reject(new ProcessError(cleanErr(err) || `exited ${code}`, { stderr: err }));
      return resolve(Buffer.concat(out).toString());
    });
  });
}

function cleanErr(err) {
  const line = (err || '').split('\n').reverse().find((l) => /error/i.test(l));
  if (!line) return '';
  return line.replace(/^ERROR:\s*/i, '').replace(/^\[[^\]]+\]\s*/, '').trim().slice(0, 300);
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
