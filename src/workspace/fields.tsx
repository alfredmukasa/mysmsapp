/** The boxes, lists and sliders people choose settings with. */
import React, { useId, useLayoutEffect, useRef } from 'react';
import type { LucideIcon } from 'lucide-react';

type FieldProps = { label: string; wide?: boolean; /** The label beside the box instead of in it. For lists and colours. */ line?: boolean; children: React.ReactNode; hint?: string; Icon?: LucideIcon };
/**
 * A box with its label inside. When someone starts typing, the label moves up and sits in a gap in
 * the border, so it is never lost. The gap is as wide as the words, which is measured here.
 */
export function Field({ label, wide = true, line = false, children, hint, Icon }: FieldProps) {
  const words = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = words.current;
    if (!el) return undefined;
    const look = new ResizeObserver(() => el.parentElement!.style.setProperty('--words', `${el.offsetWidth}px`));
    look.observe(el);
    return () => look.disconnect();
  }, []);
  if (line) return <label className={`tw-field${wide ? ' is-wide' : ''} is-line`}><span>{label}</span>{children}{hint && <small className="tl-hint">{hint}</small>}</label>;
  return (
    <label className={`ff${wide ? ' is-wide' : ''}`}>
      <span className={`ff-box${Icon ? ' has-icon' : ''}`}>
        {children}
        {Icon && <Icon className="ff-icon" size={17} strokeWidth={1.8} aria-hidden="true" />}
        <span className="ff-label" ref={words}>{label}</span>
        <span className="ff-line" aria-hidden="true"><i /></span>
      </span>
      {hint && <small className="tl-hint">{hint}</small>}
    </label>
  );
}

/** A row of choices, of which one is on. */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <fieldset className="tl-choice is-wide">
      <legend>{label}</legend>
      <div>
        {options.map(([v, text]) => (
          <label key={v} className={v === value ? 'is-on' : ''}>
            <input type="radio" name={name} checked={v === value} onChange={() => onChange(v)} />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The placeholder is an example, shown once the label has moved out of its way. The space tells the styles that the box is empty. */
export const TextBox = ({ value, onChange, placeholder = ' ', ...rest }: { value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) => (
  <input className="form-control" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} {...rest} />
);
export const AreaBox = ({ value, onChange, placeholder = ' ' }: { value: string; onChange: (v: string) => void; placeholder?: string }) => (
  <textarea className="form-control tl-area" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
);
export const NumberBox = (props: React.ComponentProps<typeof TextBox>) => <TextBox type="number" inputMode="numeric" min={1} {...props} />;
export const Colour = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => (
  <Field label={label} line><input className="form-control form-control-color" type="color" value={value} onChange={(e) => onChange(e.target.value)} /></Field>
);
export const Slider = ({ label, value, min, max, step, onChange, show }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; show: string }) => (
  <label className="tw-field is-wide">
    <span>{label} <b>{show}</b></span>
    <input className="form-range" type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} />
  </label>
);
export const Tick = ({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) => (
  <label className="tl-tick is-wide"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>
);
