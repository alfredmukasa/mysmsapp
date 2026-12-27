/** The top of a page with one job: its name, and two cards that show what goes in and what comes out. */
import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { LucideIcon } from 'lucide-react';

type Side = { Icon: LucideIcon; label: string };
const Card = ({ Icon, label, out = false }: Side & { out?: boolean }) => (
  <div className={`ws-card is-still${out ? ' ws-card-out' : ''}`}>
    <AnimatePresence mode="wait" initial={false}>
      <motion.span key={label} className="ws-card-face" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.3 }}>
        <Icon size={26} color={out ? 'var(--accent-ink)' : 'var(--ink)'} /><strong>{label}</strong>
      </motion.span>
    </AnimatePresence>
  </div>
);
export const PageTop = ({ title, line, from, to, Icon }: { title: string; line: string; from: Side; to: Side; Icon: LucideIcon }) => (
  <header className="ws-hero th">
    <div className="ws-hero-copy"><h1>{title}</h1><p>{line}</p></div>
    <div className="ws-viz" aria-hidden="true">
      <div className="ws-radar"><span /><span /><span /></div>
      <Card {...from} />
      <div className="ws-conv"><span className="ws-conv-ring th-ring"><Icon size={19} /></span><small>TO</small></div>
      <Card {...to} out />
    </div>
  </header>
);
