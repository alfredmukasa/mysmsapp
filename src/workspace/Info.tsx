import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Info as Mark } from 'lucide-react';

/** A small “i”. What it has to say opens on a click, a tap or a resting mouse, so the page itself stays quiet. */
export function Info({ about, children }: { /** What it explains, for people who cannot see where it stands. */ about: string; children: React.ReactNode }) {
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState(false); // opened with a click: stays until the next one
  const shut = () => { setOpen(false); setHeld(false); };
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) shut(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') shut(); };
    document.addEventListener('pointerdown', away); document.addEventListener('focusin', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away); document.removeEventListener('keydown', key); };
  }, [open]);
  // It never sticks out of the window.
  useLayoutEffect(() => {
    const el = tip.current;
    if (!open || !el) return;
    const { left, right } = el.getBoundingClientRect(); const wide = document.documentElement.clientWidth;
    el.style.setProperty('--shift', `${left < 12 ? 12 - left : right > wide - 12 ? wide - 12 - right : 0}px`);
  }, [open]);
  return (
    <span ref={box} className="in" onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOpen(true); }} onPointerLeave={(e) => { if (e.pointerType === 'mouse' && !held) setOpen(false); }}>
      <button type="button" aria-label={`About ${about}`} aria-expanded={open} aria-controls={id} onClick={() => { if (held) shut(); else { setOpen(true); setHeld(true); } }}><Mark size={16} aria-hidden="true" /></button>
      <span id={id} role="status">{open && <span ref={tip} className="in-tip">{children}</span>}</span>
    </span>
  );
}
