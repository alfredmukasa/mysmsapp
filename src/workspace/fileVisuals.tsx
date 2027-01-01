import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useSpring, useTransform } from 'framer-motion';
import {
  FaEnvelope,
  FaFile,
  FaFileAlt,
  FaFileCsv,
  FaFileExcel,
  FaFileImage,
  FaFilePdf,
  FaFilePowerpoint,
  FaFileWord,
} from 'react-icons/fa';
import type { FileKind } from './toolActions';

/* The icon people know for a file, chosen by its name: Word, Excel, PowerPoint, PDF, text or image. */
export const FileIcon = ({ name, size = 22 }: { name: string; size?: number }) => {
  const n = name.toLowerCase();
  if (n.endsWith('.pdf')) return <FaFilePdf size={size} color="#f25c54" />;
  if (/\.(docx?|docm|dotx?|odt|rtf|pages)$/.test(n)) return <FaFileWord size={size} color="#4a8bf5" />;
  if (/\.(csv|tsv)$/.test(n)) return <FaFileCsv size={size} color="#3ebd7a" />;
  if (/\.(eml|msg)$/.test(n)) return <FaEnvelope size={size} color="#e0b84c" />;
  if (/\.(xls[xmb]?|xltx|ods|numbers)$/.test(n)) return <FaFileExcel size={size} color="#3ebd7a" />;
  if (/\.(pptx?|pptm|pps|ppsx|odp|key)$/.test(n)) return <FaFilePowerpoint size={size} color="#f0883e" />;
  if (/\.(txt|md|pub|wpd|xps)$/.test(n)) return <FaFileAlt size={size} color="#a1a1aa" />;
  // Things that came out of an email can be anything.
  if (/\.(zip|rar|7z|gz|ics|vcf|html?|xml|json|bin|dat|p7s|p7m|mp[34]|mov|wav|m4a)$/.test(n)) return <FaFile size={size} color="#a1a1aa" />;
  return <FaFileImage size={size} color="#b48cf2" />;
};

/* Icon for a conversion target, chosen by the service id. */
export const ServiceIcon = ({ serviceId, kind, size = 30 }: { serviceId: string; kind?: FileKind; size?: number }) => {
  if (serviceId === 'word') return <FaFileWord size={size} color="#4a8bf5" />;
  if (serviceId === 'excel') return <FaFileExcel size={size} color="#3ebd7a" />;
  if (serviceId === 'csv') return <FaFileCsv size={size} color="#3ebd7a" />;
  if (serviceId === 'mail') return <FaEnvelope size={size} color="#e0b84c" />;
  if (serviceId === 'txt') return <FaFileAlt size={size} color="#a1a1aa" />;
  // Compress and Split give back the same type of file, so a PDF stays a PDF.
  if (serviceId === 'pdf' || kind === 'pdf') return <FaFilePdf size={size} color="#f25c54" />;
  return <FaFileImage size={size} color="#b48cf2" />; // jpg / png / webp / compress / resize / rotate
};

/* ---------- status mark: empty circle → progress ring → green tick or red cross ---------- */

export type MarkStatus = 'idle' | 'running' | 'done' | 'error';

const SIZE = 36;
const STROKE = 2.5;
const RADIUS = (SIZE - STROKE) / 2;
const pop = { type: 'spring', stiffness: 420, damping: 24 } as const;

const Ring = ({ progress, failed }: { progress: number; failed: boolean }) => {
  // Progress arrives in steps; the spring turns them into one smooth movement.
  const value = useSpring(0, { stiffness: 150, damping: 24 });
  useEffect(() => { value.set(progress); }, [value, progress]);
  const length = useTransform(value, (v) => Math.min(1, Math.max(0, v / 100)));
  const label = useTransform(value, (v) => `${Math.min(100, Math.max(0, Math.round(v)))}%`);
  return (
    <>
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        <circle className="ws-ring-track" cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} strokeWidth={STROKE} />
        <motion.circle
          className={`ws-ring-fill${failed ? ' is-failed' : ''}`}
          cx={SIZE / 2}
          cy={SIZE / 2}
          r={RADIUS}
          strokeWidth={STROKE}
          style={{ pathLength: length }}
        />
      </svg>
      <motion.b aria-hidden="true">{label}</motion.b>
    </>
  );
};

/* Turns for as long as nobody can say how far the work is. */
const Spinner = () => (
  <svg className="ws-ring-spin" width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
    <circle className="ws-ring-track" cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} strokeWidth={STROKE} />
    <circle className="ws-ring-fill" cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} strokeWidth={STROKE} pathLength={100} strokeDasharray="26 74" />
  </svg>
);

const LABEL: Record<MarkStatus, string> = { idle: 'Not converted yet', running: 'Converting', done: 'Done', error: 'Failed' };

type MarkProps = {
  status: MarkStatus;
  progress: number;
  /** Running, but without a percentage to show. */
  busy?: boolean;
  /** The ring starts again when this changes. */
  step?: string;
  label?: string;
  /** Done, but it needs a look. */
  warn?: boolean;
};

export const StatusMark = ({ status, progress, busy = false, step = '', label, warn = false }: MarkProps) => {
  // Let the ring finish (or turn red) before it gives way to the tick or cross.
  const [shown, setShown] = useState<MarkStatus>(status);
  const [reached, setReached] = useState(progress);
  useEffect(() => {
    if (status === 'running') setReached(progress);
    if (status === shown) return;
    if (shown !== 'running' || status === 'idle') { setShown(status); return; }
    if (status === 'done') setReached(100);
    const timer = window.setTimeout(() => setShown(status), status === 'done' ? 620 : 320);
    return () => window.clearTimeout(timer);
  }, [status, shown, progress]);

  const a11y =
    status === 'running'
      ? { role: 'progressbar', 'aria-valuenow': busy ? undefined : Math.round(progress), 'aria-valuemin': 0, 'aria-valuemax': 100 }
      : { role: 'img' };

  return (
    <span className="ws-mark" data-status={status} data-quality={warn && status === 'done' ? 'check' : undefined} aria-label={label ?? (warn && status === 'done' ? 'Done, but check it' : LABEL[status])} {...a11y}>
      <AnimatePresence initial={false}>
        {shown === 'running' ? (
          <motion.span
            key={`ring-${step}-${busy}`}
            className="ws-mark-face"
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={{ duration: 0.24, ease: 'easeOut' }}
          >
            {busy ? <Spinner /> : <Ring progress={status === 'running' ? progress : reached} failed={status === 'error'} />}
          </motion.span>
        ) : shown === 'idle' ? (
          <motion.span
            key="idle"
            className="ws-mark-face"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 1.5 }}
            transition={{ duration: 0.24, ease: 'easeOut' }}
          >
            <i className="ws-mark-empty" />
          </motion.span>
        ) : (
          <motion.span
            key={shown}
            className="ws-mark-face"
            initial={{ opacity: 0, scale: 0.4 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={pop}
          >
            <i className={`ws-mark-end is-${warn && shown === 'done' ? 'check' : shown}`}>
              <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                {(warn && shown === 'done' ? ['M7 3 7 7.8', 'M7 10.9 7 11'] : shown === 'done' ? ['M2.8 7.4 5.8 10.3 11.2 4.2'] : ['M3.8 3.8 10.2 10.2', 'M10.2 3.8 3.8 10.2']).map((d, i) => (
                  <motion.path
                    key={d}
                    d={d}
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: 0.24, delay: 0.1 + i * 0.1, ease: 'easeOut' }}
                  />
                ))}
              </svg>
            </i>
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
};
