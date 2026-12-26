const h = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { execFileSync } = require('node:child_process');

process.env.MAX_CONVERT_MB = '2';
const { capabilities } = require('../convert');
const strict = process.env.REQUIRE_ALL_TOOLS === '1';
let app; let tools;
test.before(async () => { app = await h.startApp(); tools = await capabilities(); });
test.after(() => app.close());

const convert = (name, data, fields) => fetch(`${app.base}/api/convert-to-image`, { method: 'POST', body: h.form(name, data, fields) });
const needs = (t, ...names) => { const missing = names.filter((n) => !tools[n]); if (missing.length && !strict) { t.skip(`not installed here: ${missing}`); return false; } assert.deepEqual(missing, []); return true; };

test('capabilities report what is installed', async () => {
  const body = await (await fetch(`${app.base}/api/convert/capabilities`)).json();
  assert.deepEqual(body, tools);
  if (strict) assert.deepEqual([body.office, body.imagemagick, body.pdf, body.raw, body.eps], [true, true, true, true, true]);
});

test('a file keeps its name, whatever letters are in it', async (t) => {
  if (!tools.imagemagick && !tools.sips && !strict) return t.skip('no image tool');
  for (const name of ['Name — Portfolio', 'Screenshot at 9.42.56\u202fPM', 'Résumé (1)', '履歴書 📄', 'a"b;c']) {
    const res = await convert(`${name}.tiff`, fs.readFileSync(h.fixture('red.tiff')), { format: 'png' });
    assert.equal(res.status, 200);
    const header = res.headers.get('content-disposition');
    assert.match(header, /^[\x20-\x7e]+$/);
    assert.match(header, /^attachment; filename="[\w .()-]+"; filename\*=UTF-8''/);
    assert.equal(decodeURIComponent(header.split("filename*=UTF-8''")[1]), `${name}.png`);
    await res.arrayBuffer();
  }
});

test('a known image converts with the right size and colour', async (t) => {
  if (!tools.imagemagick && !tools.sips && !strict) return t.skip('no image tool');
  for (const format of tools.imagemagick || strict ? ['jpg', 'png', 'webp'] : ['jpg', 'png']) {
    const res = await convert('red.tiff', fs.readFileSync(h.fixture('red.tiff')), { format, quality: '90', width: '32' });
    assert.equal(res.status, 200, format);
    assert.match(res.headers.get('content-disposition'), new RegExp(`red\\.${format}`));
    const img = h.decode(h.save(`o.${format}`, Buffer.from(await res.arrayBuffer())));
    assert.deepEqual([img.width, img.height], [32, 24], format);
    assert.ok(img.rgb[0] > 230 && img.rgb[1] < 30 && img.rgb[2] < 30, `${format} ${[...img.rgb.subarray(0, 3)]}`);
  }
});

test('an Office document becomes a PDF with its text, and an image with visible content', async (t) => {
  if (!needs(t, 'office', 'pdf')) return;
  const doc = fs.readFileSync(h.fixture('office.docx'));
  const res = await convert('office.docx', doc, { format: 'pdf' });
  assert.equal(res.status, 200);
  const pdf = h.save('o.pdf', Buffer.from(await res.arrayBuffer()));
  const text = execFileSync('pdftotext', [pdf, '-']).toString();
  assert.match(text, /MySMSApp fixture document/); assert.match(text, /4711/);
  const png = await convert('office.docx', doc, { format: 'png' });
  assert.equal(png.status, 200);
  const img = h.decode(h.save('doc.png', Buffer.from(await png.arrayBuffer())));
  assert.ok(img.width > 1000 && img.height > img.width);
  const dark = img.rgb.filter((v) => v < 100).length;
  assert.ok(dark > 1000 && dark < img.rgb.length / 4, `dark ${dark}`);
  const csv = await convert('sheet.csv', fs.readFileSync(h.fixture('sheet.csv')), { format: 'pdf' });
  assert.match(execFileSync('pdftotext', [h.save('s.pdf', Buffer.from(await csv.arrayBuffer())), '-']).toString(), /apples/);
});

test('documents cannot load remote content', async (t) => {
  if (!needs(t, 'office')) return;
  let hits = 0;
  const trap = http.createServer((req, res) => { hits += 1; res.end(); });
  await new Promise((r) => { trap.listen(0, '127.0.0.1', r); });
  const url = `http://127.0.0.1:${trap.address().port}/x.png`;
  await convert('page.html', `<h1>hi</h1><img src="${url}"><link rel="stylesheet" href="${url}">`, { format: 'pdf' });
  trap.close();
  assert.equal(hits, 0);
});

test('a document that is really an unreadable or oversized archive is refused, not opened', async (t) => {
  if (!needs(t, 'office')) return;
  // A file named like a document but whose ZIP has no valid directory: the converter must fail closed
  // rather than hand it to LibreOffice. (Real zip bombs are caught the same way, by their size.)
  const junkZip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(300, 9)]);
  const res = await convert('secret.docx', junkZip, { format: 'png' });
  assert.equal(res.status, 422);
  assert.match((await res.json()).message, /large|compress|convert/i);
});

test('unsupported, malformed, empty and oversized inputs get clear errors', async (t) => {
  assert.equal((await convert('a.exe', 'MZ', {})).status, 415);
  assert.equal((await convert('a.svg', '<svg/>', {})).status, 415);
  assert.equal((await convert('red.tiff', 'x', { format: 'gif' })).status, 400);
  assert.equal((await convert('red.tiff', '', { format: 'png' })).status, 400);
  assert.equal((await fetch(`${app.base}/api/convert-to-image`, { method: 'POST', body: new FormData() })).status, 400);
  const over = await convert('big.tiff', Buffer.alloc(2 * 1024 * 1024 + 1), {});
  assert.equal(over.status, 413); assert.match((await over.json()).message, /2 MB/);
  if (needs(t, 'imagemagick')) {
    assert.equal((await convert('broken.psd', 'not a psd', { format: 'png' })).status, 422);
    // Content that ImageMagick would treat as a script or a URL fetch, under an image name.
    assert.equal((await convert('x.png', 'push graphic-context\nviewbox 0 0 9 9\nimage over 0,0 0,0 "/etc/passwd"\npop graphic-context', { format: 'png' })).status, 422);
  }
  assert.ok(await h.until(() => h.leftovers().length === 0), `left ${h.leftovers()}`);
});
