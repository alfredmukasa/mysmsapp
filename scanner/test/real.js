/**
 * The real ClamAV, in the real image (.github/workflows/ci.yml). It uses only harmless files. The official EICAR test
 * text is put together here, so no copy of it lies in the project.
 *   node test/real.js http://127.0.0.1:8080 <token> [largest file in MB]
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { docx, film, filmThenText, pdf, png, zip } from './made.js';

const [base, token, largest = '1900'] = process.argv.slice(2);
const call = (path, init = {}) => fetch(base + path, { ...init, headers: { 'x-internal-token': token } });
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const eicar = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}', '$EICAR-STANDARD-', 'ANTIVIRUS-TEST-FILE', '!$H+H*'].join('');

for (let i = 0; ; i += 1) { const r = await call('/readyz').catch(() => null); if (r?.ok) { console.log('ready', await r.json()); break; } assert.ok(i < 300, 'the scanner did not start'); await wait(2000); }

async function check(ext, body, size = body.length) {
  const id = randomUUID();
  const r = await call(`/scans/${id}?${new URLSearchParams({ object: 'o', size, ext })}`, { method: 'POST', body, duplex: 'half' });
  assert.equal(r.status, 202);
  for (;;) { const s = await (await call(`/scans/${id}`)).json(); if (s.done) return s.report; await wait(500); }
}
const cases = [
  ['a PDF', 'pdf', pdf, 'clean'], ['a picture', 'png', png, 'clean'], ['a Word file', 'docx', docx(), 'clean'], ['a text', 'txt', Buffer.from('Hello'), 'clean'], ['a ZIP', 'zip', zip([{ name: 'a.pdf', data: pdf }, { name: 'b.png', data: png }]), 'clean'],
  ['the EICAR test text', 'txt', Buffer.from(eicar), 'detected'], ['EICAR in a ZIP', 'zip', zip([{ name: 'a.pdf', data: pdf }, { name: 'b.txt', data: eicar }]), 'detected'],
  ['a locked ZIP', 'zip', zip([{ name: 'a.pdf', data: pdf, flag: 1 }]), 'unsupported'], ['a program called PDF', 'pdf', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(500)]), 'unsupported'],
];
for (const [what, ext, data, verdict] of cases) {
  const r = await check(ext, data);
  console.log(`${what}: ${r.verdict} ${r.reason} (${r.ms} ms, ${r.engine})`);
  assert.equal(r.verdict, verdict, what);
  assert.equal(r.sha256, createHash('sha256').update(data).digest('hex'));
}
/** As large as people may send. */
async function large(ext, pieces, size) {
  const hash = createHash('sha256');
  const r = await check(ext, ReadableStream.from((function* read() { for (const p of pieces()) { hash.update(p); yield p; } })()), size);
  assert.equal(r.bytes, size); assert.equal(r.sha256, hash.digest('hex'));
  console.log(`${Math.round(size / 1048576)} MB of ${ext}: ${r.verdict} ${r.reason} in ${Math.round(r.ms / 1000)} s`);
  return r;
}
const most = Number(largest) * 1048576;
assert.equal((await large('mp4', film(most), most)).verdict, 'clean');
// "Clean" for a large file is only worth something when what lies at its far end is found too.
assert.equal((await large('zip', filmThenText(most, eicar), most)).verdict, 'detected');
console.log('All as expected.');
