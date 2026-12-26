const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { zipTotals, epsBox } = require('../lib/archive');

const tmp = (name, data) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'arch-')), name); fs.writeFileSync(f, data); return f; };

test('zipTotals reads a real Office file as a finite, sane archive', () => {
  const t = zipTotals(path.join(__dirname, 'fixtures', 'office.docx'));
  assert.ok(t && t.entries > 0, 'has entries');
  assert.ok(t.uncompressed > 0 && Number.isFinite(t.uncompressed));
  assert.ok(t.uncompressed >= t.compressed, 'uncompressed is at least compressed');
});

test('zipTotals returns null for a file that is not a readable ZIP', () => {
  assert.equal(zipTotals(tmp('a.bin', Buffer.from('not a zip at all'))), null);
  // ZIP local-file magic followed by junk: no valid central directory → unreadable → null (callers fail closed).
  assert.equal(zipTotals(tmp('b.docx', Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(300, 7)]))), null);
  assert.equal(zipTotals(tmp('missing.docx', Buffer.alloc(0))), null);
});

test('epsBox reads a BoundingBox, and gives null when there is none to trust', () => {
  assert.deepEqual(epsBox(tmp('a.eps', '%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 400 300\nshowpage\n')), { w: 400, h: 300 });
  assert.deepEqual(epsBox(tmp('neg.eps', '%%BoundingBox: 10 10 410 310')), { w: 400, h: 300 });
  assert.equal(epsBox(tmp('none.eps', '%!PS no box here\n{ } loop')), null);
  assert.equal(epsBox(tmp('atend.eps', '%%BoundingBox: (atend)\nshowpage')), null);
  assert.equal(epsBox(tmp('zero.eps', '%%BoundingBox: 5 5 5 5')), null);
});
