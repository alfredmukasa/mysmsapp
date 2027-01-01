/** The dashed box that files go into. Every page that takes files has the same one, each with its own picture. */
import React from 'react';
import { AddFrom } from './AddFrom';
import { DropArt, type Art } from './DropArt';

type Look = { art: Art; title: React.ReactNode; hint?: React.ReactNode; /** Small once there is something on the page. */ small?: boolean };
/** Over the whole page while a file is held over it. */
export const Overlay = ({ art, text = 'Drop to add' }: { art: Art; text?: string }) => <div className="ws-overlay"><DropArt name={art} /><strong>{text}</strong></div>;

/** With buttons of its own. What is in it goes under the title, and `below` under everything. */
export const DropBox = ({ art, title, hint, small = false, label, action, below, children }: Look & { label?: string; action?: React.ReactNode; below?: React.ReactNode; children?: React.ReactNode }) => (
  <div className="db">
    <section className={`ws-drop${small ? ' is-small' : ''}`} aria-label={label}>
      <div className="db-row">
        <DropArt name={art} />
        <div className="db-say"><h2>{title}</h2>{hint && <p>{hint}</p>}{children}</div>
        {action && <div className="db-do">{action}</div>}
      </div>
      {below}
    </section>
  </div>
);

/** The whole box is the button, and files can be dropped anywhere on the page. */
export const TapBox = ({ art, title, hint, small = false, over, onFiles }: Look & { over: boolean; onFiles: (files: File[]) => void }) => {
  const input = React.useRef<HTMLInputElement>(null);
  return (
    <div className="db"><section className={`ws-drop is-tap${small ? ' is-small' : ''}${over ? ' is-over' : ''}`} aria-label="Add files">
      <label className="db-tap"><input ref={input} type="file" multiple aria-label="Choose files" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) onFiles(files); }} /></label>
      <div className="db-row">
        <DropArt name={art} />
        <div className="db-say"><strong>{title}</strong>{hint && <small>{hint}</small>}</div>
        <div className="db-do"><AddFrom onPick={() => input.current?.click()} onFiles={onFiles} /></div>
      </div>
    </section></div>
  );
};
