import { afterEach, expect, it, vi } from 'vitest';
import { sweep } from '../src/sweep.ts';
import { body } from './helpers.ts';
import { Guest, keys, sam, share, sharing, show, upload } from './sharing.ts';

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

it('goes from the sender, through the check, to the person who was invited, and is deleted at its end', async () => {
  const app = await sharing();
  const t = await upload(app, { 'report.pdf': 'the whole file', 'photo.jpg': 'a photo' });
  expect((await show(app, t.id)).status).toBe('queued');
  expect(app.mails).toHaveLength(0);
  expect(await keys(app.env.APPROVED, t.id)).toEqual([]);
  await app.drain();
  const ready = await show(app, t.id);
  expect(ready).toMatchObject({ status: 'ready', count: 2, people: [{ email: 'rita@example.test', state: 'invited' }] });
  expect(await keys(app.env.QUARANTINE, t.id)).toEqual([]);
  expect(await keys(app.env.APPROVED, t.id)).toHaveLength(2);

  const rita = await new Guest(app).enter();
  const seen = await body(rita.call());
  expect(seen).toMatchObject({ state: 'open', from: 'sam@example.test', files: [{ name: 'report.pdf', left: 5 }, { name: 'photo.jpg' }] });
  expect(await rita.take(seen.files[0].id)).toBe('the whole file');
  expect((await show(app, t.id)).people[0]).toMatchObject({ started: 1, done: 1 });

  vi.useFakeTimers({ toFake: ['Date'], now: ready.expires });
  expect((await rita.get(seen.files[0].id)).status).toBe(410);
  await sweep(app.env, Date.now());
  await app.drain();
  expect(await keys(app.env.APPROVED, t.id)).toEqual([]);
  expect(await show(app, t.id)).toMatchObject({ status: 'expired', removal: { state: 'done' } });
});

it('shares nothing that was not found clean', async () => {
  const app = await sharing();
  app.scanner.report = { verdict: 'detected', reason: 'found' };
  const t = await share(app);
  expect(await show(app, t.id, sam)).toMatchObject({ status: 'blocked', why: 'detected' });
  expect(app.mails.filter((m) => m.to === 'rita@example.test')).toEqual([]);
});
