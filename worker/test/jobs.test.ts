import { runInDurableObject } from 'cloudflare:test';
import { exports } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import worker, { dispatch } from '../src/index.ts';
import type { MediaContainer } from '../src/container.ts';
import { claim, heartbeat, loadJob, requeue } from '../src/jobs.ts';
import { PART_SIZE } from '../src/uploads.ts';
import { sweep } from '../src/sweep.ts';
import { body, captureLogs, setup } from './helpers.ts';

type App = ReturnType<typeof setup>;
const BEN = { user: 'ben@example.test' };
const bytes = (n: number, fill = 7) => new Uint8Array(n).fill(fill);
const put = (app: App, id: string, n: number, data: Uint8Array, init = {}) =>
  app.call(`/api/uploads/${id}/parts/${n}`, { method: 'PUT', body: data as BodyInit, ...init, headers: { 'content-length': String(data.byteLength) } });
async function upload(app: App, size = 1000, purpose = 'transcribe', name = 'talk.mp4', init = {}) {
  const { id, parts } = await body(app.post('/api/uploads', { purpose, name, size }, init));
  for (let n = 1; n <= parts; n += 1) expect((await put(app, id, n, bytes(n < parts ? PART_SIZE : size - (parts - 1) * PART_SIZE), init)).status).toBe(200);
  expect((await app.post(`/api/uploads/${id}/complete`, {}, init)).status).toBe(200);
  return id as string;
}
/** Start a job and leave its event stream, as closing the tab would. */
async function start(app: App, input: object, init = {}) {
  const abort = new AbortController();
  const r = await app.post('/api/media/transcribe', input, { signal: abort.signal, ...init });
  if (r.status !== 200) return { status: r.status, id: '' };
  const reader = r.body!.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  await reader.cancel();
  return { status: 200, id: JSON.parse(first.split('data: ')[1]).id as string };
}
const LINK = { url: 'https://example.com/a.mp4' };

describe('uploads', () => {
  it('stores a multi-part file byte for byte', async () => {
    const app = setup();
    const size = PART_SIZE * 2 + 123;
    const id = await upload(app, size);
    const object = await app.env.FILES.get(`uploads/${id}`);
    expect(object!.size).toBe(size);
    expect(new Uint8Array(await object!.arrayBuffer()).every((b) => b === 7)).toBe(true);
    expect((await app.post(`/api/uploads/${id}/complete`, {})).status).toBe(200); // safe to repeat
  });

  it('resumes after an interruption and allows a part to be sent again', async () => {
    const app = setup();
    const size = PART_SIZE + 10;
    const { id } = await body(app.post('/api/uploads', { purpose: 'transcribe', name: 'a.mp4', size }));
    await put(app, id, 2, bytes(10, 1));
    expect((await body(app.call(`/api/uploads/${id}`))).received).toEqual([2]);
    expect((await app.post(`/api/uploads/${id}/complete`, {})).status).toBe(409);
    await put(app, id, 1, bytes(PART_SIZE));
    await put(app, id, 2, bytes(10, 9));
    expect((await app.post(`/api/uploads/${id}/complete`, {})).status).toBe(200);
    expect(new Uint8Array(await (await app.env.FILES.get(`uploads/${id}`))!.arrayBuffer()).at(-1)).toBe(9);
  });

  it('checks type, size and part boundaries', async () => {
    const app = setup({ MAX_TRANSCRIBE_MB: '1024', MAX_CONVERT_MB: '100' });
    const make = (o: object) => app.post('/api/uploads', { purpose: 'transcribe', name: 'a.mp4', size: 10, ...o }).then((r) => r.status);
    expect(await make({ size: 1024 ** 3 })).toBe(201);
    expect(await make({ size: 1024 ** 3 + 1 })).toBe(413);
    expect(await make({ purpose: 'convert', name: 'a.docx', size: 100 * 1024 ** 2 })).toBe(201);
    expect(await make({ purpose: 'convert', name: 'a.docx', size: 100 * 1024 ** 2 + 1 })).toBe(413);
    for (const o of [{ size: 0 }, { size: -1 }, { size: 1.5 }, { size: 'x' }, { purpose: 'other' }]) expect(await make(o), JSON.stringify(o)).toBe(400);
    for (const o of [{ name: 'a.exe' }, { name: 'a' }, { purpose: 'convert', name: 'a.svg' }]) expect(await make(o), JSON.stringify(o)).toBe(415);
    const { id } = await body(app.post('/api/uploads', { purpose: 'transcribe', name: 'a.mp4', size: 10 }));
    expect((await put(app, id, 1, bytes(9))).status).toBe(400);
    expect((await put(app, id, 2, bytes(10))).status).toBe(400);
  });

  it('limits unfinished uploads per person', async () => {
    const app = setup();
    const statuses = (await Promise.all(Array.from({ length: 8 }, () => app.post('/api/uploads', { purpose: 'transcribe', name: 'a.mp4', size: 10 })))).map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(5);
  });

  it('is private to its owner and ignores client-supplied keys', async () => {
    const app = setup();
    const id = await upload(app);
    expect((await app.call(`/api/uploads/${id}`, BEN)).status).toBe(404);
    expect((await put(app, id, 1, bytes(1000), BEN)).status).toBe(404);
    expect((await app.call(`/api/uploads/${id}`, { method: 'DELETE', ...BEN })).status).toBe(404);
    expect((await start(app, { uploadId: id }, BEN)).status).toBe(404);
    expect((await app.post('/api/convert-to-image', { uploadId: id, key: `uploads/${id}` }, BEN)).status).toBe(404);
    expect((await start(app, { uploadId: '../results/x', r2_key: 'uploads/x' })).status).toBe(404);
  });

  it('cancels, expires and cleans up', async () => {
    const app = setup();
    const cancelled = await upload(app);
    expect((await app.call(`/api/uploads/${cancelled}`, { method: 'DELETE' })).status).toBe(200);
    const expired = await upload(app);
    const { id: open } = await body(app.post('/api/uploads', { purpose: 'transcribe', name: 'a.mp4', size: 10 }));
    await app.env.DB.prepare('UPDATE uploads SET expires_at = 1').run();
    expect((await put(app, open, 1, bytes(10))).status).toBe(410);
    expect((await start(app, { uploadId: expired })).status).toBe(410);
    await sweep(app.env);
    expect((await app.env.FILES.list()).objects).toEqual([]);
    expect(await app.env.DB.prepare('SELECT COUNT(*) AS n FROM uploads').first()).toEqual({ n: 0 });
  });
});

describe('conversion of uploaded files', () => {
  it('streams the stored file to the container, then deletes it', async () => {
    const app = setup();
    const id = await upload(app, 500, 'convert', 'report.docx');
    let received = 0;
    app.runner.fetch.mockImplementationOnce(async (r: Request) => {
      received = (await r.arrayBuffer()).byteLength;
      const url = new URL(r.url);
      expect([url.pathname, url.searchParams.get('name'), url.searchParams.get('format')]).toEqual(['/internal/convert', 'report.docx', 'png']);
      return new Response('png', { headers: { 'content-type': 'image/png', 'content-disposition': 'attachment; filename="report.png"' } });
    });
    const r = await app.post('/api/convert-to-image', { uploadId: id, format: 'png' });
    expect([r.status, await r.text(), received]).toEqual([200, 'png', 500]);
    await app.settle();
    expect((await app.env.FILES.list()).objects).toEqual([]);
  });
});

describe('jobs', () => {
  it('keeps running when the browser leaves, and can be picked up again', async () => {
    const app = setup();
    const { id } = await start(app, { uploadId: await upload(app) });
    expect(app.queued).toEqual([id]);
    expect(await dispatch(id, app.env, app.ctx)).toBe('started');
    const job = (await loadJob(app.env, id))!;
    await heartbeat(app.env, id, job.runner!, 1, { phase: 'transcribe', pct: 40 });
    expect(await body(app.call(`/api/jobs/${id}`))).toMatchObject({ status: 'running', progress: { phase: 'transcribe', pct: 40 } });
    expect((await body(app.call('/api/jobs'))).jobs[0].id).toBe(id);
    expect(app.runner.cancelJob).not.toHaveBeenCalled();
    for (const path of ['', '/events', '/result']) expect((await app.call(`/api/jobs/${id}${path}`, BEN)).status).toBe(404);
    expect((await app.call(`/api/jobs/${id}`, { method: 'DELETE', ...BEN })).status).toBe(404);
    expect((await body(app.call('/api/jobs', BEN))).jobs).toEqual([]);
  });

  it('starts once however often the queue delivers it', async () => {
    const app = setup({ CONTAINER_SLOTS: '3' });
    const { id } = await start(app, LINK);
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => dispatch(id, app.env, app.ctx)));
    expect(outcomes.filter((o) => o === 'started')).toHaveLength(1);
    expect(app.runner.startJob).toHaveBeenCalledTimes(1);
    expect(await dispatch(id, app.env, app.ctx)).toBe('done');
  });

  it('gives each container one job and keeps the rest queued', async () => {
    const app = setup({ CONTAINER_SLOTS: '2' });
    const ids = [];
    for (const user of ['a', 'b', 'c']) ids.push((await start(app, LINK, { user: `${user}@example.test` })).id);
    const outcomes = [];
    for (const id of ids) outcomes.push(await dispatch(id, app.env, app.ctx));
    expect(outcomes).toEqual(['started', 'started', 'waiting']);
    expect(new Set(app.names).size).toBe(2);
  });

  it('acknowledges or retries queue messages accordingly', async () => {
    const app = setup();
    const { id } = await start(app, LINK);
    const deliver = async () => {
      const m = { body: { jobId: id }, ack: vi.fn(), retry: vi.fn() };
      await worker.queue!({ messages: [m] } as unknown as MessageBatch, app.env, app.ctx);
      return m;
    };
    app.runner.startJob.mockResolvedValueOnce('busy');
    expect((await deliver()).retry).toHaveBeenCalledWith({ delaySeconds: 15 });
    expect(await loadJob(app.env, id)).toMatchObject({ status: 'queued', attempts: 0 }); // waiting is not a failure
    expect((await deliver()).ack).toHaveBeenCalled();
    expect((await deliver()).ack).toHaveBeenCalled();
    expect(app.runner.startJob).toHaveBeenCalledTimes(2);
  });

  it('fails for good after three broken attempts, and removes the source', async () => {
    const app = setup();
    const { id } = await start(app, { uploadId: await upload(app) });
    app.runner.startJob.mockRejectedValue(new Error('container crashed'));
    expect([await dispatch(id, app.env, app.ctx), await dispatch(id, app.env, app.ctx), await dispatch(id, app.env, app.ctx)]).toEqual(['retry', 'retry', 'done']);
    expect(await body(app.call(`/api/jobs/${id}`))).toMatchObject({ status: 'failed', message: expect.stringContaining('several tries') });
    expect((await app.env.FILES.list()).objects).toEqual([]);
    expect(await (await app.call(`/api/jobs/${id}/events`)).text()).toContain('event: failed');
  });

  it('recovers expired claims and lost queue messages', async () => {
    const app = setup();
    const { id } = await start(app, LINK);
    const job = (await claim(app.env, id, 'media-0'))!;
    app.queued.length = 0;
    await sweep(app.env);
    expect(app.queued).toEqual([]);
    await sweep(app.env, Date.now() + 100_000);
    expect(app.queued).toContain(id);
    // The old runner's late reports no longer count.
    await claim(app.env, id, 'media-0');
    expect(await heartbeat(app.env, id, 'media-0', job.attempts, {})).toBe(false);
    expect(await requeue(app.env, id, job.attempts)).toBe('gone');
    await requeue(app.env, id, 2);
    app.queued.length = 0;
    await sweep(app.env, Date.now() + 200_000);
    expect(app.queued).toEqual([id]);
    await sweep(app.env, Date.now() + 25 * 3_600_000); // waited a whole day
    expect(await loadJob(app.env, id)).toMatchObject({ status: 'failed' });
  });

  it('cancels only when asked, stopping the container and deleting the file', async () => {
    const app = setup();
    const { id } = await start(app, { uploadId: await upload(app) });
    await dispatch(id, app.env, app.ctx);
    expect((await body(app.call(`/api/jobs/${id}`, { method: 'DELETE' }))).status).toBe('cancelled');
    expect(app.runner.cancelJob).toHaveBeenCalledWith(id);
    expect((await app.env.FILES.list()).objects).toEqual([]);
    expect((await body(app.call(`/api/jobs/${id}`, { method: 'DELETE' }))).status).toBe('cancelled');
    expect(await (await app.call(`/api/jobs/${id}/events`)).text()).toContain('"cancelled":true');
  });

  it('limits active and daily jobs per person', async () => {
    const app = setup({ JOBS_USER_DAILY: '3' });
    const statuses = [];
    for (let i = 0; i < 3; i += 1) statuses.push((await start(app, LINK)).status);
    expect(statuses).toEqual([200, 200, 429]);
    await app.env.DB.prepare(`UPDATE jobs SET status = 'done'`).run();
    expect((await start(app, LINK)).status).toBe(429);
  });

  it('keeps links and file names out of the logs', async () => {
    const lines = captureLogs();
    const app = setup();
    const { id } = await start(app, { url: 'https://example.com/private?token=hunter2' });
    await dispatch(id, app.env, app.ctx);
    await app.call(`/api/jobs/${id}`, { method: 'DELETE' });
    expect(lines.join('\n')).toContain('job.cancelled');
    expect(lines.join('\n')).not.toMatch(/hunter2|example\.com/);
  });
});

describe('container supervisor', () => {
  /** Run the real Durable Object code against a scripted container. */
  async function supervise(app: App, id: string, replies: Array<object | 'gone' | 'down'>) {
    const job = (await claim(app.env, id, 'media-0'))!;
    const calls: string[] = [];
    await runInDurableObject(exports.MediaContainer.getByName(`test-${id}`) as unknown as DurableObjectStub, async (instance, state) => {
      const o = instance as unknown as MediaContainer & Record<string, unknown>;
      Object.defineProperty(state, 'container', { configurable: true, value: { running: true, destroy: async () => { calls.push('destroy'); } } });
      Object.assign(o, {
        env: app.env,
        inner: async (r: Request) => {
          calls.push(`${r.method} ${new URL(r.url).pathname.split('/')[2]}${new URL(r.url).search}`);
          if (r.method === 'DELETE') return Response.json({});
          const next = replies.shift();
          if (next === 'down') throw new Error('connection refused');
          return next === 'gone' ? new Response(null, { status: 404 }) : Response.json(next);
        },
      });
      await state.storage.put('job', { jobId: id, attempt: job.attempts, runner: 'media-0', misses: 0 });
      while (replies.length) await o.alarm();
      expect(await state.storage.get('job')).toBeUndefined();
      await state.storage.deleteAlarm();
    });
    return calls;
  }

  it('copies progress out and stores the result privately', async () => {
    const app = setup();
    const { id } = await start(app, { uploadId: await upload(app) });
    await supervise(app, id, [{ status: 'running', progress: { phase: 'transcribe', pct: 50 } }, 'down', { status: 'done', result: { text: 'hello' } }]);
    expect(await body(app.call(`/api/jobs/${id}/result`))).toEqual({ text: 'hello' });
    expect((await app.call(`/api/jobs/${id}/result`, BEN)).status).toBe(404);
    const events = await (await app.call(`/api/jobs/${id}/events`)).text();
    expect(events).toContain('"pct":50');
    expect(events).toContain('event: done\ndata: {"text":"hello"}');
    expect((await app.env.FILES.list()).objects.map((o) => o.key)).toEqual([`results/${id}.json`]); // source is gone
    await app.env.DB.prepare('UPDATE jobs SET expires_at = 1').run();
    await sweep(app.env);
    expect((await app.env.FILES.list()).objects).toEqual([]);
    expect((await app.call(`/api/jobs/${id}`)).status).toBe(404);
  });

  describe('transcript parts', () => {
    const line = (n: number) => [{ start: n * 30, end: n * 30 + 5, text: `line ${n}` }];
    const running = (done: number, parts: unknown[]) => ({ status: 'running', progress: { phase: 'transcribe', done, total: 4 }, parts });
    const stored = async (app: App) => (await app.env.DB.prepare('SELECT part FROM job_parts ORDER BY part').all<{ part: number }>()).results.map((r) => r.part);
    /** The numbers of the `part` events on a stream that has ended. */
    const shown = (events: string) => [...events.matchAll(/event: part\ndata: \{"part":(\d+)/g)].map((m) => Number(m[1]));

    it('copies each part once, and a failed job still shows what it managed', async () => {
      const app = setup();
      const { id } = await start(app, LINK);
      const calls = await supervise(app, id, [running(0, []), running(2, [line(0), line(1)]), 'down', running(2, []), { status: 'failed', error: 'It broke.', progress: { phase: 'transcribe', done: 3, total: 4 }, parts: [line(2)] }]);
      expect(calls.filter((c) => c.startsWith('GET'))).toEqual(['GET jobs?from=0', 'GET jobs?from=0', 'GET jobs?from=2', 'GET jobs?from=2', 'GET jobs?from=2']);
      const events = await (await app.call(`/api/jobs/${id}/events`)).text();
      expect(shown(events)).toEqual([0, 1, 2]);
      expect(events).toContain('data: {"part":2,"segments":[{"start":60,"end":65,"text":"line 2"}]}');
      expect(events.indexOf('event: failed')).toBeGreaterThan(events.lastIndexOf('event: part'));
      expect((await app.call(`/api/jobs/${id}/events`, BEN)).status).toBe(404);
      await app.env.DB.prepare('UPDATE jobs SET expires_at = 1').run();
      await sweep(app.env);
      expect(await stored(app)).toEqual([]);
    });

    it('arrive on an open stream while the job runs, and again after reconnecting', async () => {
      const app = setup();
      const { id } = await start(app, LINK);
      const job = (await claim(app.env, id, 'media-0'))!;
      const beat = (done: number, parts: unknown[], from: number) => heartbeat(app.env, id, 'media-0', job.attempts, { phase: 'transcribe', done, total: 4 }, parts, from);
      await beat(1, [line(0)], 0);
      /** Follow a stream until it has shown this many parts, then leave. */
      const follow = async (count: number, meanwhile?: () => Promise<unknown>) => {
        const reader = (await app.call(`/api/jobs/${id}/events`)).body!.getReader();
        let text = '';
        while (shown(text).length < count) { text += new TextDecoder().decode((await reader.read()).value); if (shown(text).length === 1) { await meanwhile?.(); meanwhile = undefined; } }
        await reader.cancel();
        return shown(text);
      };
      expect(await follow(3, () => beat(3, [line(1), line(2)], 1))).toEqual([0, 1, 2]);
      // Starting over in another container sends the same parts again without repeating any.
      await requeue(app.env, id, job.attempts);
      const again = (await claim(app.env, id, 'media-0'))!;
      expect(await beat(4, [line(3)], 3)).toBe(false); // the old attempt can no longer add any
      await heartbeat(app.env, id, 'media-0', again.attempts, { phase: 'transcribe', done: 1, total: 4 }, [line(0)], 0);
      expect(await follow(3)).toEqual([0, 1, 2]);
    });

    it('are deleted once the full result is stored, and when cancelled', async () => {
      const app = setup();
      const a = await start(app, LINK);
      await supervise(app, a.id, [running(1, [line(0)]), { status: 'done', result: { text: 'all of it' }, parts: [line(1)] }]);
      expect(await stored(app)).toEqual([]);
      expect(shown(await (await app.call(`/api/jobs/${a.id}/events`)).text())).toEqual([]);
      const b = await start(app, LINK);
      const job = (await claim(app.env, b.id, 'media-0'))!;
      await heartbeat(app.env, b.id, 'media-0', job.attempts, {}, [line(0)]);
      expect(await stored(app)).toEqual([0]);
      await app.call(`/api/jobs/${b.id}`, { method: 'DELETE' });
      expect(await stored(app)).toEqual([]);
    });
  });

  it('requeues a job the container forgot after a restart', async () => {
    const app = setup();
    const { id } = await start(app, LINK);
    app.queued.length = 0;
    await supervise(app, id, ['gone']);
    expect(await loadJob(app.env, id)).toMatchObject({ status: 'queued', attempts: 1 });
    expect(app.queued).toEqual([id]);
  });

  it('replaces a container that stops answering', async () => {
    const app = setup();
    const { id } = await start(app, LINK);
    expect(await supervise(app, id, Array(11).fill('down'))).toContain('destroy');
    expect(await loadJob(app.env, id)).toMatchObject({ status: 'queued' });
  });

  it('passes on failures, and drops results that arrive after a cancel', async () => {
    const app = setup();
    const a = await start(app, LINK);
    await supervise(app, a.id, [{ status: 'failed', error: 'No speech found.' }]);
    expect(await body(app.call(`/api/jobs/${a.id}`))).toMatchObject({ status: 'failed', message: 'No speech found.' });
    const b = await start(app, LINK);
    const job = (await claim(app.env, b.id, 'media-0'))!;
    await app.call(`/api/jobs/${b.id}`, { method: 'DELETE' });
    expect(await heartbeat(app.env, b.id, 'media-0', job.attempts, {})).toBe(false);
    expect((await app.env.FILES.list()).objects).toEqual([]);
  });
});
