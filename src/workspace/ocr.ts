/** Reads the words in a picture. It runs from this site's own files, never from another server. */
import ocrWorker from 'tesseract.js/dist/worker.min.js?url';
import ocrCore from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import ocrCorePlain from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';

/** A tiny program that only browsers with the faster (SIMD) instructions accept. */
const hasSimd = () => WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));

type Reader = Awaited<ReturnType<(typeof import('tesseract.js'))['createWorker']>>;
async function startReader(onProgress?: (share: number) => void): Promise<Reader> {
  const { createWorker } = await import('tesseract.js');
  return createWorker('eng', 1, {
    workerPath: ocrWorker,
    workerBlobURL: false,
    corePath: hasSimd() ? ocrCore : ocrCorePlain,
    langPath: `${import.meta.env.BASE_URL}ocr`, // see vite.config.ts
    logger: (m) => { if (m.status === 'recognizing text') onProgress?.(m.progress); },
  });
}

/** Reads several pictures in turn with one helper, which is much quicker than starting it each time. */
export async function readWords(count: number, picture: (i: number) => Promise<HTMLCanvasElement>, onProgress?: (pct: number) => void): Promise<string[]> {
  let now = 0;
  const worker = await startReader((share) => onProgress?.(Math.round(((now + share) / count) * 100)));
  try {
    const texts: string[] = [];
    for (; now < count; now += 1) texts.push((await worker.recognize(await picture(now))).data.text.trim());
    return texts;
  } finally {
    await worker.terminate();
  }
}

export type Spot = { text: string; x0: number; y0: number; x1: number; y1: number; base: number; size: number; /** How sure the reader is, out of 100. */ sure: number };
/** Words with their places. The helper starts with the first picture and has to be closed. */
export function placeReader() {
  let worker: Promise<Reader> | undefined;
  return {
    async read(picture: HTMLCanvasElement): Promise<Spot[]> {
      worker ??= startReader();
      const { data } = await (await worker).recognize(picture);
      return data.lines.flatMap((l) => {
        // A line of its own height; letters without tails say less about it.
        const size = Math.max(6, (l.rowAttributes?.row_height || l.bbox.y1 - l.bbox.y0) * 0.92); const { baseline: b } = l;
        const slope = b && b.x1 !== b.x0 ? (b.y1 - b.y0) / (b.x1 - b.x0) : 0;
        return l.words.filter((w) => w.text.trim() && /[\p{L}\p{N}\p{P}\p{S}]/u.test(w.text)).map((w) => ({ text: w.text.trim(), ...w.bbox, base: b ? b.y0 + slope * ((w.bbox.x0 + w.bbox.x1) / 2 - b.x0) : l.bbox.y1, size, sure: w.confidence }));
      });
    },
    async close() { if (worker) await (await worker.catch(() => null))?.terminate(); },
  };
}
