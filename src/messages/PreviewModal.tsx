import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Copy, Download, Link2, Loader2, Share2, Trash2, Upload, X } from 'lucide-react';
import { MessageBubble } from './MessageBubble';
import { canShareLink, createShare } from '../api/client';
import { noteDone } from '../workspace/activity';
import { composeCard } from './shareCard';
import {
  type Cat, type Personal, type TextSize,
  COLORS, FONTS, OCCASIONS, defaultPersonal, fileToSmallDataUrl, fontStack, inkFor, occasionById,
} from './data';

export type PreviewTarget = { text: string; cat: Cat } | null;

const SIZES: { id: TextSize; label: string }[] = [
  { id: 'sm', label: 'S' }, { id: 'md', label: 'M' }, { id: 'lg', label: 'L' },
];
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export const PreviewModal = ({
  target, onClose, onToast, onCopy, onShare,
}: {
  target: PreviewTarget;
  onClose: () => void;
  onToast: (s: string) => void;
  onCopy: (text: string) => void;
  onShare: (text: string) => void;
}) => {
  const [personal, setPersonal] = useState<Personal>(defaultPersonal);
  const [text, setText] = useState('');
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [link, setLink] = useState(''); // the /s/:id URL, once created
  const fileRef = useRef<HTMLInputElement>(null);

  // Load the chosen message when the modal opens; reset personalization each time.
  useEffect(() => {
    if (target) { setText(target.text); setPersonal(defaultPersonal()); setCopied(false); setLink(''); }
  }, [target]);

  // Close on Escape, and lock background scroll while open.
  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [target, onClose]);

  // Any change to the message or its look invalidates a previously made link.
  const set = (patch: Partial<Personal>) => { setLink(''); setPersonal((p) => ({ ...p, ...patch })); };
  const editText = (v: string) => { setLink(''); setText(v); };

  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { onToast('Please choose an image file.'); return; }
    if (file.size > MAX_PHOTO_BYTES) { onToast('That image is too large (max 8 MB).'); return; }
    try { set({ photo: await fileToSmallDataUrl(file) }); }
    catch { onToast('Could not use that image.'); }
  };

  const copy = () => {
    onCopy(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const cardInput = () => ({
    text,
    name: personal.name,
    bubbleColor: personal.color,
    ink: inkFor(personal.color),
    photo: personal.photo,
    catEmoji: target?.cat.emoji ?? '✨',
    occasionEmoji: occasionById(personal.occasion).emoji,
    font: fontStack(personal.font),
    size: personal.size,
  });

  const copyLink = async (url: string, silent = false) => {
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 1400);
    } catch {
      if (!silent) onToast('Copy failed — select the link and copy it.');
    }
  };

  // Native share, called directly from a fresh tap so mobile browsers (iOS Safari) keep the
  // user-activation needed to open the share sheet. Only AbortError (user dismissed) is silent.
  const nativeShare = async (url: string) => {
    try { await navigator.share?.({ text, url }); }
    catch (e) { if ((e as Error)?.name !== 'AbortError') onToast('Share failed — use Copy link.'); }
  };

  // Create a real shareable link: compose the card, upload it, then surface the /s/:id URL in
  // the sheet (and copy it) so it's never lost, even if native share isn't available or fails.
  // Without the Worker API (plain `npm run dev`) fall back to sharing the plain text.
  const share = async () => {
    if (!text.trim()) { onToast('Write a message first.'); return; }
    if (!canShareLink) { onShare(text); return; }
    setSharing(true);
    try {
      const blob = await composeCard(cardInput());
      const form = new FormData();
      form.set('name', personal.name);
      form.set('text', text);
      form.set('card', blob, 'card.jpg');
      const { url } = await createShare(form);
      setLink(url);
      void noteDone('messages', 'Share link made', 'A message card');
      await copyLink(url, true); // best-effort auto-copy; the link also shows in the sheet
    } catch {
      onToast('Could not create a link. Try Copy for the text.');
    } finally {
      setSharing(false);
    }
  };

  const saveImage = async () => {
    if (!text.trim()) { onToast('Write a message first.'); return; }
    setSharing(true);
    try {
      const blob = await composeCard(cardInput());
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'my-sms-message.jpg';
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      void noteDone('messages', 'Picture saved', 'my-sms-message.jpg', [{ blob }]);
      onToast('Image saved.');
    } catch {
      onToast('Could not create the image.');
    } finally {
      setSharing(false);
    }
  };

  return (
    <AnimatePresence>
      {target && (
        <motion.div
          className="mp-overlay"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
        >
          <motion.div
            className="mp-sheet"
            role="dialog" aria-modal="true" aria-label="Preview and personalize your message"
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
          >
            <header className="mp-head">
              <div>
                <h2>Preview &amp; personalize</h2>
                <p>See how your message will look, then make it yours.</p>
              </div>
              <button type="button" className="mp-close" onClick={onClose} aria-label="Close">
                <X size={20} />
              </button>
            </header>

            <div className="mp-body">
              {/* ---- live preview ---- */}
              <div className="mp-stage">
                <div className="mp-stage-inner">
                  <MessageBubble text={text || '…'} cat={target.cat} personal={personal} />
                </div>
                <span className="mp-stage-hint">Live preview</span>
              </div>

              {/* ---- controls ---- */}
              <div className="mp-controls">
                <label className="mp-field">
                  <span className="mp-label">Your name</span>
                  <input
                    className="mp-input" type="text" value={personal.name} maxLength={40}
                    placeholder="e.g. Alfred" onChange={(e) => set({ name: e.target.value })}
                  />
                </label>

                <div className="mp-field">
                  <span className="mp-label">Your photo <em>(optional — your category badge is used if empty)</em></span>
                  <div className="mp-photo-row">
                    <span className="mp-photo-thumb">
                      {personal.photo ? <img src={personal.photo} alt="" /> : <span className="mp-photo-empty">No photo</span>}
                    </span>
                    <input
                      ref={fileRef} type="file" accept="image/*" hidden
                      onChange={(e) => { pickPhoto(e.target.files?.[0]); e.target.value = ''; }}
                    />
                    <button type="button" className="mp-btn" onClick={() => fileRef.current?.click()}>
                      <Upload size={15} /> {personal.photo ? 'Change' : 'Upload'}
                    </button>
                    {personal.photo && (
                      <button type="button" className="mp-btn" onClick={() => set({ photo: null })}>
                        <Trash2 size={15} /> Remove
                      </button>
                    )}
                  </div>
                  <span className="mp-note">Photos are temporary — used only to preview and share.</span>
                </div>

                <label className="mp-field">
                  <span className="mp-label">Message <em>(edit it or write your own)</em></span>
                  <textarea
                    className="mp-input mp-textarea" value={text} maxLength={400} rows={3}
                    onChange={(e) => editText(e.target.value)}
                  />
                </label>

                <div className="mp-field">
                  <span className="mp-label">Occasion</span>
                  <div className="mp-chips">
                    {OCCASIONS.map((o) => (
                      <button
                        key={o.id} type="button"
                        className={`mp-chip${personal.occasion === o.id ? ' is-on' : ''}`}
                        onClick={() => set({ occasion: o.id, ...(o.color ? { color: o.color } : {}) })}
                      >
                        {o.emoji && <span aria-hidden="true">{o.emoji}</span>} {o.name}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mp-field">
                  <span className="mp-label">Bubble colour</span>
                  <div className="mp-swatches">
                    {COLORS.map((c) => (
                      <button
                        key={c} type="button" aria-label={`Colour ${c}`}
                        className={`mp-swatch${personal.color.toLowerCase() === c ? ' is-on' : ''}`}
                        style={{ background: c, color: inkFor(c) }}
                        onClick={() => set({ color: c })}
                      >
                        {personal.color.toLowerCase() === c && <Check size={14} />}
                      </button>
                    ))}
                    <label className="mp-swatch mp-swatch-custom" aria-label="Custom colour">
                      <input type="color" value={personal.color} onChange={(e) => set({ color: e.target.value })} />
                    </label>
                  </div>
                </div>

                <div className="mp-grid2">
                  <div className="mp-field">
                    <span className="mp-label">Text size</span>
                    <div className="mp-seg">
                      {SIZES.map((s) => (
                        <button
                          key={s.id} type="button"
                          className={`mp-seg-btn${personal.size === s.id ? ' is-on' : ''}`}
                          onClick={() => set({ size: s.id })}
                        >{s.label}</button>
                      ))}
                    </div>
                  </div>
                  <label className="mp-field">
                    <span className="mp-label">Font</span>
                    <select className="mp-input mp-select" value={personal.font} onChange={(e) => set({ font: e.target.value })}>
                      {FONTS.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                    </select>
                  </label>
                </div>
              </div>
            </div>

            {link && (
              <div className="mp-linkbar">
                <Link2 size={16} className="mp-linkbar-icon" aria-hidden="true" />
                <input className="mp-linkbar-input" type="text" value={link} readOnly onFocus={(e) => e.target.select()} />
                <button type="button" className="mp-btn" onClick={() => copyLink(link)}>
                  {linkCopied ? <><Check size={15} /> Copied</> : <><Copy size={15} /> Copy link</>}
                </button>
                {typeof navigator !== 'undefined' && 'share' in navigator && (
                  <button type="button" className="mp-btn mp-btn-primary" onClick={() => nativeShare(link)}>
                    <Share2 size={15} /> Share
                  </button>
                )}
              </div>
            )}

            <footer className="mp-foot">
              <span className="mp-foot-note">
                {link ? '✓ Link ready — copy or share it above' : `${occasionById(personal.occasion).emoji} Ready to send`}
              </span>
              <div className="mp-foot-actions">
                <button type="button" className="mp-btn" onClick={copy} disabled={sharing}>
                  {copied ? <><Check size={16} /> Copied</> : <><Copy size={16} /> Copy</>}
                </button>
                <button type="button" className="mp-btn" onClick={saveImage} disabled={sharing}>
                  <Download size={16} /> Save image
                </button>
                <button type="button" className="mp-btn mp-btn-primary" onClick={share} disabled={sharing}>
                  {sharing ? <><Loader2 size={16} className="mp-spin" /> Working…</>
                    : link ? <><Link2 size={16} /> New link</>
                    : <><Share2 size={16} /> Share</>}
                </button>
              </div>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
