/** The container on the right of a page: where finished files arrive, or where a file is shown. */
import { FolderOpen, type LucideIcon } from 'lucide-react';
import React from 'react';

type Props = { title: string; empty: boolean; /** Shown while there is nothing in it. */ Icon?: LucideIcon; head?: React.ReactNode; children?: React.ReactNode };
export const Side = React.forwardRef<HTMLElement, Props>(({ title, empty, Icon = FolderOpen, head, children }, ref) => {
  const id = React.useId();
  return (
    <section ref={ref} className="sh-side" aria-labelledby={id} tabIndex={-1}>
      <div className="sh-head"><h2 id={id}>{title}</h2>{head}</div>
      {empty ? <p className="sh-none"><Icon size={46} strokeWidth={1.2} aria-hidden="true" />Empty</p> : children}
    </section>
  );
});
