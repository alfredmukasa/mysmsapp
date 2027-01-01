/** How a document is converted: close to the original, exactly like it, or as easy to change as possible. */
import React, { useId } from 'react';
import type { ControlProps } from '../toolActions';

export type Mode = 'smart' | 'original' | 'editable';
export const MODES: Record<Mode, { name: string; hint: string }> = {
  smart: { name: 'Smart Conversion', hint: 'Keep the layout close to the original and edit text and tables.' },
  original: { name: 'Preserve Original', hint: 'Keep the page appearance. Text on image-based pages cannot be edited or searched.' },
  editable: { name: 'Fully Editable', hint: 'Edit as much as possible. Spacing and page breaks may change.' },
};
const SHORT: Record<Mode, string> = { smart: 'Smart', original: 'Preserve', editable: 'Editable' };

export const ModeChoice: React.FC<ControlProps> = ({ options: o, set }) => {
  const id = useId();
  return (
    <fieldset className="tl-choice is-wide qm" aria-describedby={`${id}-hint`}>
      <legend>Conversion</legend>
      <div>
        {(Object.keys(MODES) as Mode[]).map((m) => (
          <label key={m} className={m === o.mode ? 'is-on' : ''}>
            <input type="radio" name={id} checked={m === o.mode} onChange={() => set({ mode: m })} aria-label={MODES[m].name} />
            <span>{SHORT[m]}</span>
          </label>
        ))}
      </div>
      <p className="tl-hint" id={`${id}-hint`} role="status"><b>{MODES[o.mode].name}.</b> {MODES[o.mode].hint}</p>
    </fieldset>
  );
};
