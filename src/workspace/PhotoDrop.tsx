import React, { useRef } from 'react';
import { Camera, FileUp } from 'lucide-react';
import { AddFrom } from './AddFrom';
import type { Art } from './DropArt';
import { DropBox, Overlay } from './DropBox';
import { Info } from './Info';
import { useDrop } from './useDrop';

/** Takes files dropped anywhere on the page. Without it the browser would leave the page to show the file. */
export function DropAnywhere({ art, onFiles }: { art: Art; onFiles: (files: File[]) => void }) {
  const dragging = useDrop(onFiles);
  return dragging ? <Overlay art={art} /> : null;
}

const PHOTO = /\.(jpe?g|jfif|png|webp|gif|bmp|avif|hei[cf]|tiff?)$/i;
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
      {quiet ? <button type="button" className="ws-ghost" onClick={() => pick.current?.click()}><FileUp size={15} aria-hidden="true" /> {button}</button> : <AddFrom label={button} onPick={() => pick.current?.click()} onFiles={onFiles} only={PHOTO} />}
      <button type="button" className={`pd-camera ${quiet ? 'ws-ghost' : 'ws-btn ws-btn-line'}`} onClick={() => shoot.current?.click()} aria-label="Take a photo"><Camera size={quiet ? 15 : 17} aria-hidden="true" /> {!quiet && <span>Take a photo</span>}</button>
    </div>
  );
}

/** The box a page starts with. */
export const StartBox = ({ art, title, info, action, children }: { art: Art; title: string; info?: React.ReactNode; action?: React.ReactNode; children?: React.ReactNode }) => (
  <DropBox art={art} label={title} title={<>{title}{info && <Info about={title.toLowerCase()}>{info}</Info>}</>} action={action}>{children}</DropBox>
);
