import { describe, expect, it } from 'vitest';
import { deviceName } from '../src/devices.ts';
import { body, person, setup } from './helpers.ts';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
type Device = { id: string; name: string; here: boolean };

describe('signing out other devices', () => {
  const start = async () => {
    const app = setup();
    const here = await app.who('ana@example.test');
    const phone = await person(app.env, 'ana@example.test');
    const tablet = await person(app.env, 'ana@example.test');
    const other = await person(app.env, 'ben@example.test');
    await app.env.DB.prepare('UPDATE session SET userAgent = ?').bind(MAC).run();
    const as = (who: { cookie: string }, path: string, init: RequestInit = {}) => app.call(path, { ...init, user: null, headers: { cookie: who.cookie, 'content-type': 'application/json' } });
    const list = async (who: { cookie: string }) => (await body<{ devices: Device[] }>(as(who, '/api/account/devices'))).devices;
    const out = (who: { cookie: string }, what: object) => as(who, '/api/account/devices/sign-out', { method: 'POST', body: JSON.stringify(what) });
    return { app, here, phone, tablet, other, as, list, out };
  };

  it('lists every place, with this one first, and never a token', async () => {
    const { here, list, as } = await start();
    const all = await list(here);
    expect(all.map((d) => [d.name, d.here])).toEqual([['Chrome on Mac', true], ['Chrome on Mac', false], ['Chrome on Mac', false]]);
    const token = decodeURIComponent(here.cookie.split('=')[1]).split('.')[0];
    expect(await (await as(here, '/api/account/devices')).text()).not.toContain(token);
  });

  it('signs out one place at once, and says so', async () => {
    const { here, phone, tablet, list, out, as } = await start();
    const target = (await list(phone)).find((d) => d.here)!;
    expect(await body(out(here, { id: target.id }))).toMatchObject({ ok: true, count: 1 });
    expect((await as(phone, '/api/account')).status).toBe(401);
    expect((await as(tablet, '/api/account')).status).toBe(200);
    expect(await list(here)).toHaveLength(2);
    expect(await body(out(here, { id: target.id }))).toMatchObject({ count: 0 }); // already gone
  });

  it('signs out everywhere else, and nobody else’s account', async () => {
    const { here, phone, tablet, other, out, as, list } = await start();
    const theirs = (await list(other))[0];
    expect(await body(out(here, { id: theirs.id }))).toMatchObject({ count: 0 });
    expect(await body(out(here, { others: true }))).toMatchObject({ count: 2 });
    expect(await Promise.all([here, phone, tablet, other].map(async (w) => (await as(w, '/api/account')).status))).toEqual([200, 401, 401, 200]);
  });

  it('refuses this device, an empty request, and another site', async () => {
    const { app, here, list, out } = await start();
    expect((await out(here, { id: (await list(here))[0].id })).status).toBe(400);
    expect((await out(here, {})).status).toBe(400);
    expect((await app.call('/api/account/devices/sign-out', { method: 'POST', body: '{"others":true}', headers: { 'content-type': 'application/json', origin: 'https://evil.example' } })).status).toBe(403);
    expect((await app.call('/api/account/devices', { user: null })).status).toBe(401);
  });

  it('names devices plainly', () => {
    expect([MAC, 'Mozilla/5.0 (iPhone; CPU iPhone OS 20_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/20.0 Mobile/15E148 Safari/604.1',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
      'Mozilla/5.0 (Linux; Android 16; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36',
      'okhttp/4.12.0', 'Expo/1 CFNetwork/3826 Darwin/27.0.0', ''].map(deviceName)).toEqual(['Chrome on Mac', 'Safari on iPhone', 'Edge on Windows', 'Samsung Internet on Android', 'Phone app', 'Phone app', 'Unknown device']);
  });
});
