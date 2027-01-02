import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';

export const fixture = (name: string) => path.join(import.meta.dirname, '../backend/test/fixtures', name);
export const VIDEO = 'http://fixtures.mysms.test/speech.mp4';

/** A connection of its own, so tests do not use up each other's limits. Only a copy on this machine believes it. */
export const connection = (): Record<string, string> => (process.env.E2E_BASE_URL ? {} : { 'cf-connecting-ip': `2001:db8:${randomUUID().slice(0, 4)}:${randomUUID().slice(0, 4)}::1` });

/** Every test fails on an unexpected console error, page error or call to another host. */
export const test = base.extend<{ problems: string[]; allow: RegExp[] }>({
  allow: [[], { option: true }],
  extraHTTPHeaders: async ({ extraHTTPHeaders }, use) => { await use({ ...extraHTTPHeaders, ...connection() }); }, // eslint-disable-line react-hooks/rules-of-hooks
  problems: [async ({ page, baseURL, allow }, use) => {
    const problems: string[] = [];
    const answers: string[] = []; // what the server said, to explain a failed request
    const home = new URL(baseURL!).host;
    const note = (text: string) => { if (!allow.some((a) => a.test(text))) problems.push(text); };
    page.on('console', (m) => { if (m.type() === 'error') note(`console: ${m.text()} ${m.location().url}`); });
    page.on('pageerror', (e) => note(`page error: ${e.message}`));
    page.on('request', (r) => { const u = new URL(r.url()); if (/^(https?|wss?):$/.test(u.protocol) && u.host !== home) note(`other host: ${r.url()}`); });
    page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) r.text().then((t) => answers.push(`${r.status()} ${r.url()} ${t.slice(0, 300)}`), () => {}); });
    await use(problems);
    expect(problems, answers.join('\n')).toEqual([]);
  }, { auto: true }],
});
export { expect };

/** The stand-in inbox and payment service, next door to the app (see stack.mjs). */
export const outside = (page: Page) => { const u = new URL(page.url() === 'about:blank' ? 'http://localhost:5188' : page.url()); return `http://localhost:${Number(u.port) + 1}`; };
export const PASSWORD = 'correct horse battery';
export const newEmail = () => `u${randomUUID().slice(0, 8)}@example.test`;

/** The link in the newest email with this subject. */
export async function mailedLink(page: Page, to: string, subject: RegExp): Promise<string> {
  let link = '';
  await expect.poll(async () => {
    const mails = (await (await page.request.get(`${outside(page)}/mail?to=${encodeURIComponent(to)}`)).json()) as Array<{ subject: string; text: string }>;
    link = /https?:\S+/.exec(mails.filter((m) => subject.test(m.subject)).at(-1)?.text ?? '')?.[0] ?? '';
    return link;
  }).not.toBe('');
  return link;
}

/** On the sign-in and sign-up pages the email form is hidden behind a button; reveal it. */
export async function emailForm(page: Page) {
  const btn = page.getByRole('button', { name: 'Continue with email' });
  await expect(btn.or(page.getByLabel('Email')).first()).toBeVisible(); // the page may still be opening
  if (await btn.count()) await btn.click();
}

/** Make an account and sign in with it, on the monthly plan unless told otherwise. */
export async function signIn(page: Page, { plan = true, email = newEmail() }: { plan?: boolean | 'premium'; email?: string } = {}) {
  if (page.url() === 'about:blank') await page.goto('/about');
  const { origin } = new URL(page.url());
  const headers = { origin, ...connection() };
  const post = async (path: string, data: object = {}) => {
    const r = await page.request.post(`/api/${path}`, { data, headers });
    expect(r.ok(), `${path}: ${r.status()} ${await r.text()}`).toBe(true);
    return r.json();
  };
  await post('auth/sign-up/email', { name: 'Test Person', email, password: PASSWORD });
  const token = new URL(await mailedLink(page, email, /Confirm/)).hash.slice('#token='.length);
  expect((await page.request.get(`/api/auth/verify-email?token=${token}`, { headers })).ok()).toBe(true);
  await post('auth/sign-in/email', { email, password: PASSWORD });
  if (plan) {
    const { url } = await post('billing/checkout', plan === 'premium' ? { plan } : {});
    await page.request.post(url, { maxRedirects: 0 });
    expect(await post('billing/refresh')).toMatchObject({ active: true });
  }
  return email;
}

/** Somebody on Premium whose address was shown to be theirs, so that they may share files. */
export async function sender(page: Page): Promise<string> {
  const email = await signIn(page, { plan: 'premium' });
  const post = async (path: string, data: object = {}) => { const r = await page.request.post(`/api/${path}`, { data, headers: { origin: new URL(page.url()).origin, ...connection() } }); expect(r.ok(), `${path}: ${r.status()} ${await r.text()}`).toBe(true); };
  await post('sharing/address');
  let code = '';
  await expect.poll(async () => {
    const mails = (await (await page.request.get(`${outside(page)}/mail?to=${encodeURIComponent(email)}`)).json()) as Array<{ subject: string; text: string }>;
    code = /code is (\d{4} \d{4})/.exec(mails.filter((m) => /Confirm your address/.test(m.subject)).at(-1)?.text ?? '')?.[1] ?? '';
    return code;
  }).not.toBe('');
  await post('sharing/address/confirm', { code });
  return email;
}

/** The list of tools. On phones and tablets a button at the top opens it. */
export async function openMenu(page: Page) {
  const menu = page.getByRole('navigation', { name: 'Main navigation' });
  const open = page.getByRole('button', { name: 'Open menu' });
  await expect(menu.or(open).first()).toBeVisible();
  if (await open.isVisible()) await open.click();
  return menu;
}
/** Go to a tool from the menu. */
export const openTool = async (page: Page, name: string) => (await openMenu(page)).getByRole('link', { name }).click();

/** The page takes the visitor for someone who is signed in. The server does not, so the lists beside the work are empty here. */
export const asMember = async (page: Page) => {
  await page.route('**/api/account/kept', (route) => route.fulfill({ json: { files: [] } }));
  await page.route('**/api/transfers', (route) => route.fulfill({ json: { now: Date.now(), used: 0, limit: 0, transfers: [] } }));
  await page.route('**/api/config', async (route) => { const res = await route.fetch(); await route.fulfill({ json: { ...(await res.json()), user: { email: 'someone@example.com', name: 'Someone', admin: false, paid: true, tier: 'max', saveTo: 'device' } } }); });
};
