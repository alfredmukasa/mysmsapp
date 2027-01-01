/**
 * What a file really is, by its first bytes and not by its name. Nothing opens a file before this has looked at it:
 * a program, or something else under a borrowed name, goes no further.
 */
const fs = require('fs');

const LOOK = 1024;
const text = (b, from, to) => b.toString('latin1', from, to);

/** Something a computer would run: Windows, Linux or Mac. */
function isProgram(b) {
  const four = b.length >= 4 ? b.readUInt32BE(0) : 0;
  if (four === 0x7f454c46) return true; // Linux
  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xcafebabf].includes(four)) return true; // Mac, and Java
  return text(b, 0, 2) === 'MZ' && b.subarray(2, 64).includes(0); // Windows; a text may well begin with these two letters
}

function isPicture(b) {
  const start = text(b, 0, 12);
  return /^(\xff\xd8|\x89PNG\r\n\x1a\n|GIF8[79]a|BM|8BPS|gimp xcf|RIFF[^]{4}WEBP|II[*+]\0|MM\0[*+]|\0\0[\x01\x02]\0|P[1-7]\s|\n[\x00-\x05]\x01)/.test(start)
    || /^(heic|heix|hevc|heim|heis|mif1|mif2|msf1|avif|avis|MiHE|miaf)/.test(text(b, 8, 12)) && text(b, 4, 8) === 'ftyp';
}

const isZip = (b) => text(b, 0, 4) === 'PK\x03\x04';
const isOldOffice = (b) => b.length >= 8 && b.readUInt32BE(0) === 0xd0cf11e0 && b.readUInt32BE(4) === 0xa1b11ae1; // also a new file with a password

const PICTURES = new Set(['jpg', 'jpeg', 'jfif', 'png', 'webp', 'gif', 'bmp', 'ico', 'tif', 'tiff', 'heic', 'heif', 'avif', 'psd', 'psb', 'xcf', 'pcx', 'ppm']); // tga carries no mark
const ZIPPED = new Set(['docx', 'docm', 'dotx', 'odt', 'xlsx', 'xlsm', 'ods', 'pptx', 'pptm', 'ppsx', 'odp', 'key', 'pages', 'numbers', 'xps']);

/** Whether a file may be opened as `ext`. A picture under another picture's name is common and fine. */
function fits(file, ext) {
  const b = Buffer.alloc(LOOK);
  const fd = fs.openSync(file, 'r');
  let n; try { n = fs.readSync(fd, b, 0, LOOK, 0); } finally { fs.closeSync(fd); }
  const head = b.subarray(0, n);
  if (isProgram(head)) return false;
  if (PICTURES.has(ext)) return isPicture(head);
  if (ZIPPED.has(ext)) return isZip(head) || isOldOffice(head);
  if (ext === 'pub') return isOldOffice(head);
  if (ext === 'pdf' || ext === 'ai') return head.includes('%PDF-'); // it may stand a little way in
  if (ext === 'eps') return head.includes('%!') || (n >= 4 && head.readUInt32BE(0) === 0xc5d0d3c6);
  return true; // plain text, older documents and camera files: too many kinds of beginning to judge
}

module.exports = { fits };
