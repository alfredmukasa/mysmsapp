import { describe, expect, it, vi } from 'vitest';
import { sweep } from '../src/sweep.ts';
import { ORIGIN, body, captureLogs, setup } from './helpers.ts';

type App = ReturnType<typeof setup>;
const MB = 1024 * 1024;
const DAY_MS = 86_400_000;
const FREE = 'free@example.test';
const free = { user: FREE };
const ben = { user: 'ben@example.test' };
async function freeApp(overrides = {}) { const app = setup(overrides); await app.who(FREE, { plan: false }); return app; }
const begin = (app: App, name: string, size: number, init: object = free) => app.post('/api/uploads', { purpose: 'keep', name, size }, init);
/** Store a small file completely. */
async function keep(app: App, name: string, text = 'hello', init: object = free) {
  const r = await begin(app, name, text.length, init);
  expect(r.status).toBe(201);
  const { id } = await body(r);
  expect((await app.call(`/api/uploads/${id}/parts/1`, { method: 'PUT', body: text, ...init, headers: { 'content-length': String(text.length) } })).status).toBe(200);
  expect((await app.post(`/api/uploads/${id}/complete`, {}, init)).status).toBe(200);
  return id as string;
}
const account = (app: App, init: object = free) => body(app.call('/api/account', init));

describe('cloud storage', () => {
  it('counts files by type and folder, and gives them back unchanged', async () => {
    const app = await freeApp();
    const id = await keep(app, 'Été report.pdf', 'pdf bytes');
    await keep(app, 'photo.jpg');
    await keep(app, 'talk.md');
    const a = await account(app);
    expect(a.tier).toBe('free');
    expect(a.storage).toMatchObject({ used: 19, limit: 50 * MB, keepHours: 24 });
    expect(a.storage.kinds.find((k: { id: string }) => k.id === 'pdf')).toEqual({ id: 'pdf', bytes: 9, files: 1 });
    expect(a.storage.folders.map((f: { name: string }) => f.name)).toEqual(['Documents', 'Images', 'Transcripts']);
    expect((await body(app.call('/api/account/files?folder=documents', free))).files).toMatchObject([{ id, name: 'Été report.pdf', size: 9 }]);
    const file = await app.call(`/api/account/files/${id}`, free);
    expect(await file.text()).toBe('pdf bytes');
    expect(file.headers.get('content-disposition')).toMatch(/^attachment; .*filename\*=UTF-8''%C3%89t%C3%A9%20report\.pdf$/);
    expect(file.headers.get('content-type')).toBe('application/octet-stream');
    expect((await app.call('/api/account/files?folder=../x', free)).status).toBe(400);
  });

  it('is private to its owner', async () => {
    const app = await freeApp();
    const id = await keep(app, 'secret.pdf');
    for (const init of [ben, { user: null }]) {
      expect((await app.call(`/api/account/files/${id}`, init)).status).toBe(init.user ? 404 : 401);
      expect((await app.call(`/api/uploads/${id}`, { method: 'DELETE', ...init })).status).toBe(init.user ? 404 : 401);
    }
    expect((await account(app, ben)).storage.used).toBe(0);
    expect((await app.post('/api/account/files/delete', {}, ben)).status).toBe(200);
    expect((await account(app)).storage.used).toBe(5);
    expect((await app.post('/api/account/files/delete', {}, { ...free, headers: { origin: 'https://evil.example' } })).status).toBe(403);
  });

  it('has the room and file size of each plan, also when many uploads start at once', async () => {
    const app = await freeApp();
    expect((await begin(app, 'big.pdf', 25 * MB + 1)).status).toBe(413);
    const all = await Promise.all(Array.from({ length: 5 }, (_, n) => begin(app, `${n}.pdf`, 20 * MB)));
    expect(all.map((r) => r.status).sort()).toEqual([201, 201, 413, 413, 413]);
    expect((await body(begin(app, 'x.pdf', 20 * MB))).code).toBe('storage_full');
    expect((await begin(app, 'big.pdf', 1024 * MB, ben)).status).toBe(201); // on the monthly plan
    expect((await begin(app, 'big.pdf', 1024 * MB + 1, ben)).status).toBe(413);
    expect((await begin(app, 'run.exe', 10)).status).toBe(415);
    expect((await begin(app, 'a.pdf', 0)).status).toBe(400);
  });

  it('does not use up the free try, or the room for work in progress', async () => {
    const app = await freeApp();
    await keep(app, 'a.pdf');
    expect((await body(app.call('/api/config', free))).user.freeLeft).toBe(true);
    for (let n = 0; n < 6; n += 1) await keep(app, `${n}.png`);
    expect((await app.post('/api/uploads', { purpose: 'convert', name: 'a.docx', size: 10 }, free)).status).toBe(201);
    // A stored file is not something the converter or the transcriber may be pointed at.
    const id = await keep(app, 'b.mp4');
    expect((await app.post('/api/media/transcribe', { uploadId: id }, free)).status).toBe(400);
  });

  it('deletes everything when asked, and each file when its time is up', async () => {
    const app = await freeApp();
    const id = await keep(app, 'a.pdf');
    await keep(app, 'b.pdf');
    expect((await app.call(`/api/uploads/${id}`, { method: 'DELETE', ...free })).status).toBe(200);
    expect((await account(app)).storage.used).toBe(5);
    expect((await app.post('/api/account/files/delete', {}, free)).status).toBe(200);
    expect((await account(app)).storage).toMatchObject({ used: 0, folders: [] });
    expect((await app.env.FILES.list()).objects).toHaveLength(0);
    const later = await keep(app, 'c.pdf');
    const longer = await keep(app, 'd.pdf', 'hello', ben); // kept for a week
    await sweep(app.env, Date.now() + DAY_MS + 1000);
    expect((await app.env.FILES.list()).objects.map((o) => o.key)).toEqual([`uploads/${longer}`]);
    expect((await app.env.DB.prepare('SELECT status, file_name FROM uploads WHERE id = ?').bind(later).first())).toEqual({ status: 'deleted', file_name: '' });
  });

  it('lets go of the room taken by an upload that never finished', async () => {
    const app = setup();
    await begin(app, 'half.pdf', 1024 * MB, ben);
    await sweep(app.env, Date.now() + DAY_MS + 1000);
    expect((await app.env.DB.prepare(`SELECT COUNT(*) AS n FROM uploads WHERE status != 'deleted'`).first<{ n: number }>())!.n).toBe(0);
  });

  it('goes when the account goes', async () => {
    const app = await freeApp();
    await keep(app, 'a.pdf');
    expect((await app.post('/api/auth/delete-user', {}, free)).status).toBe(200);
    expect((await app.env.FILES.list()).objects).toHaveLength(0);
  });
});

describe('the folders beside a tool', () => {
  it('know which tool made a file, and for how long it stays', async () => {
    const app = await freeApp();
    await keep(app, 'older.pdf');
    const { id } = await body(app.post('/api/uploads', { purpose: 'keep', name: 'small.zip', size: 5, by: 'compress' }, free));
    expect((await body(app.call('/api/account/kept', free))).files).toHaveLength(1); // not before it has all arrived
    await app.call(`/api/uploads/${id}/parts/1`, { method: 'PUT', body: 'hello', headers: { 'content-length': '5' }, ...free });
    await app.post(`/api/uploads/${id}/complete`, {}, free);
    const now = await body(app.call('/api/account/kept', free));
    expect(now.keepHours).toBe(24);
    expect(now.files.map((f: { name: string; by: string }) => [f.name, f.by]).sort()).toEqual([['older.pdf', 'other'], ['small.zip', 'compress']]);
    expect(now.files[0].deletesAt).toBeGreaterThan(Date.now());
    expect((await body(app.call('/api/account/kept', ben))).files).toEqual([]);
    const words = await body(app.post('/api/uploads', { purpose: 'keep', name: 'talk.md', size: 5, by: 'transcript' }, free));
    expect(await app.env.DB.prepare('SELECT made_by FROM uploads WHERE id = ?').bind(words.id).first()).toEqual({ made_by: 'transcript' });
    const odd = await body(app.post('/api/uploads', { purpose: 'keep', name: 'x.pdf', size: 5, by: '<b>' }, free));
    expect((await app.env.DB.prepare('SELECT made_by FROM uploads WHERE id = ?').bind(odd.id).first<{ made_by: string | null }>())!.made_by).toBe(null);
  });
});

describe('the account page', () => {
  it('saves a name, and only a sensible one', async () => {
    const app = await freeApp();
    expect((await app.post('/api/account/name', { name: '  Ana\u0000 Lee ', email: 'x@y.z', image: 'https://x' }, free)).status).toBe(200);
    expect(await account(app)).toMatchObject({ name: 'Ana Lee', email: FREE, image: null });
    for (const name of ['', '   ', 'x'.repeat(81), 5]) expect((await app.post('/api/account/name', { name }, free)).status).toBe(400);
  });

  it('says what was used today and what each plan holds', async () => {
    const app = setup();
    await app.call('/api/convert-to-image', { method: 'POST', body: 'x', ...ben, headers: { 'content-type': 'multipart/form-data; boundary=x', 'content-length': '10' } });
    expect((await account(app, ben)).today).toEqual({ convert: { used: 1, limit: 100 }, transcribe: { used: 0, limit: 20 }, links: { used: 0, limit: 200 } });
    const { plan, user } = await body(app.call('/api/config', ben));
    expect(plan.tiers.max).toMatchObject({ cents: 1500, storageBytes: 15 * 1024 * MB, fileBytes: 1024 * MB, convertBytes: 1024 * MB });
    expect(user.saveTo).toBe('device'); // nothing leaves the device until somebody chooses that
  });
});

describe('saving to Google Drive', () => {
  const keys = { GOOGLE_CLIENT_ID: 'client-id', GOOGLE_CLIENT_SECRET: 'client-secret' };
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const part = (o: object) => btoa(JSON.stringify(o)).replaceAll('=', '');
  /** Google, as far as this app sees it. */
  function google(over: { scope?: string; refresh?: object; folderGone?: boolean; list?: object | null } = {}) {
    const calls: Array<{ url: string; body: string; headers: Headers }> = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const sent = init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? '');
      calls.push({ url, body: sent, headers: new Headers(init?.headers) });
      if (url.endsWith('/token')) return sent.includes('authorization_code')
        ? Response.json({ refresh_token: 'lasting-token', scope: over.scope ?? `openid ${SCOPE}`, id_token: `x.${part({ email: 'ana@gmail.com' })}.x` })
        : over.refresh ? Response.json(over.refresh, { status: 400 }) : Response.json({ access_token: 'short-token' });
      if (url.includes('/revoke')) return new Response();
      if (url.includes('/upload/')) return over.folderGone && sent.includes('folder-1') ? new Response(null, { status: 404 }) : new Response(null, { headers: { location: 'https://www.googleapis.com/upload/session' } });
      if (url.includes('/drive/v3/files?q=')) return over.list === null ? new Response(null, { status: 500 }) : Response.json(over.list ?? { files: [] });
      return Response.json({ id: `folder-${calls.filter((c) => c.url.includes('/drive/v3/files?fields')).length}` });
    }));
    return calls;
  }
  const start = async (app: App, init: object = free) => new URL((await body(app.post('/api/connections/google-drive/start', {}, init))).url);
  const back = (app: App, query: Record<string, string>, init: object = free) => app.call(`/api/connections/google-drive/callback?${new URLSearchParams(query)}`, { ...init, headers: { 'sec-fetch-site': 'cross-site' } });
  async function connected(over = {}) {
    const app = await freeApp(keys);
    const calls = google(over);
    const url = await start(app);
    const r = await back(app, { code: 'abc', state: url.searchParams.get('state')! });
    expect([r.status, r.headers.get('location')]).toEqual([303, `${ORIGIN}/account?drive=connected`]);
    return { app, calls };
  }
  const send = (app: App, init: object = free, file: object = { name: 'a.pdf', size: 5 }) => app.post('/api/connections/google-drive/upload', file, init);

  it('asks only for the app’s own files, and keeps the lasting token unreadable', async () => {
    const lines = captureLogs();
    const { app } = await connected();
    const url = await start(app);
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('scope')).toBe(`openid email ${SCOPE}`);
    expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/connections/google-drive/callback`);
    expect((await account(app)).saving).toEqual({ to: 'drive', drive: { email: 'ana@gmail.com' } });
    const stored = JSON.stringify((await app.env.DB.prepare('SELECT * FROM saving').all()).results);
    expect(stored).not.toContain('lasting-token');
    expect(JSON.stringify(await account(app)) + lines.join()).not.toContain('token');
  });

  it('opens an upload the browser can use, in one folder', async () => {
    const { app, calls } = await connected();
    expect(await body(send(app))).toEqual({ url: 'https://www.googleapis.com/upload/session' });
    await send(app);
    expect(calls.filter((c) => c.url.includes('fields=id'))).toHaveLength(1);
    const upload = calls.find((c) => c.url.includes('/upload/'))!;
    expect(JSON.parse(upload.body)).toEqual({ name: 'a.pdf', parents: ['folder-1'] });
    expect([upload.headers.get('origin'), upload.headers.get('authorization')]).toEqual([ORIGIN, 'Bearer short-token']);
    expect((await send(app, free, { name: 'a.pdf', size: 26 * MB })).status).toBe(413);
    expect((await send(app, free, { name: 'a.exe', size: 5 })).status).toBe(400);
  });

  it('marks each file with its tool, and lists what the app put there', async () => {
    const folder = { id: 'folder-1', name: 'Stationarry', mimeType: 'application/vnd.google-apps.folder' };
    const item = (id: string, more: object = {}) => ({ id, name: `${id}.pdf`, size: '2048', mimeType: 'application/pdf', parents: ['folder-1'], ...more });
    const over: { list: object | null; refresh?: object } = { list: { files: [folder, item('new', { appProperties: { by: 'scan' } }), item('old'), item('picked', { parents: ['their own folder'] })] } };
    const { app, calls } = await connected(over);
    await send(app, free, { name: 'a.pdf', size: 5, by: 'scan' });
    await send(app, free, { name: 'b.pdf', size: 5, by: 'nonsense' });
    expect(calls.filter((c) => c.url.includes('/upload/')).map((c) => JSON.parse(c.body).appProperties)).toEqual([{ by: 'scan' }, undefined]);
    const drive = (init: object = free) => app.call('/api/account/drive', init);
    // A file somebody picked in their Drive to work on is theirs, and is not in a folder of ours.
    expect(await body(drive())).toEqual({ files: [{ id: 'new', name: 'new.pdf', size: 2048, by: 'scan' }, { id: 'old', name: 'old.pdf', size: 2048, by: null }], more: false });
    expect(await body(drive(ben))).toEqual({ files: [], more: false }); // not connected
    expect((await drive({ user: null })).status).toBe(401);
    over.list = null;
    expect((await body(drive())).code).toBe('drive_failed');
    over.refresh = { error: 'invalid_grant' };
    expect((await body(drive())).code).toBe('drive_not_connected');
    expect((await account(app)).saving).toEqual({ to: 'device', drive: { email: null } });
  });

  it('makes its folder again if it was deleted', async () => {
    const over = { folderGone: false };
    const { app } = await connected(over);
    await send(app);
    over.folderGone = true;
    expect((await send(app)).status).toBe(200);
    expect((await app.env.DB.prepare('SELECT drive_folder AS f FROM saving').first<{ f: string }>())!.f).toBe('folder-2');
  });

  it('cannot be attached to somebody else’s account', async () => {
    const app = await freeApp(keys);
    google();
    const state = (await start(app, ben)).searchParams.get('state')!;
    const failed = `${ORIGIN}/account?drive=failed`;
    expect((await back(app, { code: 'abc', state })).headers.get('location')).toBe(failed);
    expect((await back(app, { code: 'abc', state }, { user: null })).headers.get('location')).toBe(failed);
    const { id } = await app.who(FREE);
    for (const bad of ['', 'x', `${id}.${Date.now() + 1e6}.AAAA`, `${id}.${state.split('.').slice(1).join('.')}`]) expect((await back(app, { code: 'abc', state: bad })).headers.get('location')).toBe(failed);
    expect((await account(app)).saving.drive.email).toBe(null);
    expect((await send(app)).status).toBe(409);
    expect((await app.post('/api/account/saving', { to: 'drive' }, free)).status).toBe(409);
  });

  it('is not connected when the permission was refused or unticked', async () => {
    const app = await freeApp(keys);
    google({ scope: 'openid email' });
    const state = (await start(app)).searchParams.get('state')!;
    const cancelled = `${ORIGIN}/account?drive=cancelled`;
    expect((await back(app, { error: 'access_denied', state })).headers.get('location')).toBe(cancelled);
    expect((await back(app, { code: 'abc', state })).headers.get('location')).toBe(cancelled);
    expect((await account(app)).saving).toEqual({ to: 'device', drive: { email: null } });
  });

  it('is forgotten when disconnected, withdrawn at Google, or the account is deleted', async () => {
    const one = await connected();
    expect((await one.app.post('/api/connections/google-drive/disconnect', {}, free)).status).toBe(200);
    expect(one.calls.find((c) => c.url.includes('/revoke'))!.body).toBe('token=lasting-token');
    expect((await account(one.app)).saving).toEqual({ to: 'device', drive: { email: null } });
    const two = await connected({ refresh: { error: 'invalid_grant' } });
    expect((await body(send(two.app))).code).toBe('drive_not_connected');
    expect((await account(two.app)).saving.to).toBe('device');
    const three = await connected();
    expect((await three.app.post('/api/auth/delete-user', {}, free)).status).toBe(200);
    expect(three.calls.some((c) => c.url.includes('/revoke'))).toBe(true);
    expect((await three.app.env.DB.prepare('SELECT * FROM saving').all()).results).toEqual([]);
  });

  it('says so when it is not set up', async () => {
    const app = await freeApp();
    expect((await body(app.post('/api/connections/google-drive/start', {}, free))).code).toBe('drive_unavailable');
    for (const to of ['app', 'device']) expect((await app.post('/api/account/saving', { to }, free)).status).toBe(200);
    expect((await app.post('/api/account/saving', { to: 'elsewhere' }, free)).status).toBe(400);
  });
});
