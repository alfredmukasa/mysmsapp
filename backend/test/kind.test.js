const { test } = require('node:test');
const assert = require('node:assert/strict');
const h = require('./helpers');
const { fits } = require('../lib/kind');

const ok = (data, ext) => fits(h.save(`kind-${Math.random()}`, Buffer.isBuffer(data) ? data : Buffer.from(data, 'latin1')), ext);
const ALL = 'doc docx docm dot dotx odt rtf txt md csv xls xlsx xlsm ods ppt pptx pptm pps ppsx odp key pages numbers pub wpd html htm xps cr2 cr3 nef arw dng orf rw2 raf raw 3fr erf mrw pef dcr kdc pdf ai eps jpg jpeg jfif png webp gif bmp ico tif tiff heic heif avif psd psb xcf tga pcx ppm'.split(' ');

test('a program is refused under every name', () => {
  const programs = { windows: 'MZ\x90\0\x03\0\0\0\x04\0\0\0\xff\xff', linux: '\x7fELF\x02\x01\x01\0', mac: '\xcf\xfa\xed\xfe\x07\0\0\x01', 'mac for two kinds': '\xca\xfe\xba\xbe\0\0\0\x02' };
  for (const [what, data] of Object.entries(programs)) for (const ext of ALL) assert.equal(ok(data, ext), false, `${what} as .${ext}`);
});

test('scripts and pages are not pictures, PDFs or Office files', () => {
  const others = ['push graphic-context\nviewbox 0 0 9 9', '<svg xmlns="http://www.w3.org/2000/svg"/>', '<html><script>1</script>', '#!/bin/sh\nid', '{\\rtf1 x}', '%!PS-Adobe-3.0', 'text:/etc/passwd'];
  for (const data of others) for (const ext of ['jpg', 'png', 'gif', 'webp', 'tiff', 'heic', 'psd', 'ico', 'bmp', 'docx', 'xlsx', 'pptx', 'odt', 'pub', 'pdf']) assert.equal(ok(data, ext), false, `${data.slice(0, 12)} as .${ext}`);
});

test('real files pass, also a picture under another picture’s name', () => {
  const ftyp = (brand) => `\0\0\0\x18ftyp${brand}\0\0\0\0`;
  const pictures = ['\xff\xd8\xff\xe0', '\x89PNG\r\n\x1a\n', 'GIF89a', 'GIF87a', 'BM\x36\0', 'RIFF\x10\0\0\0WEBPVP8 ', 'II*\0', 'MM\0*', 'II+\0', '\0\0\x01\0\x01\0', '8BPS\0\x01', 'gimp xcf file', 'P6\n9 9\n255\n', '\n\x05\x01\x08', ftyp('heic'), ftyp('mif1'), ftyp('avif')];
  for (const data of pictures) for (const ext of ['jpg', 'png', 'heic']) assert.equal(ok(data, ext), true, `${JSON.stringify(data)} as .${ext}`);
  const office = '\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1';
  for (const ext of ['doc', 'xls', 'ppt', 'pub', 'docx', 'xlsx']) assert.equal(ok(office, ext), true, ext);
  for (const ext of ['docx', 'xlsx', 'pptx', 'odt', 'pages']) assert.equal(ok('PK\x03\x04', ext), true, ext);
  assert.equal(ok('%PDF-1.7', 'pdf'), true); assert.equal(ok('\r\n junk \n%PDF-1.4', 'pdf'), true);
  assert.equal(ok('%!PS-Adobe-3.0 EPSF-3.0', 'eps'), true); assert.equal(ok('\xc5\xd0\xd3\xc6\x1e\0', 'eps'), true);
  assert.equal(ok('MZ is the name of my company', 'txt'), true); assert.equal(ok('#!/bin/sh as an example', 'md'), true);
  assert.equal(ok('{\\rtf1 hello}', 'doc'), true); assert.equal(ok('<table><tr><td>1</td></tr></table>', 'xls'), true); // banks send these
  for (const [file, ext] of [['office.docx', 'docx'], ['red.tiff', 'tiff'], ['sheet.csv', 'csv']]) assert.equal(fits(h.fixture(file), ext), true, file);
});
