/** Talks to ClamAV's own service. What it says is only "clean" when it says exactly that about exactly this file. */
import { connect } from 'node:net';

const ask = (socket, command, ms) => new Promise((resolve, reject) => {
  const c = connect(socket);
  let text = '';
  const timer = setTimeout(() => { c.destroy(); reject(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })); }, ms);
  const end = (f, v) => { clearTimeout(timer); f(v); };
  c.on('connect', () => c.write(`z${command}\0`));
  c.on('data', (d) => { text += d.toString('utf8'); if (text.length > 16_384) c.destroy(new Error('too long')); });
  c.on('error', (e) => end(reject, e));
  c.on('close', () => end(resolve, text.replace(/\0+$/, '').trim()));
});

/** "ClamAV 1.4.3/27500/Mon Dec 28 09:25:12 2026": the engine, and when its newest signatures were made. */
export function readVersion(text) {
  const m = /^(ClamAV [\w.+~-]+)\/(\d+)\/(.+)$/.exec(text);
  const at = m ? Date.parse(`${m[3]} UTC`) : NaN;
  return Number.isFinite(at) ? { engine: `${m[1]}/${m[2]}`, signatures: at } : null;
}
export const version = async (socket) => readVersion(await ask(socket, 'VERSION', 5000));

/** Names ClamAV gives to things it could not look into, as opposed to malware. */
const NOT_LOOKED_INTO = [[/^Heuristics\.Limits\.Exceeded/i, 'skipped', 'limits'], [/^Heuristics\.Encrypted/i, 'unsupported', 'encrypted'], [/^Heuristics\.OLE2\.ContainsMacros/i, 'unsupported', 'macros']];
export function readVerdict(text, path) {
  if (!text.startsWith(`${path}: `)) return { verdict: 'failed', reason: 'bad_answer' };
  const said = text.slice(path.length + 2);
  if (said === 'OK') return { verdict: 'clean', reason: '' };
  const name = /^(\S+) FOUND$/.exec(said)?.[1];
  if (!name) return { verdict: 'failed', reason: /time/i.test(said) ? 'clamd_time' : 'clamd_error' };
  const other = NOT_LOOKED_INTO.find(([r]) => r.test(name));
  return other ? { verdict: other[1], reason: other[2] } : { verdict: 'detected', reason: name.slice(0, 60) };
}
export async function scan(socket, path, ms) {
  try { return readVerdict(await ask(socket, `SCAN ${path}`, ms), path); } catch (e) { return e.code === 'TIMEOUT' ? { verdict: 'timeout', reason: 'time' } : { verdict: 'failed', reason: 'clamd_gone' }; }
}
