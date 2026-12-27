import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Lottie } from 'lottie-react';
import { Check, Copy, PenLine, Share2 } from 'lucide-react';
import { noteDone } from '../workspace/activity';
import { useSound } from '../workspace/useSound';
import { CatIcon } from '../messages/CatIcon';
import { PreviewModal, type PreviewTarget } from '../messages/PreviewModal';
import { CATS, MESSAGES, type Msg, catById } from '../messages/data';

/* The app provides ready-to-use messages; the user browses, previews/personalizes,
   then copies or shares. Clicking a bubble opens the preview & personalize screen. */

const Messages = () => {
  const playSound = useSound();
  const [activeCat, setActiveCat] = useState('all');
  const [copiedId, setCopiedId] = useState('');
  const [stampId, setStampId] = useState('');
  const [toast, setToast] = useState('');
  const [preview, setPreview] = useState<PreviewTarget>(null);

  const list = useMemo(
    () => (activeCat === 'all' ? MESSAGES : MESSAGES.filter((m) => m.cat === activeCat)),
    [activeCat],
  );
  const countFor = (id: string) => (id === 'all' ? MESSAGES.length : MESSAGES.filter((m) => m.cat === id).length);

  const flashToast = (msg: string) => { setToast(msg); window.setTimeout(() => setToast(''), 1800); };

  const copyText = async (text: string, id?: string) => {
    try {
      await navigator.clipboard.writeText(text);
      void noteDone('messages', 'Copied', 'A message');
      playSound('receive');
      if (id) { setCopiedId(id); window.setTimeout(() => setCopiedId((c) => (c === id ? '' : c)), 1400); }
    } catch {
      flashToast('Could not copy — select the text and copy it.');
    }
  };

  const shareText = async (text: string, id?: string) => {
    playSound('send');
    if (id) { setStampId(id); window.setTimeout(() => setStampId((s) => (s === id ? '' : s)), 1600); }
    try {
      if (typeof navigator.share === 'function') await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); flashToast('Copied — paste it anywhere to share.'); }
      void noteDone('messages', 'Shared', 'A message');
    } catch { /* user dismissed the share sheet — nothing to do */ }
  };

  const openPreview = (m: { text: string; cat: string }) => setPreview({ text: m.text, cat: catById(m.cat) });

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
          {/* Create your own */}
          <button type="button" className="msg-create" onClick={() => openPreview({ text: '', cat: 'all' })}>
            <span className="msg-create-ico"><PenLine size={22} /></span>
            <span className="msg-create-title">Create your own</span>
            <span className="msg-create-sub">Write a message and personalize it</span>
          </button>

          <AnimatePresence mode="popLayout">
            {list.map((m: Msg) => {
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
                  onClick={() => openPreview(m)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPreview(m); } }}
                >
                  <p className="msg-text">{m.text}</p>
                  <div className="msg-actions">
                    <button type="button" className="msg-btn" onClick={(e) => { e.stopPropagation(); copyText(m.text, m.id); }}>
                      {copiedId === m.id ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}
                    </button>
                    <button type="button" className="msg-btn msg-btn-share" onClick={(e) => { e.stopPropagation(); shareText(m.text, m.id); }}>
                      <Share2 size={13} /> Share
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

      <PreviewModal
        target={preview}
        onClose={() => setPreview(null)}
        onToast={flashToast}
        onCopy={(text) => copyText(text)}
        onShare={(text) => shareText(text)}
      />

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
