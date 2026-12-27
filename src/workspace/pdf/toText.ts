/** The words of a PDF, line by line. Scanned pages have no words inside, so those are read from the picture. */
import type { PDFPageProxy } from 'pdfjs-dist';
import { readPdf } from './pdfjs';

async function wordsOf(page: PDFPageProxy): Promise<string> {
  const { items } = await page.getTextContent();
  let text = ''; let y: number | null = null; let end = 0;
  for (const i of items) {
    if (!('str' in i)) continue;
    const size = Math.hypot(i.transform[2], i.transform[3]) || i.height || 10;
    const [x, base] = [i.transform[4], i.transform[5]];
    if (i.str) {
      const drop = y === null ? 0 : Math.abs(base - y);
      if (y !== null && drop > size * 0.5) text += drop > size * 2 ? '\n\n' : '\n';
      else if (y !== null && x - end > size * 1.5) text += '\t';
      else if (y !== null && x - end > size * 0.15 && !/\s$/.test(text) && !/^\s/.test(i.str)) text += ' ';
      text += i.str; y = base; end = x + i.width;
    }
  }
  return text.replace(/[ \t]+\n/g, '\n').trim();
}

/** A page as a picture, big enough to read small print. */
export async function pageCanvas(page: PDFPageProxy, longSide: number): Promise<HTMLCanvasElement> {
  const plain = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: longSide / Math.max(plain.width, plain.height) });
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(viewport.width), height: Math.round(viewport.height) });
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
  return canvas;
}

export async function pdfToText(file: Blob, onProgress?: (pct: number) => void): Promise<{ text: string; pages: number; scanned: number }> {
  const doc = await readPdf(file);
  try {
    const pages: string[] = []; const blank: number[] = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      pages.push(await wordsOf(page));
      if (!pages[n - 1]) blank.push(n);
      page.cleanup();
      onProgress?.(Math.round((n / doc.numPages) * 30));
    }
    let scanned = 0;
    if (blank.length) {
      const { readWords } = await import('../ocr');
      const read = await readWords(blank.length, async (i) => pageCanvas(await doc.getPage(blank[i]), 2400), (pct) => onProgress?.(30 + Math.round(pct * 0.7)));
      read.forEach((words, i) => { if (words) { pages[blank[i] - 1] = words; scanned += 1; } });
    }
    return { text: pages.join('\n\n').trim(), pages: doc.numPages, scanned };
  } finally {
    void doc.destroy();
  }
}
