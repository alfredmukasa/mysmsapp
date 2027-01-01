import { describe, expect, it, vi } from 'vitest';
import { direct } from '../src/from.ts';
import { ORIGIN, body, captureLogs, setup } from './helpers.ts';

type App = ReturnType<typeof setup>;
const MB = 1024 * 1024;
const MARK = '11111111-2222-4333-8444-555555555555';
const free = { user: 'free@example.test' };
const ben = { user: 'ben@example.test' };
async function freeApp(over = {}) { const app = setup(over); await app.who(free.user, { plan: false }); return app; }
type Call = { url: string; body: string; headers: Headers };
/** The rest of the internet. */
function net(answer: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const c = { url: String(input), body: init?.body instanceof URLSearchParams ? init.body.toString() : String(init?.body ?? ''), headers: new Headers(init?.headers) };
    calls.push(c);
    return answer(c);
  }));
  return calls;
}
const link = (app: App, url: string, init: object = free) => app.post('/api/from/link', { url }, init);
const said = async (r: Response | Promise<Response>) => { const a = await r; return [a.status, ((await a.json()) as { code: string }).code]; };

describe('a file from a link', () => {
  it('comes back as a download, with its own name, and never as a page', async () => {
    const app = await freeApp();
    const calls = net(() => new Response('<script>1</script>', { headers: { 'content-type': 'image/svg+xml', 'content-disposition': `attachment; filename="x.svg"; filename*=UTF-8''%C3%89t%C3%A9%2F..%2Fa.svg`, 'content-length': '18', 'set-cookie': 'a=b' } }));
    const r = await link(app, 'files.example.com/some/where');
    expect([r.status, r.headers.get('content-type'), decodeURIComponent(r.headers.get('x-file-name')!), r.headers.get('set-cookie')]).toEqual([200, 'application/octet-stream', 'Été_.._a.svg', null]);
    expect(r.headers.get('content-disposition')).toMatch(/^attachment/); expect(r.headers.get('content-security-policy')).toContain('sandbox');
    expect(await r.text()).toBe('<script>1</script>');
    expect(calls[0].url).toBe('https://files.example.com/some/where');
    expect([calls[0].headers.get('cookie'), calls[0].headers.get('authorization')]).toEqual([null, null]);
    net(() => new Response('x', { headers: { 'content-type': 'application/pdf' } }));
    expect((await link(app, 'https://example.com/report')).headers.get('x-file-name')).toBe('report.pdf');
    expect((await link(app, 'https://example.com/')).headers.get('x-file-name')).toBe('file.pdf');
  });

  it('cannot reach private places, also not by way of a redirect', async () => {
    const app = await freeApp({ PUBLIC_ORIGIN: 'https://app.example.com' });
    const calls = net(() => new Response('secret'));
    for (const url of ['http://127.0.0.1/', 'http://10.0.0.8/a', 'http://169.254.169.254/latest/meta-data', 'http://localhost/x', 'http://printer.local/', 'https://example.com:8443/a', 'https://u:p@example.com/a', 'ftp://example.com/a', 'file:///etc/passwd', 'data:text/plain,x', 'https://app.example.com/api/account', 'https://www.app.example.com/a', '', 'x']) {
      expect((await link(app, url)).status, url).toBe(400);
    }
    expect(calls).toHaveLength(0);
    for (const to of ['http://127.0.0.1/', 'http://metadata.internal/', 'https://app.example.com/api/account', '//192.168.1.1/', 'file:///etc/passwd']) {
      const way = net((c) => (c.url === 'https://example.com/a' ? new Response(null, { status: 302, headers: { location: to } }) : new Response('secret')));
      expect((await link(app, 'https://example.com/a')).status, to).toBe(400); expect(way).toHaveLength(1);
    }
    const round = net(() => new Response(null, { status: 302, headers: { location: '/again' } }));
    expect(await said(link(app, 'https://example.com/a'))).toEqual([422, 'no_file']); expect(round.length).toBeLessThan(10);
  });

  it('is refused when it is too large, also when the site does not say so', async () => {
    const app = await freeApp();
    net(() => new Response('x', { headers: { 'content-length': String(26 * MB) } }));
    expect(await said(link(app, 'https://example.com/big.zip'))).toEqual([413, 'too_large']);
    const chunk = new Uint8Array(MB); let sent = 0;
    net(() => new Response(new ReadableStream({ pull(c) { sent += 1; c.enqueue(chunk); if (sent > 60) c.close(); } })));
    const r = await link(app, 'https://example.com/big.zip');
    await expect(r.arrayBuffer()).rejects.toThrow(); expect(sent).toBeLessThan(40);
  });

  it('says what is wrong with a link', async () => {
    const app = await freeApp();
    const with_ = (r: Response) => { net(() => r); return said(link(app, 'https://example.com/a')); };
    expect(await with_(new Response('<html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }))).toEqual([415, 'not_a_file']);
    expect(await with_(new Response('', { status: 403 }))).toEqual([422, 'no_file']);
    expect(await with_(new Response('', { status: 404 }))).toEqual([422, 'no_file']);
    // A site that turns our server away is not the same as a file that needs a password.
    for (const [status, words] of [[401, 'private'], [403, 'does not let us take']] as const) { net(() => new Response('', { status })); expect(await (await link(app, 'https://example.com/a')).text()).toContain(words); }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('dns'); }));
    expect(await said(link(app, 'https://example.com/a'))).toEqual([502, 'from_failed']);
    expect((await link(app, 'https://example.com/a', { user: null })).status).toBe(401);
    expect((await link(app, 'https://example.com/a', { ...free, headers: { origin: 'https://evil.example' } })).status).toBe(403);
  });

  it('knows where the file is behind a link somebody copied', () => {
    expect(direct('https://www.dropbox.com/scl/fi/abc/a.pdf?rlkey=k&dl=0')).toBe('https://www.dropbox.com/scl/fi/abc/a.pdf?rlkey=k&dl=1');
    expect(direct('https://docs.google.com/spreadsheets/d/1Bx_i-M/edit#gid=0')).toBe('https://docs.google.com/spreadsheets/d/1Bx_i-M/export?format=xlsx');
    expect(direct('https://drive.google.com/file/d/1Bx_i-M/view?usp=sharing')).toBe('https://drive.usercontent.google.com/download?id=1Bx_i-M&export=download');
    for (const same of ['https://example.com/s/a?dl=0', 'https://docs.google.com/document/d/e/2PACX/pub', 'https://dropbox.com.evil.example/s/a']) expect(direct(same)).toBe(same);
  });
});

const keys = { DROPBOX_KEY: 'box-key', DROPBOX_SECRET: 'box-secret', MICROSOFT_ID: 'ms-id', MICROSOFT_SECRET: 'ms-secret' };
const open = async (app: App, id: string, init: object = free) => { const r = await app.call(`/api/from/${id}/open?for=${MARK}`, init); expect(r.status).toBe(303); return new URL(r.headers.get('location')!); };
const back = (app: App, path: string, query: Record<string, string>, init: object = free) => app.call(`${path}?${new URLSearchParams(query)}`, { ...init, headers: { 'sec-fetch-site': 'cross-site' } });

describe.each([
  { id: 'dropbox', host: 'https://www.dropbox.com', folder: 'id:folder-1', file: 'id:file-1' },
  { id: 'onedrive', host: 'https://login.microsoftonline.com', folder: 'ABC!123', file: 'ABC!124' },
])('files from $id', ({ id, host, folder, file }) => {
  const other = (over: { gone?: boolean } = {}) => net((c) => {
    if (c.url.endsWith('/token')) return over.gone && c.body.includes('grant_type=refresh') ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : Response.json({ access_token: 'short-key', refresh_token: c.body.includes('grant_type=refresh') ? 'newer-key' : 'lasting-key' });
    if (c.url.includes('list_folder')) return Response.json({ entries: [{ '.tag': 'folder', id: folder, name: 'Work' }, { '.tag': 'file', id: file, name: 'a.pdf', size: 5 }], cursor: 'next', has_more: !c.url.endsWith('continue') });
    if (c.url.includes('/children')) return Response.json({ value: [{ id: folder, name: 'Work', folder: {} }, { id: file, name: 'a.pdf', size: 5, file: {} }, { id: 'n', name: 'Notebook', package: {} }], ...(c.url.includes('skip') ? {} : { '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/drive/root/children?$skiptoken=skip' }) });
    if (c.url.endsWith('/content')) return new Response(null, { status: 302, headers: { location: 'https://files.1drv.example/x' } });
    if (c.url.endsWith('/revoke')) return new Response();
    return new Response('bytes', { headers: { 'content-length': '5' } });
  });
  async function connected(over = {}) {
    const app = await freeApp(keys); const calls = other(over);
    const state = (await open(app, id)).searchParams.get('state')!;
    const r = await back(app, `/api/from/${id}/callback`, { code: 'abc', state });
    expect(await r.text()).toContain(`data-mark="${MARK}" data-ok="1"`); expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
    return { app, calls };
  }
  const list = (app: App, query = '', init: object = free) => app.call(`/api/from/${id}/files${query}`, init);

  it('connects once, then lists folders and files', async () => {
    const lines = captureLogs();
    const { app, calls } = await connected();
    const url = await open(app, id);
    expect([url.origin, url.searchParams.get('redirect_uri')]).toEqual([host, `${ORIGIN}/api/from/${id}/callback`]);
    const got = await body(list(app));
    expect(got).toMatchObject({ connected: true, folders: [{ id: folder, name: 'Work' }], files: [{ id: file, name: 'a.pdf', size: 5 }] }); expect(got.files).toHaveLength(1);
    expect((await body(list(app, `?in=${encodeURIComponent(folder)}&more=${encodeURIComponent(got.more)}`))).more).toBeUndefined();
    const r = await app.call(`/api/from/${id}/file?id=${encodeURIComponent(file)}&name=a.pdf`, free);
    expect([r.status, r.headers.get('content-type'), await r.text()]).toEqual([200, 'application/octet-stream', 'bytes']);
    // The address OneDrive sends people on to gets no key.
    for (const c of calls.filter((x) => x.url.includes('1drv'))) expect(c.headers.get('authorization')).toBe(null);
    const stored = JSON.stringify((await app.env.DB.prepare('SELECT * FROM clouds').all()).results);
    expect(stored + lines.join() + JSON.stringify(got) + JSON.stringify(await body(app.call('/api/account', free)))).not.toMatch(/lasting-key|newer-key|short-key|secret/);
    expect((await body(app.call('/api/account', free))).clouds.find((c: { id: string }) => c.id === id)).toMatchObject({ connected: true });
    expect((await body(app.call('/api/config', free))).places).toEqual(['dropbox', 'onedrive']);
  });

  it('keeps one person’s files from another', async () => {
    const { app } = await connected();
    expect(await body(list(app, '', ben))).toEqual({ connected: false });
    expect((await app.call(`/api/from/${id}/file?id=${encodeURIComponent(file)}&name=a.pdf`, ben)).status).toBe(409);
    const state = (await open(app, id, ben)).searchParams.get('state')!;
    await app.env.DB.prepare('DELETE FROM clouds').run();
    for (const bad of [state, '', 'x', `${state}x`, (await open(app, id === 'dropbox' ? 'onedrive' : 'dropbox')).searchParams.get('state')!]) {
      expect(await (await back(app, `/api/from/${id}/callback`, { code: 'abc', state: bad })).text()).toContain('data-ok="0"');
    }
    expect((await app.env.DB.prepare('SELECT * FROM clouds').all()).results).toEqual([]);
  });

  it('sends the key nowhere else', async () => {
    const { app, calls } = await connected(); const before = calls.length;
    for (const bad of ['?in=../../x', '?in=a%2Fb', '?in=id:a%22']) expect((await list(app, bad)).status).toBe(400);
    if (id === 'onedrive') for (const more of ['https://evil.example/v1.0/', 'https://graph.microsoft.com.evil.example/v1.0/', 'http://graph.microsoft.com/v1.0/']) expect((await list(app, `?more=${encodeURIComponent(more)}`)).status).toBe(400);
    expect((await app.call(`/api/from/${id}/file?id=..%2F..&name=a`, free)).status).toBe(400);
    expect(calls.slice(before).every((c) => c.url.endsWith('/token'))).toBe(true);
  });

  it('is forgotten when it is disconnected here or there, or the account goes', async () => {
    const one = await connected();
    expect((await one.app.post(`/api/from/${id}/disconnect`, {}, free)).status).toBe(200); expect(await body(list(one.app))).toEqual({ connected: false });
    if (id === 'dropbox') expect(one.calls.some((c) => c.url.endsWith('/revoke'))).toBe(true);
    const two = await connected({ gone: true }); expect(await body(list(two.app))).toEqual({ connected: false });
    const three = await connected();
    expect((await three.app.post('/api/auth/delete-user', {}, free)).status).toBe(200);
    expect((await three.app.env.DB.prepare('SELECT * FROM clouds').all()).results).toEqual([]);
  });

  it('is not offered where it is not set up', async () => {
    const app = await freeApp();
    expect((await body(app.call('/api/config', free))).places).toEqual([]);
    for (const path of ['open?for=' + MARK, 'files', 'file?id=a&name=a']) expect((await app.call(`/api/from/${id}/${path}`, free)).status).toBe(503);
  });
});

describe('files chosen in Google Drive', () => {
  const on = { GOOGLE_CLIENT_ID: 'client-id', GOOGLE_CLIENT_SECRET: 'client-secret', GOOGLE_PICKER: 'on' };
  const CALLBACK = '/api/connections/google-drive/callback';
  it('are the only ones that are fetched, and a Google document comes as an Office file', async () => {
    const app = await freeApp(on);
    const url = await open(app, 'google');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ scope: 'https://www.googleapis.com/auth/drive.file', prompt: 'consent', trigger_onepick: 'true', redirect_uri: ORIGIN + CALLBACK });
    const calls = net((c) => (c.url.endsWith('/token') ? Response.json({ access_token: 'short-key' })
      : c.url.includes('doc-1?fields') ? Response.json({ name: 'Plan', mimeType: 'application/vnd.google-apps.document' })
        : c.url.includes('pdf-1?fields') ? Response.json({ name: 'a.pdf', size: '5', mimeType: 'application/pdf' })
          : c.url.includes('form-1') ? Response.json({ name: 'Form', mimeType: 'application/vnd.google-apps.form' }) : new Response('bytes')));
    const at = `/api/from/google/picked/${MARK}`;
    expect(await body(app.call(at, free))).toEqual({ files: null });
    expect(await (await back(app, CALLBACK, { code: 'abc', state: url.searchParams.get('state')!, picked_file_ids: 'doc-1,pdf-1,form-1,../x' })).text()).toContain('data-ok="1"');
    expect(calls.filter((c) => c.url.includes('?fields'))).toHaveLength(3);
    expect(await body(app.call(at, free))).toEqual({ files: [{ id: '0', name: 'Plan.docx' }, { id: '1', name: 'a.pdf', size: 5 }] });
    expect(await (await app.call(`${at}/0`, free)).text()).toBe('bytes'); expect(calls.at(-1)!.url).toContain('/doc-1/export?mimeType=application%2Fvnd.openxml');
    expect(await (await app.call(`${at}/1`, free)).text()).toBe('bytes'); expect(calls.at(-1)!.url).toContain('/pdf-1?alt=media');
    expect((await app.call(`${at}/2`, free)).status).toBe(404);
    expect(await body(app.call(at, ben))).toEqual({ files: null }); expect((await app.call(`${at}/0`, ben)).status).toBe(404);
    expect(JSON.stringify((await app.env.DB.prepare('SELECT * FROM picks').all()).results)).not.toContain('short-key');
    // Choosing files does not change where finished files are saved.
    expect((await body(app.call('/api/account', free))).saving).toEqual({ to: 'device', drive: { email: null } });
  });
  it('need their own switch', async () => {
    const app = await freeApp({ ...on, GOOGLE_PICKER: '' });
    expect((await body(app.call('/api/config', free))).places).toEqual([]); expect((await app.call(`/api/from/google/open?for=${MARK}`, free)).status).toBe(503);
  });
});
