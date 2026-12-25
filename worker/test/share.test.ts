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
