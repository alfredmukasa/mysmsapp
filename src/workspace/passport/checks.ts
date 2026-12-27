/**
 * What a computer can see in a photo without knowing who is in it. These are hints, not a verdict.
 * Light is always compared within the same photo, never with a fixed brightness, so skin of any colour is treated alike.
 */
import { newCanvas, type Box } from '../images';
import type { Face } from './face';
import type { Head } from './frame';

/** One word when it is fine, a sentence when it is not. */
export type Hint = { name: string; fine: boolean; text: string };
const grey = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
const spread = (list: number[]) => { const mean = list.reduce((a, b) => a + b, 0) / (list.length || 1); return { mean, sd: Math.sqrt(list.reduce((a, b) => a + (b - mean) ** 2, 0) / (list.length || 1)) }; };

/** `frame` and `head` in pixels of this canvas. */
export function hintsFor(photo: HTMLCanvasElement, frame: Box, head: Head, white: boolean, /** Where the hair ends, when that is above the head. */ hair = head.top): Hint[] {
  const tall = head.chin - head.top;
  const k = 200 / tall; // the head is always looked at 200 pixels high
  const { canvas, g } = newCanvas(frame.width * k, frame.height * k);
  g.drawImage(photo, frame.x, frame.y, frame.width, frame.height, 0, 0, canvas.width, canvas.height);
  const { data, width } = g.getImageData(0, 0, canvas.width, canvas.height);
  const cx = (head.x - frame.x) * k; const top = (head.top - frame.y) * k;

  // The wall on both sides of the hair, down to the level of the mouth. Above the ears it also reaches in over the head.
  const more = Math.max(0, head.top - hair) * k;
  const strip = (side: number) => {
    const light: number[] = []; const colour: number[] = [];
    for (let y = 3; y < Math.min(canvas.height, top + 150); y += 3) for (let x = 3; x < width - 3; x += 3) {
      if ((x - cx) * side < 0 || Math.hypot((x - cx) / (115 + more), Math.min(0, y - top - 88) / (122 + more)) < 1) continue;
      const i = (y * width + x) * 4; light.push(grey(data, i));
      colour.push(Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]));
    }
    return { ...spread(light), colour: spread(colour).mean, count: light.length };
  };
  const [left, right] = [strip(-1), strip(1)];
  const seen = [left, right].filter((s) => s.count > 20);
  const hints: Hint[] = [];
  if (seen.length) {
    const uneven = seen.some((s) => s.sd > 11) || Math.abs(left.mean - right.mean) > 18 && seen.length > 1;
    const dark = seen.some((s) => s.mean < (white ? 215 : 150) || (white && s.colour > 28));
    hints.push({ name: 'Background', fine: !uneven && !dark, text: uneven ? 'The background is not plain.' : white ? 'The background is not white.' : 'The background is too dark.' });
  }

  // The two halves of the face, inside the oval and away from the hair.
  const face = (side: number) => { const list: number[] = []; for (let y = top + 80; y < top + 165; y += 2) for (let d = 12; d < 58; d += 2) list.push(grey(data, (Math.round(y) * width + Math.round(cx + side * d)) * 4)); return spread(list).mean; };
  const [a, b] = [face(-1), face(1)];
  const lit = Math.abs(a - b) / (Math.max(a, b) + 10) < 0.2;
  hints.push({ name: 'Light', fine: lit, text: 'One side of the face is darker.' });

  const sharp = softness(data, width, Math.round(cx - 58), Math.round(top + 50)) < 0.42;
  hints.push({ name: 'Sharp', fine: sharp, text: 'The face may be blurred.' });
  return hints;
}

/** What the face itself shows. Eyes and mouth are only mentioned when they stand out: faces differ, so it is a question and never a tick. */
export function poseHints(face: Face, others: Face[], frame: Box): Hint[] {
  const straight = Math.abs(face.lean) < 7 && Math.abs(face.side) < 18 && Math.abs(face.nod) < 24;
  const near = others.some(({ box: b }) => b.x < frame.x + frame.width && b.x + b.width > frame.x && b.y < frame.y + frame.height && b.y + b.height > frame.y);
  return [
    { name: 'Straight', fine: straight, text: Math.abs(face.lean) >= 7 ? 'The head leans to one side.' : 'The face is not straight to the camera.' },
    ...(face.shut > 0.6 ? [{ name: 'Eyes', fine: false, text: 'Are both eyes open?' }] : []),
    ...(face.mouth > 0.3 ? [{ name: 'Mouth', fine: false, text: 'Is the mouth closed?' }] : []),
    ...(near ? [{ name: 'Alone', fine: false, text: 'Someone else is in the photo.' }] : []),
  ];
}

/**
 * How little changes when the face is blurred a bit more: near 0 for hard edges, near 1 when it was blurred already.
 * It compares the photo with itself, so it does not matter how much detail or contrast a face has.
 */
function softness(data: Uint8ClampedArray, width: number, left: number, top: number): number {
  const n = 120;
  let now = Float32Array.from({ length: n * n }, (_, i) => grey(data, ((top + Math.floor(i / n)) * width + left + (i % n)) * 4) || 0);
  const edges = (v: Float32Array) => { let sum = 0; for (let y = 8; y < n - 8; y += 1) for (let x = 8; x < n - 8; x += 1) { const i = y * n + x; sum += (v[i + 1] - v[i - 1]) ** 2 + (v[i + n] - v[i - n]) ** 2; } return sum; };
  const blur = (rounds: number) => { for (let round = 0; round < rounds; round += 1) for (const step of [1, n]) now = now.map((v, i) => (v + (now[i - step] ?? v) + (now[i + step] ?? v)) / 3); };
  blur(1); // the grain of a camera is not detail
  const before = edges(now);
  blur(6); // about two pixels
  return edges(now) / (before + 1);
}

/** Where the head probably is, for browsers that cannot run the face finder. It needs a plain background, or the oval starts in the middle. */
export function guessHead(photo: HTMLCanvasElement): Head {
  const w = 160; const h = Math.round((photo.height / photo.width) * w);
  const { g } = newCanvas(w, h);
  g.drawImage(photo, 0, 0, w, h);
  const { data } = g.getImageData(0, 0, w, h);
  const middle: Head = { x: photo.width / 2, top: photo.height * 0.18, chin: photo.height * 0.18 + Math.min(photo.height * 0.45, photo.width * 0.75) };
  const back = [0, 1, 2].map((c) => { const list: number[] = []; for (let y = 1; y < h * 0.12; y += 1) for (const x of [1, 3, 6, w - 7, w - 4, w - 2]) list.push(data[(y * w + x) * 4 + c]); return list.sort((a, b) => a - b)[list.length >> 1]; });
  const rows = Array.from({ length: h }, (_, y) => {
    let [from, to] = [w, -1];
    for (let x = 1; x < w - 1; x += 1) { const i = (y * w + x) * 4; if (Math.hypot(data[i] - back[0], data[i + 1] - back[1], data[i + 2] - back[2]) > 48) { if (x < from) from = x; to = x; } }
    return { from, to, wide: to - from + 1 };
  });
  const top = rows.findIndex((_, y) => [0, 1, 2].every((d) => (rows[y + d]?.wide ?? 0) > w * 0.03));
  if (top < 1) return middle;
  // From the top the head gets wider, then narrower at the neck.
  let widest = 0; let neck = -1;
  for (let y = top; y < h; y += 1) {
    if (rows[y].wide > widest && neck < 0) widest = rows[y].wide;
    if (rows[y].wide < widest * 0.72 && y - top > widest * 0.6) { neck = y; break; }
    if (y - top > widest * 2.2) break;
  }
  if (widest < w * 0.08 || widest > w * 0.85 || neck < 0) return middle;
  const k = photo.width / w;
  const core = rows.slice(top, neck).filter((r) => r.wide > widest * 0.8);
  const x = core.reduce((n, r) => n + (r.from + r.to) / 2, 0) / core.length;
  return { x: x * k, top: top * k, chin: Math.min(h - 1, Math.max(Math.min(neck, top + widest * 1.45), top + widest * 1.3)) * k };
}
