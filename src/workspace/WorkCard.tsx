import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion, useSpring, useTransform } from 'framer-motion';
import { clock } from './clock';
import { StatusMark } from './fileVisuals';

/** One long-running piece of work: reading a link, downloading, transcribing. */
export type Work = {
  state: 'running' | 'done' | 'error';
  /** Name of the current step. A new step starts the ring and the bar again. */
  step: string;
  label: string;
  note?: string;
  /** How far this step is, or null while that cannot be measured. */
  pct: number | null;
  /** Size of one jump in `pct`, so the bar can move gently towards the next one. */
  stride?: number;
  startedAt: number;
};

/** The time, refreshed while something is running. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

/** Works out the time left from how fast this step has really been going. */
function usePace({ step, pct, stride = 0 }: Work, now: number): { shown: number; left: number | null } {
  const [seen, setSeen] = useState({ step, t0: now, p0: pct ?? 0, t: now, p: pct ?? 0 });
  useEffect(() => {
    const t = Date.now();
    const p = pct ?? 0;
    setSeen((s) => (s.step !== step || p < s.p ? { step, t0: t, p0: p, t, p } : p > s.p ? { ...s, t, p } : s));
  }, [step, pct]);
  const at = pct ?? 0;
  if (seen.step !== step || seen.p <= seen.p0 || seen.t <= seen.t0) return { shown: at, left: null };
  const speed = (seen.p - seen.p0) / (seen.t - seen.t0); // percent per millisecond
  const since = Math.max(0, now - seen.t);
  return { shown: Math.min(100, at + Math.min(stride * 0.9, speed * since)), left: (100 - seen.p) / speed - since };
}

const TimeBar = ({ pct }: { pct: number | null }) => {
  const value = useSpring(pct ?? 0, { stiffness: 90, damping: 22 });
  useEffect(() => { value.set(pct ?? 0); }, [value, pct]);
  const width = useTransform(value, (v) => `${Math.min(100, Math.max(0, v))}%`);
  return <div className={`vt-track${pct === null ? ' is-busy' : ''}`}><motion.i style={{ width }} /></div>;
};

type Props = { work: Work; icon: React.ReactNode; onCancel?: () => void };

/** Icon, what is happening, the ring, and a bar with the time so far and the time left. */
export const WorkCard = ({ work, icon, onCancel }: Props) => {
  const running = work.state === 'running';
  const now = useNow(running);
  const { shown, left } = usePace(work, now);
  const measured = work.pct !== null;
  // Let the bar reach the end before it folds away.
  const [bar, setBar] = useState(running);
  useEffect(() => {
    if (running) { setBar(true); return undefined; }
    const id = window.setTimeout(() => setBar(false), 550);
    return () => window.clearTimeout(id);
  }, [running]);
  const pct = work.state === 'done' ? 100 : measured ? shown : null;

  return (
    <motion.div
      className="vt-prog"
      data-state={work.state}
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.28, ease: 'easeOut' }}
    >
      <div className="vt-prog-in">
        <div className="vt-prog-row">
          <span className="vt-prog-icon" aria-hidden="true">{icon}</span>
          <div className="vt-prog-text" role="status">
            <motion.strong key={work.label} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>{work.label}</motion.strong>
            {work.note && <span>{work.note}</span>}
          </div>
          {running && onCancel && <button type="button" className="ws-ghost" onClick={onCancel}>Cancel</button>}
          <StatusMark status={work.state} progress={pct ?? 0} busy={!measured && work.state !== 'done'} step={work.step} label={work.label} />
        </div>
        <AnimatePresence initial={false}>
          {bar && (
            <motion.div key="bar" className="vt-time-bar" exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.25 }}>
              <TimeBar key={work.step} pct={pct} />
              <div className="vt-clock" aria-hidden="true">
                <span>{clock((now - work.startedAt) / 1000)}</span>
                {running && left !== null && measured && shown < 100 && <span>{left > 5000 ? `about ${clock(Math.ceil(left / 5000) * 5)} left` : 'a few seconds left'}</span>}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
};
