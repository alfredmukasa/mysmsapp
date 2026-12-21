import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Lottie } from 'lottie-react';
import { Check, Copy, Share2 } from 'lucide-react';
import { useSound } from '../workspace/useSound';
import allAnim from '../assets/lottie/all.json';
import loveAnim from '../assets/lottie/love.json';
import wishesAnim from '../assets/lottie/wishes.json';
import greetingsAnim from '../assets/lottie/greetings.json';
import blessingsAnim from '../assets/lottie/blessings.json';
import gratitudeAnim from '../assets/lottie/gratitude.json';
import celebrationsAnim from '../assets/lottie/celebrations.json';

/* The app provides ready-to-use messages; the user browses, copies and shares.
   Category icons are animated Lottie emoji (Google Noto, Apache-2.0), bundled
   locally so they animate offline. */

type Cat = { id: string; name: string; color: string; anim: object };
const CATS: Cat[] = [
  { id: 'all', name: 'All', color: '#a1a1aa', anim: allAnim },
  { id: 'love', name: 'Love', color: '#ff5c8a', anim: loveAnim },
  { id: 'wishes', name: 'Wishes', color: '#ffcf5c', anim: wishesAnim },
  { id: 'greetings', name: 'Greetings', color: '#5ca8ff', anim: greetingsAnim },
  { id: 'blessings', name: 'Blessings', color: '#b48cf2', anim: blessingsAnim },
  { id: 'gratitude', name: 'Gratitude', color: '#3ebd7a', anim: gratitudeAnim },
  { id: 'celebrations', name: 'Celebrations', color: '#f0883e', anim: celebrationsAnim },
];
const catById = (id: string) => CATS.find((c) => c.id === id) ?? CATS[0];

type Msg = { id: string; cat: string; text: string };
const MESSAGES: Msg[] = [
  // Love
  { id: 'lo1', cat: 'love', text: 'You mean the world to me, today and always.' },
  { id: 'lo2', cat: 'love', text: 'Every moment with you feels like a blessing.' },
  { id: 'lo3', cat: 'love', text: 'Just a reminder that you are deeply loved.' },
  { id: 'lo4', cat: 'love', text: 'My heart smiles every time I think of you.' },
  // Wishes
  { id: 'wi1', cat: 'wishes', text: 'Wishing you a day as wonderful as you are.' },
  { id: 'wi2', cat: 'wishes', text: 'May all your dreams find their way to you.' },
  { id: 'wi3', cat: 'wishes', text: "Here's to good news, bright days and big smiles." },
  { id: 'wi4', cat: 'wishes', text: 'Sending you a little wish for a beautiful week.' },
  // Greetings
  { id: 'gr1', cat: 'greetings', text: 'Hello! Hope your day is off to a lovely start.' },
  { id: 'gr2', cat: 'greetings', text: 'Good morning — may today be kind to you.' },
  { id: 'gr3', cat: 'greetings', text: 'Hi there, just thinking of you today.' },
  { id: 'gr4', cat: 'greetings', text: 'Hey! Sending a little sunshine your way.' },
  // Blessings
  { id: 'bl1', cat: 'blessings', text: 'Praying for peace and joy to fill your day.' },
  { id: 'bl2', cat: 'blessings', text: 'May you be blessed with strength and calm.' },
  { id: 'bl3', cat: 'blessings', text: 'Sending you light, love and good thoughts.' },
  { id: 'bl4', cat: 'blessings', text: 'May grace follow you wherever you go.' },
  // Gratitude
  { id: 'ga1', cat: 'gratitude', text: 'Thank you — it truly means so much.' },
  { id: 'ga2', cat: 'gratitude', text: 'I appreciate you more than words can say.' },
  { id: 'ga3', cat: 'gratitude', text: 'Grateful for you today and every day.' },
  { id: 'ga4', cat: 'gratitude', text: 'You make the world a little better. Thank you.' },
  // Celebrations
  { id: 'ce1', cat: 'celebrations', text: 'Congratulations! You absolutely earned this.' },
  { id: 'ce2', cat: 'celebrations', text: 'Happy birthday — may it be your best one yet!' },
  { id: 'ce3', cat: 'celebrations', text: 'So proud of you. Enjoy every moment!' },
  { id: 'ce4', cat: 'celebrations', text: 'Cheers to you and this wonderful news!' },
];

/* Animated 3D emoji (Lottie) on a soft coloured halo. */
const CatIcon = ({ cat, active }: { cat: Cat; active: boolean }) => {
  const reduce = useReducedMotion();
  return (
    <span className={`msg-cat-ico${active ? ' is-active' : ''}`} style={{ ['--c' as string]: cat.color }}>
      <Lottie src={cat.anim} loop={!reduce} autoplay={!reduce} className="msg-cat-lottie" />
    </span>
  );
};

const Messages = () => {
  const playSound = useSound();
  const [activeCat, setActiveCat] = useState('all');
  const [copiedId, setCopiedId] = useState('');
  const [stampId, setStampId] = useState('');
  const [toast, setToast] = useState('');

  const list = useMemo(
    () => (activeCat === 'all' ? MESSAGES : MESSAGES.filter((m) => m.cat === activeCat)),
    [activeCat],
  );
  const countFor = (id: string) => (id === 'all' ? MESSAGES.length : MESSAGES.filter((m) => m.cat === id).length);

  const flashToast = (msg: string) => { setToast(msg); window.setTimeout(() => setToast(''), 1800); };

  const copy = async (m: Msg) => {
    try {
      await navigator.clipboard.writeText(m.text);
      playSound('receive');
      setCopiedId(m.id);
      window.setTimeout(() => setCopiedId((c) => (c === m.id ? '' : c)), 1400);
    } catch {
      flashToast('Could not copy — select the text and copy it.');
    }
  };

  const share = async (m: Msg) => {
    playSound('send');
    // stamp the card with its category icon while sharing
    setStampId(m.id);
    window.setTimeout(() => setStampId((s) => (s === m.id ? '' : s)), 1600);
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ text: m.text });
      } else {
        await navigator.clipboard.writeText(m.text);
        flashToast('Copied — paste it anywhere to share.');
      }
    } catch {
      /* user dismissed the share sheet — nothing to do */
    }
  };

  return (
    <main className="ws msg">
      <header className="ws-hero is-compact">
        <div className="ws-hero-copy">
          <h1>Messages</h1>
          <p>Pick a message, then copy it or share it — ready to send, no typing.</p>
        </div>
      </header>

      <div className="msg-grid">
        {/* ---- message cards ---- */}
        <section className="msg-cards" aria-label="Messages">
          <AnimatePresence mode="popLayout">
            {list.map((m) => {
              const c = catById(m.cat);
              return (
                <motion.article
                  key={m.id}
                  layout
                  className="msg-card"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.25 }}
                >
                  <p className="msg-text">{m.text}</p>
                  <div className="msg-actions">
                    <button type="button" className="msg-btn" onClick={() => copy(m)}>
                      {copiedId === m.id ? <><Check size={15} /> Copied</> : <><Copy size={15} /> Copy</>}
                    </button>
                    <button type="button" className="msg-btn msg-btn-share" onClick={() => share(m)}>
                      <Share2 size={15} /> Share
                    </button>
                  </div>

                  <AnimatePresence>
                    {stampId === m.id && (
                      <motion.span
                        className="msg-stamp"
                        style={{ ['--c' as string]: c.color }}
                        initial={{ scale: 0.3, opacity: 0, rotate: -18 }}
                        animate={{ scale: 1, opacity: 1, rotate: 0 }}
                        exit={{ scale: 0.6, opacity: 0 }}
                        transition={{ type: 'spring', stiffness: 260, damping: 18 }}
                        aria-hidden="true"
                      >
                        <Lottie src={c.anim} loop autoplay className="msg-stamp-lottie" />
                      </motion.span>
                    )}
                  </AnimatePresence>
                </motion.article>
              );
            })}
          </AnimatePresence>
        </section>

        {/* ---- category rail ---- */}
        <aside className="msg-rail" aria-label="Category">
          <h2>Category</h2>
          <div className="msg-cats">
            {CATS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`msg-cat${activeCat === c.id ? ' is-active' : ''}`}
                aria-pressed={activeCat === c.id}
                onClick={() => setActiveCat(c.id)}
              >
                <CatIcon cat={c} active={activeCat === c.id} />
                <span className="msg-cat-name">{c.name}</span>
                <span className="msg-cat-count">{countFor(c.id)}</span>
              </button>
            ))}
          </div>
        </aside>
      </div>

      <AnimatePresence>
        {toast && (
          <motion.div className="msg-toast" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}>
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
};

export default Messages;
