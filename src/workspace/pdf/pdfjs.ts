/** One place that sets up pdf.js, so every tool reads PDFs the same safe way. */
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { pdfProblem } from './core';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

/** More dots than this in one picture could bring the browser down. A0 at 300 dots per inch still fits. */
const MOST_DOTS = 150_000_000;
/** How many dots the largest picture says it has. The sizes of pictures are never hidden inside compressed parts. */
function largest(data: ArrayBuffer): number {
  const PART = 4 * 1024 * 1024; let most = 0; const latin = new TextDecoder('latin1');
  for (let at = 0; at < data.byteLength; at += PART) for (const m of latin.decode(new Uint8Array(data, at, Math.min(PART + 600, data.byteLength - at))).matchAll(/\/(Width|Height)\s+(\d{3,9})\b(?=[^]{0,500}?\/(Width|Height)\s+(\d{3,9})\b)/g)) if (m[1] !== m[3]) most = Math.max(most, Number(m[2]) * Number(m[4]));
  return most;
}

export async function readPdf(file: Blob): Promise<PDFDocumentProxy> {
  const data = await file.arrayBuffer(); if (largest(data) > MOST_DOTS) throw new Error('This PDF has a picture that is too large to open safely here.');
  try {
    return await pdfjsLib.getDocument({ isEvalSupported: false, data }).promise;
  } catch (e) {
    throw new Error(pdfProblem(e));
  }
}
export { pdfjsLib };
