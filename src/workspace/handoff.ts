/** Carries files someone already chose to another page, so they never have to choose them twice. */
const waiting = new Map<string, File[]>();
export const handOver = (to: string, files: File[]) => { if (files.length) waiting.set(to, files); };
export const takeOver = (to: string): File[] | undefined => { const files = waiting.get(to); waiting.delete(to); return files; };
