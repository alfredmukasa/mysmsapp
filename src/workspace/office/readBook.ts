import type { Book } from './book';

/** Opens a spreadsheet, whichever kind it is. */
export async function readBook(file: File): Promise<Book> {
  if (!file.size) throw new Error('This file is empty.');
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const text = /\.(csv|tsv)$/i.test(file.name) && !(head[0] === 0x50 && head[1] === 0x4b);
  if (text) { const { readCsv } = await import('./csv'); return readCsv(await file.arrayBuffer(), file.name); }
  const { readXlsx } = await import('./readXlsx');
  return readXlsx(file);
}
