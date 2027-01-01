/** Compares two pictures of a page, part by part, the way an eye would: soft edges and a shift of a dot don't count. */
import type { Box } from './inspect';

/** How large a page is drawn to be compared. */
export const LOOK = 960;
const CELL = 12; const LONG = 480; const MOST = 20;

/** Where they differ, in shares of the page. */
export function unlike(one: HTMLCanvasElement | ImageBitmap, two: HTMLCanvasElement | ImageBitmap): Box[] {
  const small = LONG / Math.max(one.width, one.height); const [w, h] = [Math.max(1, Math.round(one.width * small)), Math.max(1, Math.round(one.height * small))];
  const read = (c: HTMLCanvasElement | ImageBitmap) => {
    const s = Object.assign(document.createElement('canvas'), { width: w, height: h }); const g = s.getContext('2d', { willReadFrequently: true })!; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, w, h);
    return soft(g.getImageData(0, 0, w, h).data, w, h);
  };
  const [x, y] = [read(one), read(two)]; const [cols, rows] = [Math.ceil(w / CELL), Math.ceil(h / CELL)]; const off = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    let sum = 0; let n = 0;
    for (let j = r * CELL; j < Math.min(h, (r + 1) * CELL); j += 1) for (let i = c * CELL; i < Math.min(w, (c + 1) * CELL); i += 1) { const k = (j * w + i) * 3; sum += Math.max(Math.abs(x[k] - y[k]), Math.abs(x[k + 1] - y[k + 1]), Math.abs(x[k + 2] - y[k + 2])); n += 1; }
    if (sum / n > MOST) off[r * cols + c] = 1;
  }
  // Neighbouring parts become one box.
  const out: Box[] = [];
  for (let at = 0; at < off.length; at += 1) {
    if (!off[at]) continue; const todo = [at]; off[at] = 0; let [x0, x1, y0, y1] = [cols, 0, rows, 0];
    while (todo.length) {
      const k = todo.pop()!; const [c, r] = [k % cols, Math.floor(k / cols)]; x0 = Math.min(x0, c); x1 = Math.max(x1, c + 1); y0 = Math.min(y0, r); y1 = Math.max(y1, r + 1);
      for (const [i, j] of [[c - 1, r], [c + 1, r], [c, r - 1], [c, r + 1]]) if (i >= 0 && i < cols && j >= 0 && j < rows && off[j * cols + i]) { off[j * cols + i] = 0; todo.push(j * cols + i); }
    }
    out.push({ x0: x0 / cols, x1: Math.min(1, x1 / cols), y0: y0 / rows, y1: Math.min(1, y1 / rows) });
  }
  return out;
}

/** Each dot becomes the middle of itself and its neighbours. Done by hand, because Safari has no blur for canvases. */
function soft(p: Uint8ClampedArray, w: number, h: number): Float32Array {
  const a = new Float32Array(w * h * 3); const b = new Float32Array(w * h * 3); const at = (v: number, most: number) => Math.min(most - 1, Math.max(0, v));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < 3; c += 1) { let s = 0; for (let d = -2; d <= 2; d += 1) s += p[(y * w + at(x + d, w)) * 4 + c]; a[(y * w + x) * 3 + c] = s / 5; }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) for (let c = 0; c < 3; c += 1) { let s = 0; for (let d = -2; d <= 2; d += 1) s += a[(at(y + d, h) * w + x) * 3 + c]; b[(y * w + x) * 3 + c] = s / 5; }
  return b;
}
