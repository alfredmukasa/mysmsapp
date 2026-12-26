import { Check, CloudAlert, CloudUpload, X } from 'lucide-react';
import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { closeSaving, useSaving } from '../api/saving';

/** A small line in the corner while finished files are being saved. Goes away by itself when it worked. */
export function SaveNotice() {
  const saving = useSaving();
  useEffect(() => {
    if (saving?.state !== 'done') return undefined;
    const timer = window.setTimeout(closeSaving, 4000);
    return () => window.clearTimeout(timer);
  }, [saving]);
  if (!saving) return null;
  const Icon = { saving: CloudUpload, done: Check, failed: CloudAlert }[saving.state];
  return (
    <aside className="acc-prompt ac-saving" role={saving.state === 'failed' ? 'alert' : 'status'}>
      <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
      <p>{saving.text}</p>
      {saving.full && <Link className="ws-btn" to="/account" onClick={closeSaving}>Open storage</Link>}
      {saving.state !== 'saving' && <button type="button" className="ws-x" aria-label="Close" onClick={closeSaving}><X size={16} /></button>}
    </aside>
  );
}
