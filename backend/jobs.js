/**
 * Background transcription inside the container. The Worker owns durable state (D1/R2);
 * this keeps only what is running right now, so a restart simply forgets the job and the
 * Worker notices and starts it again.
 */
const media = require('./media');
const { gate } = require('./lib/proc');

const transcriptions = gate(Number(process.env.MAX_TRANSCRIPTIONS) || 1);
const jobs = new Map();
const KEEP_MS = 10 * 60 * 1000;

/** `maxSeconds` is a shorter limit for this one job (the free try). */
function start(id, source, maxSeconds) {
  const existing = jobs.get(id);
  if (existing) { if (source.dir) media.rmrf(source.dir); return existing.state; } // same job delivered twice
  const release = transcriptions.enter();
  const abort = new AbortController();
  const state = { id, status: 'running', progress: { phase: 'fetch' }, parts: [], result: null, error: '' };
  const job = { state, abort };
  jobs.set(id, job);
  const onProgress = (p) => { state.progress = p; };
  const onPart = (n, segments) => { state.parts[n] = segments; };
  (source.file ? media.transcribeFromFile(source.file, onProgress, abort.signal, onPart, maxSeconds) : media.transcribeFromUrl(source.url, onProgress, abort.signal, onPart, maxSeconds))
    .then((result) => { state.result = result; state.status = 'done'; })
    .catch((e) => {
      state.status = abort.signal.aborted ? 'cancelled' : 'failed';
      state.error = abort.signal.aborted ? '' : (e && e.message) || 'Transcription failed.';
    })
    .finally(() => {
      release();
      if (source.dir) media.rmrf(source.dir);
      setTimeout(() => { if (jobs.get(id) === job) jobs.delete(id); }, KEEP_MS).unref();
    });
  return state;
}

const MAX_PARTS = 40; // per read; the Worker asks again for the rest
/** `from` is how many finished parts the caller already has. */
const get = (id, from = 0) => { const j = jobs.get(id); return j ? { ...j.state, parts: j.state.parts.slice(from, from + MAX_PARTS) } : null; };
const cancel = (id) => { const j = jobs.get(id); if (j) j.abort.abort(); return Boolean(j); };
const drop = (id) => { const j = jobs.get(id); if (j && j.state.status !== 'running') jobs.delete(id); };

module.exports = { start, get, cancel, drop, transcriptions };
