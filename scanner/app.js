/**
 * One file at a time: take it in, count and hash what was really written to disk, look whether it may be shared, and
 * have ClamAV read that same file. The Worker asks for the result; nothing here calls anybody.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { inspect } from './inspect.js';
import { scan, version } from './clamd.js';

const SCAN = /^\/scans\/([0-9a-f-]{36})$/;
const same = (a, b) => { const [x, y] = [a, b].map((s) => createHash('sha256').update(s).digest()); return timingSafeEqual(x, y); };
const log = (event, fields = {}) => console.log(JSON.stringify({ event, ...fields }));

/** @param {{ token: string, socket: string, dir: string, maxBytes: number, scanMs?: number, onStuck?: () => void }} options */
export function createApp({ token, socket, dir, maxBytes, scanMs = 15 * 60_000, onStuck = () => {} }) {
  if (!token) throw new Error('INTERNAL_TOKEN is missing');
  const scans = new Map();
  let busy = '';
  const send = (res, status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };

  async function check(id, path, { object, size, ext, sha256, bytes, started }) {
    let report = { verdict: 'failed', reason: 'error' };
    let known = null;
    try {
      const before = await version(socket);
      const odd = await inspect(path, ext, size, AbortSignal.timeout(scanMs));
      report = odd ?? await scan(socket, path, scanMs);
      known = await version(socket);
      // New signatures arrived half way. Which ones were used is not certain, so the older date counts.
      if (!before || !known) report = { verdict: 'failed', reason: 'no_signatures' };
      else known = { ...known, signatures: Math.min(known.signatures, before.signatures) };
      if (report.verdict === 'timeout') onStuck();
    } catch { report = { verdict: 'failed', reason: 'error' }; }
    await rm(path, { force: true });
    const out = { scan: id, object, bytes, sha256, ...report, engine: known?.engine ?? '', signatures: known?.signatures ?? 0, ms: Date.now() - started };
    log('scan.done', { verdict: out.verdict, reason: out.verdict === 'detected' ? 'found' : out.reason, mb: Math.round(bytes / 1048576), ms: out.ms });
    return out;
  }

  async function take(req, res, id, query) {
    const [object, ext, size] = [query.get('object') ?? '', query.get('ext') ?? '', Number(query.get('size'))];
    if (!object || !Number.isSafeInteger(size) || size <= 0 || size > maxBytes) { req.resume(); return send(res, 400, { error: 'size' }); }
    if (busy) { req.resume(); return send(res, 503, { error: 'busy' }); }
    busy = id;
    for (const [old, s] of scans) if (s.report) scans.delete(old); // nobody asked for these any more
    const path = join(dir, id);
    const started = Date.now();
    const hash = createHash('sha256');
    let bytes = 0;
    try {
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true, mode: 0o750 });
      const meter = new Transform({ transform(chunk, _e, next) { bytes += chunk.length; if (bytes > size) next(new Error('too long')); else { hash.update(chunk); next(null, chunk); } } });
      await pipeline(req, meter, createWriteStream(path, { flags: 'wx', mode: 0o640 }));
      if (bytes !== size) throw new Error('too short');
    } catch {
      await rm(path, { force: true }); busy = '';
      return res.destroyed ? undefined : send(res, 422, { error: 'incomplete' });
    }
    const entry = { report: null };
    scans.set(id, entry);
    check(id, path, { object, size, ext, sha256: hash.digest('hex'), bytes, started }).then((report) => { entry.report = report; busy = ''; });
    return send(res, 202, { ok: true });
  }

  return createServer(async (req, res) => {
    try {
      if (!same(String(req.headers['x-internal-token'] ?? ''), token)) { req.resume(); return send(res, 401, { error: 'token' }); }
      const url = new URL(req.url, 'http://scanner');
      if (req.method === 'GET' && url.pathname === '/readyz') {
        const v = await version(socket).catch(() => null);
        return v ? send(res, 200, { ...v, busy: Boolean(busy) }) : send(res, 503, { error: 'not_ready' });
      }
      const id = SCAN.exec(url.pathname)?.[1];
      if (!id) return send(res, 404, { error: 'not_found' });
      if (req.method === 'POST') return scans.has(id) ? (req.resume(), send(res, 409, { error: 'known' })) : await take(req, res, id, url.searchParams);
      const s = scans.get(id);
      if (req.method === 'GET') return s ? send(res, 200, s.report ? { done: true, report: s.report } : { done: false }) : send(res, busy === id ? 200 : 404, { done: false });
      if (req.method === 'DELETE') { if (s?.report) scans.delete(id); return send(res, 200, { ok: true }); }
      return send(res, 405, { error: 'method' });
    } catch { if (!res.headersSent) send(res, 500, { error: 'error' }); else res.destroy(); return undefined; }
  });
}
