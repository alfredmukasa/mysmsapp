import { useEffect, useMemo, useState } from 'react';
import { posed } from '../images';
import { useSmall, type Small } from '../useSmall';
import { guessHead } from './checks';
import type { Face, Found } from './face';
import type { Head, Size } from './frame';

export type Seen = {
  /** `unsure`: this browser could not look, so the head is only guessed. */
  state: 'opening' | 'looking' | 'found' | 'none' | 'unsure';
  problem: string;
  /** The photo the right way up: small, for the screen. `k` makes its pixels those of the original. */
  photo: HTMLCanvasElement | null; full: Size | null; k: number; turn: number;
  face: Face | null; others: Face[]; guess: Head | null;
};

/** Opens a photo and looks for the face in it. `turn` null: the way up is found as well. */
export function useFace(file: File | null, turn: number | null): Seen {
  const { small, problem } = useSmall(file);
  const [seen, setSeen] = useState<{ small: Small; turn: number | null; found: Found | null } | null>(null);
  useEffect(() => {
    if (!small) return undefined;
    let gone = false;
    const wait = window.setTimeout(async () => { // the photo is drawn first
      let found: Found | null = null;
      try { const { findFaces } = await import('./face'); found = await findFaces(posed(small.canvas, { turn: turn ?? 0 }), turn === null); } catch { /* it is guessed instead */ }
      if (!gone) setSeen({ small, turn, found });
    }, 30);
    return () => { gone = true; window.clearTimeout(wait); };
  }, [small, turn]);
  const now = seen && seen.small === small && seen.turn === turn ? seen : null;
  const angle = turn ?? now?.found?.turn ?? 0;
  const photo = useMemo(() => small && posed(small.canvas, { turn: angle }), [small, angle]);
  return useMemo(() => {
    const full = small && (angle % 180 ? { width: small.height, height: small.width } : { width: small.width, height: small.height });
    const k = photo && full ? full.width / photo.width : 1;
    const [face = null, ...others] = now?.found?.faces ?? [];
    const rough = photo && now && !face ? guessHead(photo) : null;
    return {
      state: !photo ? 'opening' : !now ? 'looking' : !now.found ? 'unsure' : face ? 'found' : 'none',
      problem, photo, full, k, turn: angle, face, others, guess: rough && { x: rough.x * k, top: rough.top * k, chin: rough.chin * k },
    };
  }, [small, photo, now, angle, problem]);
}
