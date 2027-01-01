import { Check, LoaderCircle, Monitor, Smartphone } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { say } from './account';

type Device = { id: string; name: string; here: boolean; since: number; used: number };
/** The server notes when a sign-in was last used about once a day, so this never claims to know the hour. */
const lastUsed = (ms: number) => {
  const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / 86_400_000);
  return days <= 1 ? 'Used in the last day or so' : `Last used ${new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}`;
};

/** Everywhere this account is signed in. A device that is signed out leaves the list, which is the proof that it worked. */
export function Devices() {
  const [list, setList] = useState<Device[] | null>(null);
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => api<{ devices: Device[] }>('/account/devices').then((r) => setList(r.devices)).catch((e) => setError(say(e))), []);
  useEffect(() => { void load(); }, [load]);

  const signOut = async (device?: Device) => {
    if (busy) return;
    setBusy(device?.id ?? 'all'); setError(''); setDone('');
    try {
      const { count } = await api<{ count: number }>('/account/devices/sign-out', { method: 'POST', json: device ? { id: device.id } : { others: true } });
      await load();
      setDone(device ? `${device.name} is signed out.` : count === 1 ? '1 device is signed out.' : `${count} devices are signed out.`);
    } catch (e) { setError(say(e)); } finally { setBusy(''); }
  };

  const others = list?.filter((d) => !d.here) ?? [];
  return (
    <div className="ac-devices">
      <h3 className="ac-sub">Signed in on</h3>
      {!list && !error && <p className="ac-muted" role="status">Loading…</p>}
      {list && (
        <ul className="ac-rows">
          {list.map((d) => (
            <li key={d.id} className="ac-device">
              {/iPhone|iPad|Android|Phone/.test(d.name) ? <Smartphone size={19} strokeWidth={1.6} aria-hidden="true" /> : <Monitor size={19} strokeWidth={1.6} aria-hidden="true" />}
              <span><b>{d.name}</b><small>{d.here ? 'This device' : lastUsed(d.used)}</small></span>
              {!d.here && <button type="button" className="ws-ghost" disabled={Boolean(busy)} aria-label={`Sign out ${d.name}`} onClick={() => signOut(d)}>{busy === d.id && <LoaderCircle className="tw-spin" size={15} aria-hidden="true" />}Sign out</button>}
            </li>
          ))}
        </ul>
      )}
      {others.length > 1 && <button type="button" className="ws-ghost" disabled={Boolean(busy)} onClick={() => signOut()}>{busy === 'all' && <LoaderCircle className="tw-spin" size={15} aria-hidden="true" />}Sign out all other devices</button>}
      <p className="ac-done" role="status">{done && <><Check size={17} strokeWidth={2.2} aria-hidden="true" /> {done}</>}</p>
      {error && <p className="ws-notice" role="alert">{error}</p>}
    </div>
  );
}
