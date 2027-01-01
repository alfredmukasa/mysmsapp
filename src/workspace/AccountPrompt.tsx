import { AnimatePresence, motion } from 'framer-motion';
import { LockKeyhole, X } from 'lucide-react';
import React, { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { clearNeed, clearOusted, useNeed, useOusted } from '../api/client';
import { withNext } from './account';

/** Appears when a tool needs an account or the plan, with the one button that sorts it out. */
export function AccountPrompt() {
  const wanted = useNeed();
  const ousted = useOusted();
  const { pathname } = useLocation();
  useEffect(() => clearNeed, [pathname]);
  // Signed out from another device. What was open stays open; the sign-in page says it by itself.
  const need = ousted ? (pathname === '/signin' ? null : { code: 'signin', message: 'You were signed out on this device.' }) : wanted;
  const signIn = need?.code === 'signin';
  if (ousted && !need) return null; // at once, or both would say it while this one fades
  return (
    <AnimatePresence>
      {need && (
        <motion.aside className="acc-prompt" role="alert" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }} transition={{ duration: 0.22, ease: 'easeOut' }}>
          <LockKeyhole size={18} strokeWidth={1.8} aria-hidden="true" />
          <p>{need.message}</p>
          <Link className="ws-btn" to={signIn ? withNext('/signin', pathname) : '/pricing'}>{signIn ? 'Sign in' : 'See the plan'}</Link>
          <button type="button" className="ws-x" aria-label="Close" onClick={() => { clearNeed(); clearOusted(); }}><X size={16} /></button>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
