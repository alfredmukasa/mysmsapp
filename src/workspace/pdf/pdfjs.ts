/** One place that sets up pdf.js, so every tool reads PDFs the same safe way. */
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { pdfProblem } from './core';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

export async function readPdf(file: Blob): Promise<PDFDocumentProxy> {
  try {
    return await pdfjsLib.getDocument({ isEvalSupported: false, data: await file.arrayBuffer() }).promise;
  } catch (e) {
    throw new Error(pdfProblem(e));
  }
}
export { pdfjsLib };
