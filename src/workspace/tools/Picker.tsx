/** A drop-down of tools. It opens inside the box it sits in, sorted by kind, and takes the chosen files along. */
import React, { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { ChevronDown, Search, Wrench } from 'lucide-react';
import { groups, searchTools, type Tool } from './catalog';
import { ToolLink } from './Hero';

type Props = { list: Tool[]; /** On the button. */ label: string; files?: File[]; /** For tools that take one file. */ first?: File; /** Open from the start. */ opened?: boolean };
/** Above this many, there is a box to search them. */
const LONG = 10;

export function ToolPicker({ list, label, files, first, opened = false }: Props) {
  const [open, setOpen] = useState(opened);
  const [query, setQuery] = useState('');
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const pressed = useRef(false);
  const long = list.length > LONG;
  // Someone who opened a long list most likely wants to type. On a phone the keyboard would hide the list.
  useEffect(() => { if (open && pressed.current && matchMedia('(pointer: fine)').matches) search.current?.focus({ preventScroll: true }); }, [open]);
  const found = query.trim() ? searchTools(query, list) : list;
  // For a chosen file, the tools that fit it are one list, whichever kind they belong to.
  const kinds = files ? (found.length ? [{ id: 'fits', title: label, tools: found }] : []) : groups.map((g) => ({ ...g, tools: found.filter((t) => t.group === g.id) })).filter((g) => g.tools.length);
  const close = (e: React.KeyboardEvent) => { if (e.key !== 'Escape' || !open) return; e.stopPropagation(); setOpen(false); button.current?.focus(); };
  return (
    <div className={`tp${open ? ' is-open' : ''}`} onKeyDown={close}>
      <button ref={button} type="button" className="tp-button" aria-expanded={open} aria-controls={id} onClick={() => { pressed.current = true; setQuery(''); setOpen(!open); }}>
        <Wrench size={16} aria-hidden="true" /> <span>{label}</span> <ChevronDown size={16} aria-hidden="true" />
      </button>
      <MotionConfig reducedMotion="user">
        <AnimatePresence initial={false}>
          {open && (
            <motion.div id={id} className="tp-panel" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}>
              <div className="tp-in">
                {long && (
                  <label className="tl-search">
                    <Search size={17} aria-hidden="true" />
                    <input ref={search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="What do you need to do?" aria-label="Search the tools" />
                  </label>
                )}
                {kinds.length ? (
                  <div className={`tp-kinds${kinds.length === groups.length ? ' is-all' : kinds.length > 1 ? '' : ' is-one'}`}>
                    {kinds.map((g) => (
                      <section key={g.id} className={`is-${g.id}`} aria-label={g.title}>
                        {kinds.length > 1 && <h3>{g.title}</h3>}
                        <ul>{g.tools.map((t) => <li key={t.id}><ToolLink tool={t} files={files} first={first}><i><t.Icon size={17} strokeWidth={1.8} aria-hidden="true" /></i><span><strong>{t.title}</strong><small>{t.line}</small></span></ToolLink></li>)}</ul>
                      </section>
                    ))}
                  </div>
                ) : <p className="tl-none" role="status">Nothing matches “{query.trim()}”. Try a shorter word, or use <Link to="/">Convert</Link> to change one kind of file into another.</p>}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </MotionConfig>
    </div>
  );
}
