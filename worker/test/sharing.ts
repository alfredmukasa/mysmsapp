/** Steps that the tests of file sharing have in common, done through the same requests a browser makes. */
import { expect } from 'vitest';
import { body, setup } from './helpers.ts';

export type App = ReturnType<typeof setup>;
export const SENDER = 'sam@example.test';
export const sam = { user: SENDER };
export const nobody = { user: null };
export const DAY = 86_400_000;
export const mark = (n: number) => String(n).padStart(32, '0');

/** A Premium member whose mailbox was shown to be theirs. */
export async function premium(app: App, email = SENDER): Promise<string> {
  const { id } = await app.who(email, { tier: 'premium' });
  await app.env.DB.prepare('INSERT OR REPLACE INTO share_senders (user_id, email, proven_at) VALUES (?1, ?2, ?3)').bind(id, email, Date.now()).run();
  return id;
}
export async function sharing(overrides = {}): Promise<App> { const app = setup(overrides); await premium(app); return app; }

export type Made = { id: string; files: Array<{ id: string; partSize: number }> };
export const begin = (app: App, files: Array<{ name: string; size: number }>, more: object = {}, who: object = sam) =>
  app.post('/api/transfers', { files, people: ['rita@example.test'], agree: true, ...more }, who);
export const put = (app: App, id: string, file: string, n: number, bytes: Uint8Array | string, who: object = sam) => {
  const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  return app.call(`/api/transfers/${id}/files/${file}/parts/${n}`, { method: 'PUT', body: data, ...who, headers: { 'content-length': String(data.byteLength), 'x-part-digest': mark(n) } });
};
export const complete = (app: App, id: string, who: object = sam) => app.post(`/api/transfers/${id}/complete`, {}, who);

/** Send small files completely. They are not checked yet. */
export async function upload(app: App, texts: Record<string, string> = { 'report.pdf': 'the whole file' }, more: object = {}, who: object = sam): Promise<Made> {
  const made = await begin(app, Object.entries(texts).map(([name, text]) => ({ name, size: new TextEncoder().encode(text).byteLength })), more, who);
  expect(made.status).toBe(201);
  const t = await body<Made>(made);
  for (const [i, text] of Object.values(texts).entries()) expect((await put(app, t.id, t.files[i].id, 1, text, who)).status).toBe(200);
  expect((await complete(app, t.id, who)).status).toBe(200);
  return t;
}
/** …and checked, with everybody invited. */
export async function share(app: App, texts?: Record<string, string>, more: object = {}, who: object = sam): Promise<Made> {
  const t = await upload(app, texts, more, who);
  await app.drain();
  return t;
}
export const show = (app: App, id: string, who: object = sam) => body(app.call(`/api/transfers/${id}`, who));

/** The secret from the last invitation to this address, the way only its mailbox knows it. */
export function invitation(app: App, to = 'rita@example.test'): string {
  const mail = app.mails.filter((m) => m.to === to && /shared with you/.test(m.subject)).at(-1);
  return /\/d#([\w-]{43})/.exec(mail?.text ?? '')?.[1] ?? '';
}
export const codeIn = (app: App, to = 'rita@example.test') => /Your code is (\d{4} \d{4})/.exec(app.mails.filter((m) => m.to === to && /Your code|Confirm your address|Confirm a decision/.test(m.subject)).at(-1)?.text ?? '')?.[1] ?? '';

export const cookieOf = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
/** One browser of somebody who was invited. */
export class Guest {
  id = '';
  cookie = '';
  constructor(readonly app: App, readonly to = 'rita@example.test') {}
  async open(token = invitation(this.app, this.to)): Promise<Response> {
    const r = await this.app.post('/api/open', { token }, nobody);
    if (r.status === 201) { this.cookie = cookieOf(r); this.id = (await body(r.clone())).id; }
    return r;
  }
  call(path = '', init: RequestInit = {}): Promise<Response> { return this.app.call(`/api/open/${this.id}${path}`, { ...nobody, ...init, headers: { cookie: this.cookie, ...(init.headers as Record<string, string>) } }); }
  post(path: string, data: object = {}): Promise<Response> { return this.call(path, { method: 'POST', body: JSON.stringify(data), headers: { 'content-type': 'application/json' } }); }
  async ask(): Promise<Response> { const r = await this.post('/code'); await this.app.drain(); return r; }
  async verify(code = codeIn(this.app, this.to)): Promise<Response> {
    const r = await this.post('/verify', { code });
    if (r.ok) this.cookie = cookieOf(r);
    return r;
  }
  /** Open the link, ask for the code, and enter it. */
  async enter(): Promise<this> {
    expect((await this.open()).status).toBe(201);
    expect((await this.ask()).status).toBe(200);
    expect((await this.verify()).status).toBe(200);
    return this;
  }
  get(file: string, range = ''): Promise<Response> { return this.call(`/files/${file}`, range ? { headers: { range } } : {}); }
  /** Download it to the end, and wait until that was written down. */
  async take(file: string, range = ''): Promise<string> { const r = await this.get(file, range); expect([200, 206]).toContain(r.status); const text = await r.text(); await this.app.settle(); return text; }
}
export const keys = async (bucket: R2Bucket, prefix: string) => (await bucket.list({ prefix })).objects.map((o) => o.key);
export const row = <T = Record<string, number | string>>(app: App, sql: string, ...values: unknown[]) => app.env.DB.prepare(sql).bind(...values).first<T>();
