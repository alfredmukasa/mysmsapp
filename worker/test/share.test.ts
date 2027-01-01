import { describe, expect, it } from 'vitest';
import { setup } from './helpers.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
// Minimal valid JPEG header (FF D8 FF ...) — imageType() only inspects the magic bytes.
const jpegBytes = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

function shareForm(over: { name?: string; text?: string; card?: Uint8Array[]; type?: string } = {}) {
  const form = new FormData();
  form.set('name', over.name ?? 'Ana');
  form.set('text', over.text ?? 'You mean the world to me.');
  if (over.card !== null) {
    form.set('card', new File(over.card ?? [jpegBytes()], 'card.jpg', { type: over.type ?? 'image/jpeg' }));
  }
  return form;
}

describe('shares', () => {
  it('a link passed on with www in front leads to the address without it', async () => {
    const { call } = setup();
    const www = { user: null, origin: 'https://www.app.example.test' };
    const r = await call('/s/abc?x=1', www);
    expect([r.status, r.headers.get('location')]).toEqual([301, 'https://app.example.test/s/abc?x=1']);
    expect((await call('/api/health', www)).status).toBe(200);
  });

  it('creates a share, then serves its page and card without signing in', async () => {
    const { call } = setup();
    const res = await call('/api/share', { method: 'POST', body: shareForm(), user: null });
    expect(res.status).toBe(201);
    const { id, url } = (await res.json()) as { id: string; url: string };
    expect(id).toMatch(/^[0-9a-f]{40}$/);
    expect(url).toContain(`/s/${id}`);

    // The public page carries Open Graph tags that point social crawlers at the card image.
    const page = await call(`/s/${id}`, { user: null });
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('og:image');
    expect(html).toContain(`/s/${id}/card`);
    expect(html).toContain('A message from Ana');

    // The card image itself.
    const card = await call(`/s/${id}/card`, { user: null });
    expect(card.status).toBe(200);
    expect(card.headers.get('content-type')).toBe('image/jpeg');
  });

  it('rejects a non-image card', async () => {
    const { call } = setup();
    const res = await call('/api/share', {
      method: 'POST', user: null,
      body: shareForm({ card: [new Uint8Array([1, 2, 3, 4])] }),
    });
    expect(res.status).toBe(415);
  });

  it('rejects a missing card and an empty message', async () => {
    const { call } = setup();
    const noCard = await call('/api/share', { method: 'POST', user: null, body: shareForm({ card: null as unknown as Uint8Array[] }) });
    expect(noCard.status).toBe(400);
    const empty = await call('/api/share', { method: 'POST', user: null, body: shareForm({ text: '   ' }) });
    expect(empty.status).toBe(400);
  });

  it('rejects a cross-site request', async () => {
    const { call } = setup();
    const res = await call('/api/share', {
      method: 'POST', user: null, body: shareForm(),
      headers: { origin: 'https://evil.test' },
    });
    expect(res.status).toBe(403);
  });

  it('shows a page, not JSON, for a link that was cut short', async () => {
    const { call } = setup();
    const res = await call('/s/abc123', { user: null });
    expect(res.status).toBe(410);
    expect(res.headers.get('content-type')).toContain('text/html');
  });

  it('counts a whole IPv6 connection as one visitor, and other visitors separately', async () => {
    const { call, env } = setup();
    const from = (ip: string) => call('/api/share', { method: 'POST', user: null, body: shareForm(), headers: { 'cf-connecting-ip': ip } }).then((r) => r.status);
    expect(await from('2001:db8:1:200::1')).toBe(201);
    await env.DB.prepare(`UPDATE usage_daily SET count = 50 WHERE user_id LIKE 'ip:%'`).run(); // that visitor is now at the limit
    expect(await from('2001:db8:1:200::2')).toBe(429); // another address
    expect(await from('2001:db8:1:2ff:abcd::9')).toBe(429); // another network of the same connection
    expect(await from('2001:db8:1:300::1')).toBe(201); // somebody else
    expect(await from('203.0.113.9')).toBe(201);
  });

  it('stops at the limit for the whole site, however many visitors there are', async () => {
    const { call } = setup({ SHARE_SITE_DAILY: '3' });
    const statuses = [];
    for (let i = 1; i <= 5; i += 1) statuses.push((await call('/api/share', { method: 'POST', user: null, body: shareForm(), headers: { 'cf-connecting-ip': `198.51.100.${i}` } })).status);
    expect(statuses).toEqual([201, 201, 201, 429, 429]);
  });

  it('sweeps expired shares: the page is gone (410) and the R2 object is deleted', async () => {
    const { call, env } = setup();
    const res = await call('/api/share', { method: 'POST', body: shareForm(), user: null });
    const { id } = (await res.json()) as { id: string };
    expect(await env.FILES.get(`shares/${id}`)).not.toBeNull();

    const { sweep } = await import('../src/sweep.ts');
    await sweep(env, Date.now() + 2 * DAY_MS);

    const page = await call(`/s/${id}`, { user: null });
    expect(page.status).toBe(410);
    expect(await env.FILES.get(`shares/${id}`)).toBeNull();
    expect(await call(`/s/${id}/card`, { user: null }).then((r) => r.status)).toBe(404);
  });
});
