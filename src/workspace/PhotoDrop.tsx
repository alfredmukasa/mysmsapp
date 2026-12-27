import React, { useRef } from 'react';
import { Camera, FileUp, UploadCloud, type LucideIcon } from 'lucide-react';
import { Info } from './Info';
import { useDrop } from './useDrop';

/** Takes files dropped anywhere on the page. Without it the browser would leave the page to show the file. */
export function DropAnywhere({ onFiles }: { onFiles: (files: File[]) => void }) {
  const dragging = useDrop(onFiles);
  return dragging ? <div className="ws-overlay"><UploadCloud size={44} strokeWidth={1.4} /><strong>Drop to add</strong></div> : null;
}

type Pick = { button: string; multiple?: boolean; onFiles: (files: File[]) => void; quiet?: boolean };
/** Opens the files of the device, and on a phone also the camera. */
export function PhotoButtons({ button, multiple = false, onFiles, quiet = false }: Pick) {
  const pick = useRef<HTMLInputElement>(null);
  const shoot = useRef<HTMLInputElement>(null);
  const take = (e: React.ChangeEvent<HTMLInputElement>) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length) onFiles(files); };
  return (
    <div className="pd-buttons">
      <input ref={pick} type="file" hidden accept="image/*,.heic,.heif,.tif,.tiff" multiple={multiple} onChange={take} aria-label={button} />
      <input ref={shoot} type="file" hidden accept="image/*" capture="environment" onChange={take} aria-label="Take a photo" />
      <button type="button" className={quiet ? 'ws-ghost' : 'ws-btn'} onClick={() => pick.current?.click()}><FileUp size={quiet ? 15 : 17} aria-hidden="true" /> {button}</button>
      <button type="button" className={`pd-camera ${quiet ? 'ws-ghost' : 'ws-btn ws-btn-line'}`} onClick={() => shoot.current?.click()} aria-label="Take a photo"><Camera size={quiet ? 15 : 17} aria-hidden="true" /> {!quiet && 'Take a photo'}</button>
    </div>
  );
}

/** The box a page starts with. */
export const StartBox = ({ title, info, Icon = UploadCloud, children }: { title: string; info?: React.ReactNode; Icon?: LucideIcon; children: React.ReactNode }) => (
  <section className="ws-drop pd" aria-label={title}>
    <Icon size={36} strokeWidth={1.4} className="ws-drop-icon" aria-hidden="true" />
    <h2>{title}{info && <Info about={title.toLowerCase()}>{info}</Info>}</h2>
    {children}
  </section>
);
