/** The top of every tool page, in the same style as Convert: what goes in, what comes out, and the way to other tools. */
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronDown, ChevronLeft, QrCode, type LucideIcon } from 'lucide-react';
import { FaFileAlt, FaFileImage, FaFilePdf, FaFileWord } from 'react-icons/fa';
import { handOver } from '../handoff';
import { kindOf, toolsFor, type Face, type Tool } from './catalog';
import { ToolPicker } from './Picker';

/* ---- what the page and the tool on it tell each other ---- */

type Stage = { tool?: Tool; /** The files chosen now. */ files: File[]; setFiles: (files: File[]) => void; /** Opens the file picker of the tool. */ pick: React.MutableRefObject<(() => void) | null>; /** Cards other than the tool's usual ones. */ faces?: { from: Face; to: Face }; setFaces: (faces?: { from: Face; to: Face }) => void };
const Page = createContext<Stage | null>(null);
export const StageProvider = ({ tool, children }: { tool?: Tool; children: React.ReactNode }) => {
  const [files, setFiles] = useState<File[]>([]);
  const [faces, setFaces] = useState<Stage['faces']>();
  const pick = useRef<(() => void) | null>(null);
  const value = useMemo(() => ({ tool, files, setFiles, pick, faces, setFaces }), [tool, files, faces]);
  return <Page.Provider value={value}>{children}</Page.Provider>;
};
export const useStage = () => useContext(Page);

/* ---- one tool, given the files that fit it ---- */

/** The files to take along to a tool: all of them, or only `first` when it works on one at a time. */
const forTool = (t: Tool, files: File[], first = files[0]) => (t.many ? files.filter((f) => kindOf(f) === t.takes) : [first, ...files].filter((f) => f && kindOf(f) === t.takes).slice(0, 1));
export const ToolLink = ({ tool, files = [], first, ...rest }: { tool: Tool; files?: File[]; first?: File } & Omit<React.ComponentProps<typeof Link>, 'to'>) => (
  <Link {...rest} to={`/tools/${tool.id}`} onClick={() => handOver(tool.id, forTool(tool, files, first))} />
);

const NAMES = { pdf: 'PDF', word: 'Word file', picture: 'picture' } as const;
/** Everything else that can be done with the chosen file. The file goes along. */
export function MoreTools({ files, first, except }: { files: File[]; first?: File; except?: string }) {
  const lead = first ?? files[0];
  const kind = lead && kindOf(lead);
  if (!kind) return null;
  const same = files.filter((f) => kindOf(f) === kind);
  const list = toolsFor(kind).filter((t) => t.id !== except);
  if (!list.length) return null;
  return (
    <nav className="tl-more" aria-label="More tools for this file">
      <ToolPicker key={kind} list={list} files={files} first={lead} label={`${except ? 'Do more' : 'More you can do'} with ${same.length > 1 && !first ? `these ${NAMES[kind]}s` : `this ${NAMES[kind]}`}`} />
    </nav>
  );
}

/* ---- the picture on the right ---- */

const ICONS = { pdf: [FaFilePdf, '#f25c54'], word: [FaFileWord, '#4a8bf5'], img: [FaFileImage, '#b48cf2'], txt: [FaFileAlt, '#a1a1aa'], qr: [QrCode, 'var(--accent-ink)'] } as const;
const FaceOf = ({ face }: { face: Face }) => {
  const small = face.look === 'small';
  const [Icon, color] = typeof face.icon === 'string' ? ICONS[face.icon] : [face.icon, 'var(--ink)'];
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span key={face.label} className="ws-card-face" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.3 }}>
        <span className={`th-icon${face.look ? ` is-${face.look}` : ''}`}>
          {face.look === 'stack' && <Icon size={26} color={color} aria-hidden="true" />}
          <Icon size={small ? 18 : 26} color={color} aria-hidden="true" />
        </span>
        <strong>{face.label}</strong>
      </motion.span>
    </AnimatePresence>
  );
};

type HeroProps = {
  title: string; line: string; from: Face; to: Face; Icon: LucideIcon;
  /** Files are chosen, so the page belongs to them now. */
  small?: boolean;
  onPick?: () => void;
  /** Where the card on the right leads: one tool, or a choice of tools. */
  next?: Tool; choices?: Tool[]; now?: string; files?: File[];
  back?: { to: string; label: string };
  children?: React.ReactNode;
};
export function ToolHero({ title, line, from, to, Icon, small, onPick, next, choices, now, files, back, children }: HeroProps) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <header className={`ws-hero th${small ? ' is-compact' : ''}`}>
      <div className="ws-hero-copy">
        {back && <Link className="tl-back" to={back.to}><ChevronLeft size={15} aria-hidden="true" /> {back.label}</Link>}
        <h1>{title}</h1>
        {!small && <p>{line}</p>}
        {children}
      </div>
      <div className="ws-viz">
        <div className="ws-radar" aria-hidden="true"><span /><span /><span /></div>
        {onPick ? <button type="button" className="ws-card" onClick={onPick} aria-label={files?.length ? 'Choose other files' : 'Choose files'} title="Choose files"><FaceOf face={from} /></button> : <div className="ws-card is-still" aria-hidden="true"><FaceOf face={from} /></div>}
        <div className="ws-conv" aria-hidden="true"><span className="ws-conv-ring th-ring"><Icon size={19} /></span><small>TO</small></div>
        <div className="ws-card-wrap" ref={menu}>
          {choices && choices.length > 1 ? (
            <button type="button" className="ws-card ws-card-out" aria-haspopup="true" aria-expanded={open} aria-label="Choose another tool" title="Choose another tool" onClick={() => setOpen((v) => !v)}><FaceOf face={to} /><ChevronDown size={14} className="ws-card-caret" aria-hidden="true" /></button>
          ) : next ? (
            <ToolLink tool={next} className="ws-card ws-card-out" aria-label={`Open ${next.title}`} title={next.title}><FaceOf face={to} /></ToolLink>
          ) : <div className="ws-card ws-card-out is-still" aria-hidden="true"><FaceOf face={to} /></div>}
          <AnimatePresence>
            {open && choices && (
              <motion.div className="ws-menu ws-menu-right th-menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}>
                {choices.map((t) => <ToolLink key={t.id} tool={t} files={files} className={t.id === now ? 'is-on' : ''} aria-current={t.id === now ? 'page' : undefined}><t.Icon size={15} aria-hidden="true" /> {t.title}{t.id === now && <Check size={14} aria-hidden="true" />}</ToolLink>)}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </header>
  );
}
