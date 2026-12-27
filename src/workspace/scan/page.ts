/** From a photo of a page to a flat, clean page: find its corners, pull it straight, and even out the light. */
import { canvasToBlob, loadBitmap, newCanvas, posed } from '../images';
import { PDFDocument } from 'pdf-lib';

export type Point = { x: number; y: number };
/** Top left, top right, bottom right, bottom left, in pixels of the photo once it is turned. */
export type Corners = [Point, Point, Point, Point];
/** What is set for one photo. Without corners the whole photo is the page. */
export type Marks = { corners: Corners | null; turn: number };
/** What is chosen for all the pages together. */
export type Finish = { look: 'clean' | 'grey' | 'ink' | 'photo'; paper: 'auto' | 'a4' | 'letter'; as: 'pdf' | 'jpg' };
const PAPER = { a4: [595.28, 841.89], letter: [612, 792] } as const;
const MOST = 3000; // pixels on the long side: about 250 for each inch of an A4 page

export const wholePage = (w: number, h: number): Corners => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const area = (c: Corners) => Math.abs(c.reduce((n, p, i) => { const q = c[(i + 1) % 4]; return n + p.x * q.y - q.x * p.y; }, 0)) / 2;
/** Corners that cross over each other, or lie on one line, do not make a page. */
export const isPage = (c: Corners) => c.every((p, i) => cross(p, c[(i + 1) % 4], c[(i + 2) % 4]) > 0);

/* ---- finding the corners ---- */

/** Works when the page is lighter than what it lies on. When that is not clear, it returns nothing and the whole photo is used. */
export function findCorners(photo: HTMLCanvasElement): Corners | null {
  const k = 240 / Math.max(photo.width, photo.height);
  const [w, h] = [Math.round(photo.width * k), Math.round(photo.height * k)];
  const { g } = newCanvas(w, h);
  g.filter = 'blur(1px)';
  g.drawImage(photo, 0, 0, w, h);
  const { data } = g.getImageData(0, 0, w, h);
  const light = new Uint8Array(w * h);
  const count = new Array<number>(256).fill(0);
  for (let i = 0; i < light.length; i += 1) {
    // Paper is light in every colour, so the darkest of the three tells it from a wooden table.
    light[i] = Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]); count[light[i]] += 1;
  }
  // The brightness that splits the photo best into light and dark (Otsu).
  const sum = count.reduce((n, c, v) => n + c * v, 0);
  let [below, belowSum, best, cut] = [0, 0, 0, 128];
  for (let v = 0; v < 256; v += 1) {
    below += count[v]; belowSum += v * count[v];
    const above = light.length - below;
    if (!below || !above) continue;
    const between = below * above * (belowSum / below - (sum - belowSum) / above) ** 2;
    if (between > best) { best = between; cut = v; }
  }
  // A shadow can hide a part of the page, so darker limits are tried as well. The largest page that is found counts.
  let found: { corners: Corners; size: number } | null = null;
  for (let by = 30; by >= -75; by -= 15) {
    const next = cut + by > 20 && cut + by < 250 ? pageAt(light, w, h, cut + by) : null;
    if (next && (!found || next.size > found.size)) found = next;
  }
  return found && sharpen(photo, found.corners.map((p) => ({ x: Math.min(photo.width, p.x / k), y: Math.min(photo.height, p.y / k) })) as Corners);
}

/** Moves every side to where light turns into dark, so no strip of the table is left around the page. */
function sharpen(photo: HTMLCanvasElement, c: Corners): Corners {
  const k = Math.min(1, 900 / Math.max(photo.width, photo.height));
  const { canvas, g } = newCanvas(photo.width * k, photo.height * k);
  g.drawImage(photo, 0, 0, canvas.width, canvas.height);
  const { data, width, height } = g.getImageData(0, 0, canvas.width, canvas.height);
  const at = (x: number, y: number) => { const i = (Math.min(height - 1, Math.max(0, Math.round(y))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))) * 4; return Math.min(data[i], data[i + 1], data[i + 2]); };
  const small = c.map((p) => ({ x: p.x * k, y: p.y * k }));
  const reach = 10;
  // Each side as a point and a direction.
  const sides = small.map((a, i) => {
    const b = small[(i + 1) % 4]; const long = apart(a, b);
    const [dx, dy] = [(b.x - a.x) / long, (b.y - a.y) / long]; const [nx, ny] = [-dy, dx]; // towards the page
    let spots: Array<[number, number]> = [];
    for (let s = 0.08; s <= 0.92; s += 0.03) {
      const [x, y] = [a.x + dx * long * s, a.y + dy * long * s];
      let [most, where] = [24, NaN];
      for (let off = -reach; off <= reach; off += 1) {
        const [px, py] = [x + nx * off, y + ny * off];
        if (px < 2 || py < 2 || px > width - 3 || py > height - 3) continue;
        const step = [1, 2, 3].reduce((n, d) => n + at(px + nx * d, py + ny * d) - at(px - nx * d, py - ny * d), 0) / 3;
        if (step > most) { most = step; where = off; }
      }
      if (!Number.isNaN(where)) spots.push([long * s, where]);
    }
    let [tilt, shift] = [0, 0];
    for (let round = 0; round < 3 && spots.length >= 8; round += 1) {
      const n = spots.length; const mx = spots.reduce((v, p) => v + p[0], 0) / n; const my = spots.reduce((v, p) => v + p[1], 0) / n;
      tilt = spots.reduce((v, p) => v + (p[0] - mx) * (p[1] - my), 0) / spots.reduce((v, p) => v + (p[0] - mx) ** 2, 0); shift = my - tilt * mx;
      spots = spots.filter((p) => Math.abs(p[1] - tilt * p[0] - shift) < [4, 2, 1.5][round]); // a stain or a finger is not the edge
    }
    if (spots.length < 8) [tilt, shift] = [0, 0]; else shift += 0.8; // just inside
    return { x: a.x + nx * shift, y: a.y + ny * shift, dx: dx + nx * tilt, dy: dy + ny * tilt };
  });
  const next = sides.map((s, i) => {
    const r = sides[(i + 3) % 4]; const turn = r.dx * s.dy - r.dy * s.dx;
    const t = ((s.x - r.x) * s.dy - (s.y - r.y) * s.dx) / turn;
    return { x: Math.min(photo.width, Math.max(0, (r.x + r.dx * t) / k)), y: Math.min(photo.height, Math.max(0, (r.y + r.dy * t) / k)) };
  }) as Corners;
  const far = 0.05 * Math.max(photo.width, photo.height);
  return isPage(next) && next.every((p, i) => apart(p, c[i]) < far) ? next : c;
}

/** The largest area lighter than `cut`, when it has the shape of a page. */
function pageAt(light: Uint8Array, w: number, h: number, cut: number): { corners: Corners; size: number } | null {
  const seen = new Uint8Array(light.length);
  let page: number[] = [];
  for (let from = 0; from < light.length; from += 1) {
    if (seen[from] || light[from] <= cut) continue;
    const found = [from]; seen[from] = 1;
    for (let at = 0; at < found.length; at += 1) {
      const p = found[at]; const x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < light.length && !seen[q] && light[q] > cut) { seen[q] = 1; found.push(q); }
    }
    if (found.length > page.length) page = found;
  }
  if (page.length < light.length * 0.12) return null;
  const furthest = (score: (x: number, y: number) => number) => { let [top, at] = [-Infinity, 0]; for (const p of page) { const s = score(p % w, Math.floor(p / w)); if (s > top) { top = s; at = p; } } return { x: at % w, y: Math.floor(at / w) }; };
  const c: Corners = [furthest((x, y) => -x - y), furthest((x, y) => x - y), furthest((x, y) => x + y), furthest((x, y) => y - x)];
  c[1].x += 1; c[2].x += 1; c[2].y += 1; c[3].y += 1; // the outer side of the last pixel
  const size = area(c);
  if (!isPage(c) || size > w * h * 0.97 || Math.min(...c.map((p, i) => apart(p, c[(i + 1) % 4]))) < 24) return null;
  // Mostly filled, with almost nothing sticking out.
  const inside = page.filter((p) => c.every((a, i) => cross(a, c[(i + 1) % 4], { x: (p % w) + 0.5, y: Math.floor(p / w) + 0.5 }) > -w)).length;
  return inside > size * 0.75 && inside > page.length * 0.93 ? { corners: c, size } : null;
}

/* ---- pulling it straight ---- */

/** Width for each unit of height of the page itself, although the photo was taken at an angle. */
export function shapeOfPage(c: Corners, w: number, h: number): number {
  const plain = (apart(c[0], c[1]) + apart(c[3], c[2])) / (apart(c[0], c[3]) + apart(c[1], c[2]));
  // Zhang and He, “Whiteboard scanning and image enhancement”: the lens is taken to look at the middle of the photo.
  const [m1, m2, m4, m3] = c.map((p) => [p.x - w / 2, p.y - h / 2, 1]);
  const x = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const k2 = dot(x(m1, m4), m3) / dot(x(m2, m4), m3);
  const k3 = dot(x(m1, m4), m2) / dot(x(m3, m4), m2);
  const n2 = m2.map((v, i) => k2 * v - m1[i]); const n3 = m3.map((v, i) => k3 * v - m1[i]);
  // How strongly the lens zooms shows only in a photo taken well from the side. Otherwise an ordinary phone is assumed.
  const side = Math.max(w, h);
  const own = Math.min(Math.abs(n2[2]), Math.abs(n3[2])) > 0.12 ? -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]) : 0;
  const f2 = own > (0.5 * side) ** 2 && own < (2.5 * side) ** 2 ? own : (0.75 * side) ** 2;
  const long = (n: number[]) => (n[0] ** 2 + n[1] ** 2) / f2 + n[2] ** 2;
  const seen = Math.sqrt(long(n2) / long(n3));
  return seen > plain * 0.6 && seen < plain * 1.67 ? seen : plain;
}

/** The eight numbers that take a point of the flat page back to the photo. */
function wayBack(c: Corners, w: number, h: number): number[] {
  const flat = wholePage(w, h);
  const rows = flat.flatMap(({ x, y }, i) => [[x, y, 1, 0, 0, 0, -c[i].x * x, -c[i].x * y, c[i].x], [0, 0, 0, x, y, 1, -c[i].y * x, -c[i].y * y, c[i].y]]);
  for (let i = 0; i < 8; i += 1) {
    const lead = rows.slice(i).reduce((top, r, n) => (Math.abs(r[i]) > Math.abs(rows[top][i]) ? i + n : top), i);
    [rows[i], rows[lead]] = [rows[lead], rows[i]];
    for (let r = 0; r < 8; r += 1) if (r !== i) { const by = rows[r][i] / rows[i][i]; for (let n = i; n < 9; n += 1) rows[r][n] -= by * rows[i][n]; }
  }
  return rows.map((r, i) => r[8] / r[i]);
}

const breathe = () => new Promise<void>((go) => { setTimeout(go); });

async function flatten(photo: HTMLCanvasElement, c: Corners, width: number, height: number): Promise<ImageData> {
  const from = photo.getContext('2d')!.getImageData(0, 0, photo.width, photo.height).data;
  const to = new ImageData(width, height);
  const [a, b, d, e, f, k, p, q] = wayBack(c, width, height);
  const [right, bottom, row] = [photo.width - 1, photo.height - 1, photo.width * 4];
  const out = to.data;
  for (let y = 0, at = 0; y < height; y += 1) {
    if (y % 200 === 199) await breathe(); // so the page does not freeze
    for (let x = 0; x < width; x += 1, at += 4) {
      const z = p * (x + 0.5) + q * (y + 0.5) + 1;
      const u = Math.min(right, Math.max(0, (a * (x + 0.5) + b * (y + 0.5) + d) / z - 0.5));
      const v = Math.min(bottom, Math.max(0, (e * (x + 0.5) + f * (y + 0.5) + k) / z - 0.5));
      const u0 = Math.floor(u); const v0 = Math.floor(v); const fu = u - u0; const fv = v - v0;
      const i = v0 * row + u0 * 4; const j = u0 < right ? 4 : 0; const down = v0 < bottom ? row : 0;
      for (let n = i; n < i + 3; n += 1) out[at + n - i] = (from[n] * (1 - fu) + from[n + j] * fu) * (1 - fv) + (from[n + down] * (1 - fu) + from[n + down + j] * fu) * fv;
      out[at + 3] = 255;
    }
  }
  return to;
}

/* ---- the light ---- */

/** Makes the paper white and takes away shadows, by comparing every spot with the paper around it. */
async function clean(page: ImageData, look: Exclude<Finish['look'], 'photo'>) {
  const { data, width, height } = page;
  const cell = Math.max(8, Math.round(Math.max(width, height) / 48));
  const [cols, rows] = [Math.ceil(width / cell), Math.ceil(height / cell)];
  const paper = [0, 1, 2].map((n) => {
    const grid = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
      const list: number[] = [];
      for (let y = r * cell; y < Math.min(height, (r + 1) * cell); y += 3) for (let x = c * cell; x < Math.min(width, (c + 1) * cell); x += 3) list.push(data[(y * width + x) * 4 + n]);
      grid[r * cols + c] = list.sort((a, b) => a - b)[Math.floor(list.length * 0.85)] ?? 255;
    }
    const near = (from: Float32Array, by: number, join: (list: number[]) => number) => from.map((_, i) => {
      const list: number[] = [];
      for (let y = Math.max(0, Math.floor(i / cols) - by); y <= Math.min(rows - 1, Math.floor(i / cols) + by); y += 1) for (let x = Math.max(0, (i % cols) - by); x <= Math.min(cols - 1, (i % cols) + by); x += 1) list.push(from[y * cols + x]);
      return join(list);
    });
    // The lightest spots nearby are paper, even where a cell is full of ink. Taking the darkest of those puts the edge of a shadow back where it was.
    const lit = near(near(near(grid, 2, (l) => Math.max(...l)), 2, (l) => Math.min(...l)), 1, (l) => l.reduce((a, b) => a + b, 0) / l.length);
    const white = [...lit].sort((a, b) => a - b)[Math.floor(lit.length * 0.9)];
    return lit.map((v) => Math.max(v, white * 0.42, 40)); // a large dark picture is not a shadow
  });
  const ramp = (v: number, low: number, high: number) => 255 * Math.min(1, Math.max(0, (v - low) / (high - low)));
  const now = [0, 0, 0];
  for (let y = 0, at = 0; y < height; y += 1) {
    if (y % 200 === 199) await breathe();
    const gy = Math.min(rows - 1, Math.max(0, (y + 0.5) / cell - 0.5)); const top = Math.floor(gy); const fy = gy - top;
    const up = top * cols; const low = Math.min(rows - 1, top + 1) * cols;
    for (let x = 0; x < width; x += 1, at += 4) {
      const gx = Math.min(cols - 1, Math.max(0, (x + 0.5) / cell - 0.5)); const c0 = Math.floor(gx); const c1 = Math.min(cols - 1, c0 + 1); const fx = gx - c0;
      for (let n = 0; n < 3; n += 1) {
        const p = paper[n];
        now[n] = data[at + n] / ((p[up + c0] * (1 - fx) + p[up + c1] * fx) * (1 - fy) + (p[low + c0] * (1 - fx) + p[low + c1] * fx) * fy);
      }
      if (look === 'clean') { for (let n = 0; n < 3; n += 1) data[at + n] = ramp(now[n], 0.04, 0.94); continue; }
      const grey = 0.299 * now[0] + 0.587 * now[1] + 0.114 * now[2];
      data[at] = look === 'grey' ? ramp(grey, 0.04, 0.94) : ramp(grey, 0.62, 0.8);
      data[at + 1] = data[at]; data[at + 2] = data[at];
    }
  }
}

/* ---- all together ---- */

/** A flat page from a photo that is already turned the right way up. `most` is the longest side in pixels. */
export async function flatPage(photo: HTMLCanvasElement, corners: Corners, o: Pick<Finish, 'look' | 'paper'>, most = MOST): Promise<HTMLCanvasElement> {
  let shape = shapeOfPage(corners, photo.width, photo.height);
  if (o.paper !== 'auto') {
    const [short, long] = PAPER[o.paper];
    const want = shape > 1 ? long / short : short / long;
    if (Math.abs(shape / want - 1) < 0.12) shape = want; // it is that paper, so give it exactly that shape
  }
  const across = Math.max(apart(corners[0], corners[1]), apart(corners[3], corners[2]));
  const along = Math.max(apart(corners[0], corners[3]), apart(corners[1], corners[2]));
  const height = Math.min(Math.max(along, across / shape), most, most / shape);
  const [w, h] = [Math.max(1, Math.round(height * shape)), Math.max(1, Math.round(height))];
  const page = await flatten(photo, corners, w, h);
  if (o.look !== 'photo') await clean(page, o.look);
  const { canvas, g } = newCanvas(w, h);
  g.putImageData(page, 0, 0);
  return canvas;
}

export async function scanPage(file: File, marks: Marks, o: Finish): Promise<HTMLCanvasElement> {
  const bitmap = await loadBitmap(file);
  // More than this adds nothing to the page, and large photos would fill the memory of a phone.
  const k = Math.min(1, 4200 / Math.max(bitmap.width, bitmap.height));
  let source: ImageBitmap | HTMLCanvasElement = bitmap;
  if (k < 1) { const { canvas, g } = newCanvas(bitmap.width * k, bitmap.height * k); g.drawImage(bitmap, 0, 0, canvas.width, canvas.height); source = canvas; }
  const photo = posed(source, { turn: marks.turn });
  bitmap.close();
  const corners = marks.corners?.map((p) => ({ x: p.x * k, y: p.y * k })) as Corners | undefined;
  return flatPage(photo, corners ?? wholePage(photo.width, photo.height), o);
}

/** One page in a PDF for each photo. */
export async function scansToPdf(list: Array<Marks & { file: File }>, o: Finish, onProgress?: (pct: number) => void): Promise<Blob> {
  const doc = await PDFDocument.create();
  for (const [n, one] of list.entries()) {
    const canvas = await scanPage(one.file, one, o);
    const image = await doc.embedJpg(await (await canvasToBlob(canvas, 'image/jpeg', 0.85)).arrayBuffer());
    const wide = canvas.width > canvas.height;
    const [short, long] = PAPER[o.paper === 'auto' ? 'a4' : o.paper];
    const [pw, ph] = wide ? [long, short] : [short, long];
    const fit = Math.min(pw / canvas.width, ph / canvas.height);
    const [w, h] = [canvas.width * fit, canvas.height * fit];
    // On its own, the page is as large as the scan. With a paper size, the scan lies in the middle of the paper.
    if (o.paper === 'auto') doc.addPage([w, h]).drawImage(image, { x: 0, y: 0, width: w, height: h });
    else doc.addPage([pw, ph]).drawImage(image, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    onProgress?.(Math.round(((n + 1) / list.length) * 95));
  }
  return new Blob([await doc.save()], { type: 'application/pdf' });
}
