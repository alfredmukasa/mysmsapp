/** Under the box on Convert: which files it takes, what happens to them, and how good the result is. */
import { ArrowRight, Gem, Laptop, ListChecks, type LucideIcon, ScanSearch, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import React, { useState } from 'react';
import { FAMILIES } from './catalogue';
import { FileIcon, ServiceIcon } from './fileVisuals';
import type { FileKind } from './toolActions';
import '../Styles/guide.css';

type Point = [LucideIcon, string, string];
const SAFE: Point[] = [
  [Laptop, 'On your device', 'Pictures, PDFs, Word, Excel and email convert right here.'],
  [Trash2, 'Then deleted', 'Slides, RAW photos, design files and older formats use our server, only for as long as it takes.'],
  [ShieldCheck, 'Yours alone', 'No adverts, and your data is never sold.'],
];
const GOOD: Point[] = [
  [ScanSearch, 'It knows your file', 'Add it, and see only what it can become.'],
  [Gem, 'Keeps the look', 'Logos, colours and tables stay in place in Word.'],
  [ListChecks, 'Checked for you', 'Every Word file is opened again and compared with yours.'],
  [SlidersHorizontal, 'You decide', 'Easy to edit, or an exact copy of the page.'],
];
const Points = ({ of }: { of: Point[] }) => <ul className="fg-points">{of.map(([Icon, name, line]) => <li key={name}><Icon size={22} strokeWidth={1.6} aria-hidden="true" /><div><h3>{name}</h3><p>{line}</p></div></li>)}</ul>;

export function FormatGuide({ onPick }: { /** Opens the files of the device, for this job. */ onPick: (to: string) => void }) {
  const [at, setAt] = useState(FAMILIES[0]);
  return (
    <div className="fg">
      <section className="fg-card fg-formats" aria-labelledby="fg-formats">
        <h2 id="fg-formats">What you can convert</h2>
        <fieldset className="fg-tabs">
          <legend className="fg-hide">Kind of file</legend>
          {FAMILIES.map((f) => (
            <label key={f.id} className={f === at ? 'is-on' : ''}>
              <input type="radio" name="fg-kind" checked={f === at} onChange={() => setAt(f)} /><f.Icon size={22} strokeWidth={1.6} aria-hidden="true" />{f.label}
            </label>
          ))}
        </fieldset>
        <div key={at.id} className="fg-in">
          <ul className="fg-names" aria-label={`${at.label}: formats`}>{at.formats.map((name) => <li key={name}>{name}</li>)}</ul>
          <ul className="fg-ways" aria-label={`${at.label}: conversions`}>
            {at.ways.map((w) => (
              <li key={w.label}>
                <button type="button" onClick={() => onPick(w.to)}>
                  <span className="fg-pair" aria-hidden="true"><FileIcon name={`a.${w.from}`} size={22} /><ArrowRight size={13} /><ServiceIcon serviceId={w.to} kind={w.from === 'pdf' ? 'pdf' as FileKind : undefined} size={22} /></span>
                  <span><b>{w.label}</b><small>{w.does}</small></span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <section className="fg-card" aria-labelledby="fg-safe"><h2 id="fg-safe">Your files stay yours</h2><Points of={SAFE} /></section>
      <section className="fg-good" aria-labelledby="fg-good"><h2 id="fg-good">Made to look right</h2><Points of={GOOD} /></section>
    </div>
  );
}
