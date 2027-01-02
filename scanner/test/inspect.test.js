import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { inspect } from '../inspect.js';
import { docx, exe, film, filmThenText, mp4Head, pdf, png, zip } from './made.js';

const dir = await mkdtemp(join(tmpdir(), 'inspect-'));
after(() => rm(dir, { recursive: true, force: true }));
let n = 0;
const look = async (ext, data) => { const path = join(dir, String(n += 1)); await writeFile(path, data); return (await inspect(path, ext, Buffer.byteLength(data)))?.reason ?? 'fine'; };

test('lets through what really is what its name says', async () => {
  for (const [ext, data] of [['pdf', pdf], ['png', png], ['docx', docx()], ['mp4', Buffer.concat([mp4Head, Buffer.alloc(100)])], ['txt', 'Héllo\n'], ['csv', 'a;b\n1;2\n'], ['md', '# Title'],
    ['zip', zip([{ name: 'folder/' }, { name: 'folder/a.pdf', data: pdf }, { name: 'b.png', data: png }, { name: 'empty.txt' }])]]) assert.equal(await look(ext, data), 'fine', ext);
});
test('takes the large files that the test with the real ClamAV is made of, at exactly their size', async () => {
  const size = 3 * 1048576 + 17;
  const [one, two] = [film(size), filmThenText(size, 'Hello')].map((f) => Buffer.concat([...f()]));
  assert.deepEqual([one.length, two.length], [size, size]);
  assert.equal(await look('mp4', one), 'fine'); assert.equal(await look('zip', two), 'fine');
  assert.equal(await look('zip', Buffer.concat([...filmThenText(size, exe)()])), 'zip_type'); // the last entry is really looked at
});
test('declines what is something else, whatever it is called', async () => {
  for (const [ext, data] of [['pdf', exe], ['pdf', png], ['txt', exe], ['txt', '#!/bin/sh\nrm -rf /'], ['txt', '\uFEFF  <!DOCTYPE html><script>'], ['txt', '<svg onload=x>'], ['txt', Buffer.from([65, 0, 66])], ['png', pdf], ['docx', zip([{ name: 'a.txt', data: 'x' }])], ['mp4', 'text'], ['doc', docx()], ['zip', pdf]])
    assert.equal(await look(ext, data), 'wrong_type', `${ext} ${data.subarray?.(0, 4)}`);
  for (const ext of ['exe', 'js', 'html', 'svg', 'docm', '', 'constructor', '__proto__']) assert.equal(await look(ext, exe), 'type', ext);
});
test('declines macros, also under the name of a file without them', async () => {
  assert.equal(await look('docx', docx([{ name: 'word/vbaProject.bin', data: 'x' }])), 'macros');
  assert.equal(await look('docx', docx([{ name: 'word/VBAPROJECT.BIN', data: 'x' }])), 'macros');
});
test('looks at every file in a ZIP', async () => {
  const one = (name, data, more = {}) => look('zip', zip([{ name: 'ok.pdf', data: pdf }, { name, data, ...more }]));
  assert.equal(await one('run.exe', exe), 'zip_type');
  assert.equal(await one('photo.png', exe), 'zip_type');
  assert.equal(await one('page.html', '<html>'), 'zip_type');
  assert.equal(await one('noending', 'x'), 'zip_type');
  assert.equal(await one('more.zip', zip([{ name: 'a.pdf', data: pdf }])), 'zip_in_zip');
  assert.equal(await one('a.pdf', pdf, { flag: 1 }), 'encrypted');
  assert.equal(await one('link.txt', '/etc/passwd', { link: true }), 'zip_link');
  assert.equal(await one('ok.pdf', pdf), 'zip_names');
  assert.equal(await one('../../etc/a.txt', 'x'), 'zip_broken');
  assert.equal(await one(`${'a'.repeat(500)}.txt`, 'x'), 'zip_names');
});
test('allows what computers add to a ZIP, but nothing that hides behind such a name', async () => {
  const one = (name, data) => look('zip', zip([{ name: 'ok.pdf', data: pdf }, { name, data }]));
  assert.equal(await one('__MACOSX/._ok.pdf', Buffer.concat([Buffer.from('0005160700020000', 'hex'), Buffer.alloc(40)])), 'fine');
  assert.equal(await one('a/.DS_Store', Buffer.concat([Buffer.from([0, 0, 0, 1]), Buffer.from('Bud1'), Buffer.alloc(40)])), 'fine');
  for (const name of ['__MACOSX/run.exe', '.DS_Store', 'a/Thumbs.db', 'desktop.ini']) assert.equal(await one(name, exe), 'zip_type', name);
});
test('stops at ZIPs made to fill a disk, or that are broken', async () => {
  const big = Buffer.alloc(1000);
  assert.equal(await look('zip', zip([{ name: 'a.txt', data: 'x', says: 2_000_000_000 }])), 'zip_bomb');
  assert.equal(await look('zip', zip([{ name: 'a.txt', data: big, says: 4_000_000_000 }])), 'zip_too_large');
  assert.equal(await look('zip', zip(Array.from({ length: 5001 }, (_, i) => ({ name: `${i}.txt`, data: 'x' })))), 'zip_entries');
  assert.match(await look('zip', zip([{ name: 'a.pdf', data: pdf }]).subarray(0, 60)), /zip_broken|wrong_type/);
});
