import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';

export const fixture = (name: string) => path.join(import.meta.dirname, '../backend/test/fixtures', name);
// index.html takes its tab icon from here.
const ICON = 'https://www.svgrepo.com/show/144578/pdf.svg';
export const VIDEO = 'http://fixtures.mysms.test/speech.mp4';

/** Every test fails on an unexpected console error, page error or call to another host. */
export const test = base.extend<{ problems: string[]; allow: RegExp[] }>({
  allow: [[], { option: true }],
  problems: [async ({ page, baseURL, allow }, use) => {
    const problems: string[] = [];
    const answers: string[] = []; // what the server said, to explain a failed request
    const home = new URL(baseURL!).host;
    const note = (text: string) => { if (!allow.some((a) => a.test(text))) problems.push(text); };
    page.on('console', (m) => { if (m.type() === 'error') note(`console: ${m.text()} ${m.location().url}`); });
    page.on('pageerror', (e) => note(`page error: ${e.message}`));
    page.on('request', (r) => { const u = new URL(r.url()); if (/^(https?|wss?):$/.test(u.protocol) && u.host !== home && r.url() !== ICON) note(`other host: ${r.url()}`); });
    page.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) r.text().then((t) => answers.push(`${r.status()} ${r.url()} ${t.slice(0, 300)}`), () => {}); });
    await use(problems);
    expect(problems, answers.join('\n')).toEqual([]);
  }, { auto: true }],
});
export { expect };

export async function signIn(page: Page, email = `u${randomUUID().slice(0, 8)}@example.test`) {
  await page.goto(`/api/auth/login?user=${encodeURIComponent(email)}`);
  return email;
}
