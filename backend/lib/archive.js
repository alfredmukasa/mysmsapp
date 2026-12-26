/** Read a ZIP's central directory (Office files are ZIPs) to see how much it expands when opened,
 *  so a small file cannot blow memory up on the server. Returns totals, or null if not a plain ZIP. */
const fs = require('fs');

function zipTotals(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return null; }
  // End of Central Directory record: scan back for its signature (PK\x05\x06).
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i >= buf.length - 22 - 65536; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  if (off === 0xffffffff) return { entries: count, uncompressed: Infinity, compressed: Infinity }; // zip64: treat as oversized
  let uncompressed = 0;
  let compressed = 0;
  for (let i = 0; i < count; i += 1) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) return null; // central header (PK\x01\x02)
    const c = buf.readUInt32LE(off + 20);
    const u = buf.readUInt32LE(off + 24);
    if (c === 0xffffffff || u === 0xffffffff) return { entries: count, uncompressed: Infinity, compressed: Infinity };
    compressed += c; uncompressed += u;
    off += 46 + buf.readUInt16LE(off + 28) + buf.readUInt16LE(off + 30) + buf.readUInt16LE(off + 32);
  }
  return { entries: count, uncompressed, compressed };
}

/** The bounding box of an EPS, in points, from its header (or null). Used to keep the raster bounded. */
function epsBox(file) {
  let head = '';
  try { const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(65536); const n = fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); head = b.slice(0, n).toString('latin1'); } catch { return null; }
  const m = /%%BoundingBox:\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/.exec(head);
  if (!m) return null;
  const w = Math.abs(Number(m[3]) - Number(m[1]));
  const h = Math.abs(Number(m[4]) - Number(m[2]));
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { w, h } : null;
}

module.exports = { zipTotals, epsBox };
