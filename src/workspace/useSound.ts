import { useCallback, useRef } from 'react';

type AudioCtor = typeof AudioContext;

/**
 * Tiny Web Audio chime synth — no assets, works offline.
 * play('send') on dispatch, play('receive') when a reply lands.
 */
export function useSound() {
  const ctxRef = useRef<AudioContext | null>(null);

  return useCallback((kind: 'send' | 'receive') => {
    try {
      const Ctx: AudioCtor | undefined =
        window.AudioContext || (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = ctxRef.current ?? new Ctx();
      ctxRef.current = ctx;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});

      const tone = ctx.createOscillator();
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      tone.type = 'sine';
      const [from, to] = kind === 'send' ? [523, 830] : [720, 494];
      tone.frequency.setValueAtTime(from, now);
      tone.frequency.exponentialRampToValueAtTime(to, now + 0.12);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.09, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      tone.connect(gain);
      gain.connect(ctx.destination);
      tone.start(now);
      tone.stop(now + 0.24);
      tone.onended = () => {
        tone.disconnect();
        gain.disconnect();
      };
    } catch {
      /* audio is optional */
    }
  }, []);
}
