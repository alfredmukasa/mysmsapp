const h = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

process.env.MAX_CONVERT_MB = '2';
const { capabilities } = require('../convert');
const media = require('../media');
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

/* ---- files made to do harm. The server works on files of several people, so a file may only ever reach itself. ---- */

/** A drawing that turns red when what it tries works. */
const eps = (attempt) => `%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 90 90\n/red { 1 0 0 setrgbcolor 0 0 90 90 rectfill } def\n${attempt}\nshowpage\n%%EOF`;
const redness = ({ rgb }) => { let n = 0; for (let i = 0; i < rgb.length; i += 3) if (rgb[i] > 200 && rgb[i + 1] < 60 && rgb[i + 2] < 60) n += 1; return n / (rgb.length / 3); };

test('a drawing cannot read, list or write files of other people', async (t) => {
  if (!needs(t, 'eps')) return;
  const red = async (attempt) => {
    const res = await convert('logo.eps', eps(attempt), { format: 'png' });
    if (res.status !== 200) { assert.equal(res.status, 422); return 0; } // refused altogether is fine too
    return redness(h.decode(h.save('logo.png', Buffer.from(await res.arrayBuffer()))));
  };
  assert.ok(await red('red') > 0.9, 'the drawing does turn red');
  // Somebody else's file, waiting in its own folder.
  const theirs = media.newTempDir(); const file = path.join(theirs, 'in.docx'); fs.writeFileSync(file, 'private');
  const around = process.env.MEDIA_TMP_DIR;
  try {
    assert.equal(await red(`{ (${file}) (r) file pop red } stopped pop`), 0, 'read a known name');
    assert.equal(await red(`{ (${around}/*/in.docx) { pop red } 300 string filenameforall } stopped pop`), 0, 'list the folders');
    assert.equal(await red(`{ (${around}/*/in.docx) { (r) file pop red } 300 string filenameforall } stopped pop`), 0, 'find and read');
    assert.equal(await red('{ (/app/package.json) (r) file pop red } stopped pop'), 0, 'read the program itself');
    assert.equal(await red('{ (%pipe%id) (r) file pop red } stopped pop'), 0, 'run a command');
    for (const at of [`${theirs}/planted`, `${around}/planted`, `${process.env.HOME}/planted`, `${os.tmpdir()}/planted`]) {
      assert.equal(await red(`{ (${at}) (w) file dup (x) writestring closefile red } stopped pop`), 0, `write ${at}`);
      assert.equal(fs.existsSync(at), false, at);
    }
    assert.equal(await red(`{ (${file}) deletefile red } stopped pop`), 0, 'delete');
    assert.equal(fs.readFileSync(file, 'utf8'), 'private');
  } finally { media.rmrf(theirs); }
});

/** A Word and an OpenDocument file that show the picture at an address instead of bringing one along. */
const outsidePicture = (url) => ({
  'x.docx': h.zip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/_rels/document.xml.rels': `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${url}" TargetMode="External"/></Relationships>`,
    'word/document.xml': '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body><w:p><w:r><w:t>Words</w:t></w:r></w:p><w:p><w:r><w:drawing><wp:inline><wp:extent cx="3000000" cy="3000000"/><wp:docPr id="1" name="x"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="x"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:link="rId9"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3000000" cy="3000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:body></w:document>',
  }),
  'x.odt': h.zip({
    mimetype: 'application/vnd.oasis.opendocument.text',
    'META-INF/manifest.xml': '<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>',
    'content.xml': `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.2"><office:body><office:text><text:p>Words<draw:frame svg:width="8cm" svg:height="8cm" text:anchor-type="as-char"><draw:image xlink:href="${url}" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></text:p></office:text></office:body></office:document-content>`,
  }),
});

test('a document cannot fetch anything from the web', async (t) => {
  if (!needs(t, 'office')) return;
  let hits = 0;
  const trap = http.createServer((req, res) => { hits += 1; res.end(); });
  await new Promise((r) => { trap.listen(0, '127.0.0.1', r); });
  const url = `http://127.0.0.1:${trap.address().port}/x.png`;
  const files = { ...outsidePicture(url), 'page.html': `<h1>hi</h1><img src="${url}"><link rel="stylesheet" href="${url}">` };
  for (const [name, data] of Object.entries(files)) assert.equal((await convert(name, data, { format: 'pdf' })).status, 200, name);
  trap.close();
  assert.equal(hits, 0);
});

test('a document cannot show a picture that lies on the server', async (t) => {
  if (!needs(t, 'office', 'pdf')) return;
  const theirs = media.newTempDir(); const file = path.join(theirs, 'in.png');
  fs.copyFileSync(h.fixture('red.tiff'), path.join(theirs, 'in.tiff'));
  try {
    const made = await convert('red.tiff', fs.readFileSync(h.fixture('red.tiff')), { format: 'png' });
    fs.writeFileSync(file, Buffer.from(await made.arrayBuffer()));
    for (const [name, data] of Object.entries(outsidePicture(`file://${file}`))) {
      const res = await convert(name, data, { format: 'png' });
      assert.equal(res.status, 200, name);
      assert.ok(redness(h.decode(h.save('page.png', Buffer.from(await res.arrayBuffer())))) < 0.001, name);
    }
  } finally { media.rmrf(theirs); }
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
