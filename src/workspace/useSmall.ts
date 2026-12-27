import { useEffect, useState } from 'react';
import { loadBitmap, newCanvas } from './images';

export type Small = { canvas: HTMLCanvasElement; /** The size of the picture itself. */ width: number; height: number };
/** A copy small enough to redraw while a slider moves. */
export async function smallCopy(file: File, most = 1400): Promise<Small> {
  const bitmap = await loadBitmap(file);
  const shrink = Math.min(1, most / Math.max(bitmap.width, bitmap.height));
  const { canvas, g } = newCanvas(bitmap.width * shrink, bitmap.height * shrink);
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const { width, height } = bitmap;
  bitmap.close();
  return { canvas, width, height };
}

export function useSmall(file: File | null): { small: Small | null; problem: string } {
  const [got, setGot] = useState<{ file: File; small: Small | null; problem: string } | null>(null);
  useEffect(() => {
    if (!file) { setGot(null); return undefined; }
    let gone = false;
    smallCopy(file).then((small) => { if (!gone) setGot({ file, small, problem: '' }); }).catch((e: Error) => { if (!gone) setGot({ file, small: null, problem: e.message.replace(`${file.name}: `, '') }); });
    return () => { gone = true; };
  }, [file]);
  return got && got.file === file ? got : { small: null, problem: '' };
}
