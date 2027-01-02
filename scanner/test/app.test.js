import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { createApp } from '../app.js';
import { readVerdict, readVersion } from '../clamd.js';
import { pdf, png } from './made.js';

// A pretend ClamAV, to see what happens around it. The real one is tested in real.js.
const dir = await mkdtemp(join(tmpdir(), 'scan-'));
const socket = join(dir, 's.sock');
let says; let version; let scanned; let stuck;
const clamd = createServer((c) => { c.on('error', () => {}); c.on('data', async (d) => {
  const command = d.toString().replace(/^z|\0$/g, '');
  if (command === 'VERSION') return c.end(`${version}\0`);
  const path = command.slice(5); scanned.push(await readFile(path));
  const text = says(path); return text === null ? undefined : c.end(`${text}\0`);
}); });
const app = createApp({ token: 'secret', socket, dir: join(dir, 'in'), maxBytes: 5_000_000, scanMs: 400, onStuck: () => { stuck += 1; } });
let base;
before(async () => { await new Promise((r) => { clamd.listen(socket, r); }); await new Promise((r) => { app.listen(0, '127.0.0.1', r); }); base = `http://127.0.0.1:${app.address().port}`; });
after(async () => { app.close(); app.closeAllConnections(); clamd.close(); await rm(dir, { recursive: true, force: true }); });
beforeEach(() => { says = (p) => `${p}: OK`; version = 'ClamAV 1.4.6/27500/Mon Dec 28 09:25:12 2026'; scanned = []; stuck = 0; });

const call = (path, init = {}) => fetch(base + path, { ...init, headers: { 'x-internal-token': 'secret', ...init.headers } });
const give = (data, { ext = 'pdf', size = data.length, id = randomUUID() } = {}) => call(`/scans/${id}?${new URLSearchParams({ object: 'o1', size, ext })}`, { method: 'POST', body: data }).then((r) => ({ id, status: r.status }));
async function result(id) { for (;;) { const r = await (await call(`/scans/${id}`)).json(); if (r.done) return r.report; await new Promise((x) => { setTimeout(x, 10); }); } }
const check = async (data, o) => { const { id, status } = await give(data, o); assert.equal(status, 202); return result(id); };

test('reports on the bytes it read, and keeps none of them', async () => {
  const r = await check(pdf);
  assert.deepEqual({ ...r, scan: '', ms: 0 }, { scan: '', object: 'o1', bytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex'), verdict: 'clean', reason: '', engine: 'ClamAV 1.4.6/27500', signatures: Date.UTC(2026, 11, 28, 9, 25, 12), ms: 0 });
  assert.deepEqual(scanned, [pdf]);
  assert.deepEqual(await readdir(join(dir, 'in')), []);
});
test('is only for the Worker', async () => {
  for (const token of ['', 'wrong', 'secret2']) assert.equal((await call('/readyz', { headers: { 'x-internal-token': token } })).status, 401);
  assert.throws(() => createApp({ token: '', socket, dir, maxBytes: 1 }));
});
test('never says clean for anything but a plain OK', async () => {
  for (const [text, verdict] of [['%: Eicar-Test-Signature FOUND', 'detected'], ['%: Heuristics.Limits.Exceeded.MaxFileSize FOUND', 'skipped'], ['%: Heuristics.Encrypted.Zip FOUND', 'unsupported'], ['%: Heuristics.OLE2.ContainsMacros.VBA FOUND', 'unsupported'],
    ['%: Can\'t open file or directory ERROR', 'failed'], ['', 'failed'], ['OK', 'failed'], ['/other: OK', 'failed'], ['%: OK trailing', 'failed'], ['%: ok', 'failed']]) {
    says = (p) => text.replace('%', p);
    assert.equal((await check(pdf)).verdict, verdict, text);
  }
});
test('says "timeout" when ClamAV takes too long, and has it restarted', async () => {
  says = () => null;
  assert.equal((await check(pdf)).verdict, 'timeout');
  assert.equal(stuck, 1);
  says = (p) => `${p}: OK`;
  assert.equal((await check(pdf)).verdict, 'clean');
});
test('fails without signatures, and is not ready', async () => {
  version = 'ClamAV 1.4.6';
  assert.equal((await check(pdf)).verdict, 'failed');
  assert.equal((await call('/readyz')).status, 503);
});
test('does not ask ClamAV about a file that is not what it says', async () => {
  const r = await check(png);
  assert.deepEqual([r.verdict, r.reason, scanned.length], ['unsupported', 'wrong_type', 0]);
});
test('refuses files that are too large, longer or shorter than announced', async () => {
  assert.equal((await give(pdf, { size: 5_000_001 })).status, 400);
  assert.equal((await give(pdf, { size: pdf.length - 1 })).status, 422);
  assert.equal((await give(pdf, { size: pdf.length + 1 })).status, 422);
  assert.equal((await check(pdf)).verdict, 'clean'); // and is free again
});
test('takes one file at a time', async () => {
  let go; const held = new Promise((r) => { go = r; });
  says = (p) => { held.then(() => {}); return `${p}: OK`; };
  const all = await Promise.all([give(pdf), give(pdf), give(pdf)]);
  go();
  assert.equal(all.filter((r) => r.status === 202).length, 1);
  assert.equal(all.filter((r) => r.status === 503).length, 2);
  await result(all.find((r) => r.status === 202).id);
  assert.equal((await call(`/scans/${randomUUID()}`)).status, 404);
});
test('reads what ClamAV says strictly', () => {
  assert.equal(readVersion('nonsense'), null);
  assert.equal(readVersion('ClamAV 1.4.6/27500/not a date'), null);
  assert.equal(readVerdict('/a: X FOUND', '/a').verdict, 'detected');
  assert.equal(readVerdict('/a b: OK', '/a').verdict, 'failed');
});
