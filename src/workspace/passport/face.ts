/**
 * Finds the faces in a photo, on the person's own device. It knows where a face is, never whose it is.
 * MediaPipe stays at 0.10.35 on purpose: later versions report their use to Google and cannot be told not to.
 */
import type { FaceLandmarker } from '@mediapipe/tasks-vision';
import loader from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import binary from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import { newCanvas, posed, type Box } from '../images';
import model from './face_landmarker.task?url';

/** In pixels of the canvas it was found in. */
export type Face = {
  /** The middle of the face, and the tip of the chin. */
  x: number; chin: number;
  /** The top of the head, and of the hair when it can be told from the wall. */
  crown: number; hair: number;
  box: Box;
  /** In degrees: leaning to a shoulder, looking to a side, looking up or down. */
  lean: number; side: number; nod: number;
  /** From 0 to 1. */
  shut: number; mouth: number;
};
export type Found = { faces: Face[]; /** Quarters to turn the photo so that the face is upright. */ turn: number };

let ready: Promise<FaceLandmarker> | undefined;
const finder = () => (ready ??= (async () => {
  const { FaceLandmarker: Finder } = await import('@mediapipe/tasks-vision');
  // It writes its “INFO” lines as errors. The real errors stay.
  Object.assign(self, { Module: { printErr: (line: string) => { if (!/^INFO:/.test(line)) console.error(line); } } });
  return Finder.createFromOptions({ wasmLoaderPath: loader, wasmBinaryPath: binary }, {
    baseOptions: { modelAssetPath: model, delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: 4, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
  });
})().catch((e) => { ready = undefined; throw e; }));

type Spot = { x: number; y: number };
const DEG = 180 / Math.PI;
/** Points of the face mesh. */
const [FOREHEAD, CHIN, LEFT, RIGHT, EYE_L, EYE_R] = [10, 152, 234, 454, 33, 263];

function look(tool: FaceLandmarker, photo: HTMLCanvasElement, part: Box): Array<Face & { forehead: number }> {
  // A little room around the photo: a face that touches the edge is missed otherwise.
  const pad = Math.round(Math.max(part.width, part.height) * 0.12);
  const k = Math.min(1, 900 / Math.max(part.width, part.height));
  const { canvas, g } = newCanvas((part.width + pad * 2) * k, (part.height + pad * 2) * k);
  g.fillStyle = '#808080'; g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(photo, part.x, part.y, part.width, part.height, pad * k, pad * k, part.width * k, part.height * k);
  const seen = tool.detect(canvas);
  return seen.faceLandmarks.map((points, n) => {
    const at = (i: number): Spot => ({ x: (points[i].x * canvas.width) / k - pad + part.x, y: (points[i].y * canvas.height) / k - pad + part.y });
    const all = points.map((_, i) => at(i));
    const [left, right, top, low] = [Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x)), Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y))];
    const shape = (name: string) => seen.faceBlendshapes[n]?.categories.find((c) => c.categoryName === name)?.score ?? 0;
    const m = seen.facialTransformationMatrixes[n]?.data;
    const [a, b] = [at(EYE_L), at(EYE_R)];
    return {
      x: (at(LEFT).x + at(RIGHT).x) / 2, chin: at(CHIN).y, crown: 0, hair: 0, forehead: at(FOREHEAD).y,
      box: { x: left, y: top, width: right - left, height: low - top },
      lean: Math.atan2(b.y - a.y, b.x - a.x) * DEG,
      side: m ? Math.atan2(m[8], m[10]) * DEG : 0, nod: m ? Math.asin(Math.max(-1, Math.min(1, -m[9]))) * DEG : 0,
      shut: Math.min(shape('eyeBlinkLeft'), shape('eyeBlinkRight')), mouth: shape('jawOpen'),
    };
  });
}

/** The first row above the forehead where only the wall is left, or null when the wall is not plain enough to tell. */
function hairTop(photo: HTMLCanvasElement, face: Face & { forehead: number }): number | null {
  const tall = face.chin - face.forehead;
  const k = 90 / tall;
  const over = Math.min(face.forehead, tall * 1.6);
  const [start, end] = [Math.max(0, face.x - tall * 1.15), Math.min(photo.width, face.x + tall * 1.15)];
  const { canvas, g } = newCanvas((end - start) * k, over * k);
  if (canvas.height < 8 || canvas.width < 70) return null;
  g.drawImage(photo, start, face.forehead - over, end - start, over, 0, 0, canvas.width, canvas.height);
  const { data, width: w, height: h } = g.getImageData(0, 0, canvas.width, canvas.height);
  const px = (x: number, y: number) => { const i = (y * w + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
  const wall: number[][] = [];
  for (let y = 0; y < h; y += 1) for (const x of [2, 5, 8, w - 9, w - 6, w - 3]) wall.push(px(x, y));
  const mid = [0, 1, 2].map((c) => wall.map((p) => p[c]).sort((a, b) => a - b)[wall.length >> 1]);
  const off = (c: number[]) => Math.hypot(c[0] - mid[0], c[1] - mid[1], c[2] - mid[2]);
  if (wall.filter((c) => off(c) > 40).length > wall.length * 0.25) return null;
  const middle = Math.round((face.x - start) * k);
  const [from, to] = [Math.max(0, middle - 24), Math.min(w, middle + 24)];
  const bare = (y: number) => { let n = 0; for (let x = from; x < to; x += 1) if (off(px(x, y)) > 34) n += 1; return n < 4; };
  for (let y = h - 1; y >= 2; y -= 1) if (bare(y) && bare(y - 1) && bare(y - 2)) return face.forehead - over + (y + 1) / k;
  return null;
}

/** A guess from how heads are built, made exact where the hair ends against a plain wall. */
function withTop(photo: HTMLCanvasElement, face: Face & { forehead: number }): Face {
  const tall = face.chin - face.forehead;
  const guess = face.forehead - tall * 0.28;
  const seen = hairTop(photo, face);
  const hair = seen !== null && seen < face.forehead - tall * 0.08 ? seen : guess;
  // High hair, a turban or a scarf ends above the head itself.
  const crown = Math.min(Math.max(hair, guess - tall * 0.08), guess + tall * 0.13);
  return { ...face, crown: Math.max(0, crown), hair: Math.max(0, hair) };
}

/** The largest face first. Parts of the photo are tried as well, for someone far away, and with `turns` also the photo on its side. */
export async function findFaces(photo: HTMLCanvasElement, turns = true): Promise<Found> {
  const tool = await finder();
  const { width: w, height: h } = photo;
  const whole = { x: 0, y: 0, width: w, height: h };
  const best = (list: Array<Face & { forehead: number }>, from: HTMLCanvasElement, turn: number): Found => ({ turn, faces: list.sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height).map((f) => withTop(from, f)) });

  const first = look(tool, photo, whole);
  if (first.length) {
    const quarter = Math.round(first[0].lean / 90);
    if (!quarter) return best(first, photo, 0);
    if (!turns) return { faces: [], turn: 0 };
    const turn = ((4 - quarter) % 4) * 90;
    const upright = posed(photo, { turn });
    const again = look(tool, upright, { ...whole, width: upright.width, height: upright.height });
    return again.length ? best(again, upright, turn) : best(first, photo, 0);
  }
  for (const size of [0.62, 0.4]) for (const y of [0, 0.5, 1]) for (const x of [0.5, 0, 1]) {
    const [width, height] = [w * size, h * size];
    const faces = look(tool, photo, { x: (w - width) * x, y: (h - height) * y, width, height });
    if (faces.length) return best(faces, photo, 0);
  }
  for (const turn of turns ? [90, 270, 180] : []) {
    const turned = posed(photo, { turn });
    const faces = look(tool, turned, { x: 0, y: 0, width: turned.width, height: turned.height });
    if (faces.length && Math.abs(faces[0].lean) < 45) return best(faces, turned, turn);
  }
  return { faces: [], turn: 0 };
}
