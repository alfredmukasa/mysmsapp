/** Reads the words in a picture. It runs from this site's own files, never from another server. */
import ocrWorker from 'tesseract.js/dist/worker.min.js?url';
import ocrCore from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import ocrCorePlain from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';

/** A tiny program that only browsers with the faster (SIMD) instructions accept. */
const hasSimd = () => WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));

/** Reads several pictures in turn with one helper, which is much quicker than starting it each time. */
export async function readWords(count: number, picture: (i: number) => Promise<HTMLCanvasElement>, onProgress?: (pct: number) => void): Promise<string[]> {
  const { createWorker } = await import('tesseract.js');
  let now = 0;
  const worker = await createWorker('eng', 1, {
    workerPath: ocrWorker,
    workerBlobURL: false,
    corePath: hasSimd() ? ocrCore : ocrCorePlain,
    langPath: `${import.meta.env.BASE_URL}ocr`, // see vite.config.ts
    logger: (m) => { if (m.status === 'recognizing text') onProgress?.(Math.round(((now + m.progress) / count) * 100)); },
  });
  try {
    const texts: string[] = [];
    for (; now < count; now += 1) texts.push((await worker.recognize(await picture(now))).data.text.trim());
    return texts;
  } finally {
    await worker.terminate();
  }
}
