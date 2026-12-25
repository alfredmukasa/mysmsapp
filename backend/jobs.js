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

function start(id, source) {
  const existing = jobs.get(id);
  if (existing) { if (source.dir) media.rmrf(source.dir); return existing.state; } // same job delivered twice
  const release = transcriptions.enter();
  const abort = new AbortController();
  const state = { id, status: 'running', progress: { phase: 'fetch' }, result: null, error: '' };
  const job = { state, abort };
  jobs.set(id, job);
  const onProgress = (p) => { state.progress = p; };
  (source.file ? media.transcribeFromFile(source.file, onProgress, abort.signal) : media.transcribeFromUrl(source.url, onProgress, abort.signal))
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

const get = (id) => { const j = jobs.get(id); return j ? j.state : null; };
const cancel = (id) => { const j = jobs.get(id); if (j) j.abort.abort(); return Boolean(j); };
const drop = (id) => { const j = jobs.get(id); if (j && j.state.status !== 'running') jobs.delete(id); };

module.exports = { start, get, cancel, drop, transcriptions };
