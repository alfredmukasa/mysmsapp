import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sign } from '../../e2e/pretend-stripe.mjs';
import { passMessagesOn, testKey } from '../../scripts/stripe.mjs';

describe('real Stripe on this machine', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('uses a test key, and never a live one', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stripe-'));
    expect(testKey(root)).toBeUndefined();
    const say = (text: string) => { fs.writeFileSync(path.join(root, '.env.stripe.local'), text); return testKey(root); };
    expect(say('# mine\nSTRIPE_SECRET_KEY="sk_test_abc"\n')).toBe('sk_test_abc');
    expect(say('STRIPE_SECRET_KEY=\n')).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    expect([say('STRIPE_SECRET_KEY=sk_live_abc'), say('STRIPE_SECRET_KEY=rk_live_abc')]).toEqual([undefined, undefined]);
    expect(warn.mock.calls.flat().join()).not.toContain('abc');
    fs.rmSync(root, { recursive: true });
  });

  it('hands over each message once, signed and oldest first, and tries again when the app was not ready', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const got: string[] = []; let up = false; let stripeUp = true;
    vi.stubGlobal('fetch', vi.fn(async (to: string, init: { headers: Record<string, string>; body?: string }) => {
      if (to.startsWith('https://api.stripe.com/v1/events?')) return stripeUp ? Response.json({ data: [{ id: 'evt_2' }, { id: 'evt_1' }] }) : new Response('', { status: 500 });
      expect(to).toBe('http://localhost:1/api/billing/webhook');
      expect(init.headers.Authorization).toBeUndefined(); // the key goes to Stripe only
      const at = Number(/^t=(\d+)/.exec(init.headers['stripe-signature'])![1]);
      expect(init.headers['stripe-signature']).toBe(await sign(init.body!, 'whsec_x', at));
      if (up) got.push(JSON.parse(init.body!).id);
      return new Response('', { status: up ? 200 : 502 });
    }));
    const stop = passMessagesOn({ key: 'sk_test_abc', secret: 'whsec_x', app: () => 'http://localhost:1', every: 10 });
    const turn = async () => { vi.advanceTimersByTime(10); await new Promise((r) => { setTimeout(r, 25); }); };
    await turn(); expect(got).toEqual([]);
    up = true; await turn(); await turn(); expect(got).toEqual(['evt_1', 'evt_2']);
    stripeUp = false; await turn(); stripeUp = true; await turn(); expect(got).toEqual(['evt_1', 'evt_2']);
    stop();
  });
});
