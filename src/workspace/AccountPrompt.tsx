import { AnimatePresence, motion } from 'framer-motion';
import { LockKeyhole, X } from 'lucide-react';
import React, { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { clearNeed, useNeed } from '../api/client';
import { withNext } from './account';

/** Appears when a tool needs an account or the plan, with the one button that sorts it out. */
export function AccountPrompt() {
  const need = useNeed();
  const { pathname } = useLocation();
  useEffect(() => clearNeed, [pathname]);
  const signIn = need?.code === 'signin';
  return (
    <AnimatePresence>
      {need && (
        <motion.aside className="acc-prompt" role="alert" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 24 }} transition={{ duration: 0.22, ease: 'easeOut' }}>
          <LockKeyhole size={18} strokeWidth={1.8} aria-hidden="true" />
          <p>{need.message}</p>
          <Link className="ws-btn" to={signIn ? withNext('/signin', pathname) : '/account'}>{signIn ? 'Sign in' : 'See the plan'}</Link>
          <button type="button" className="ws-x" aria-label="Close" onClick={clearNeed}><X size={16} /></button>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
