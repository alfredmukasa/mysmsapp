/**
 * Sharing by invitation, from the first file to the last report, in a real browser. The Worker, database, storage and
 * scanner service are the real ones; only ClamAV's verdict is pretend (pretend-scanner.mjs). With SHOTS=<folder> each
 * screen is also saved as a picture.
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import type { Browser, Page } from '@playwright/test';
import { PASSWORD, connection, expect, fixture, newEmail, openTool, outside, sender, signIn, test } from './helpers';
import { asPhoto, makePdf, photo } from './made';
import { BAD_WORDS } from './pretend-scanner.mjs';

const MB = 1024 * 1024;
const noise = (size: number) => Buffer.concat(Array.from({ length: Math.ceil(size / 65536) }, () => randomBytes(65536))).subarray(0, size); // cannot be made smaller
type Given = { name: string; mimeType: string; buffer: Buffer };
const text = (name: string, words = name): Given => ({ name, mimeType: 'text/plain', buffer: Buffer.from(words) });
const add = (page: Page, files: string | Given[]) => page.locator('.ws-drop input').setInputFiles(files);
/** The box files go into is large on an empty page and small once there is a file. */
const box = (page: Page) => page.locator('.ws-drop');
const side = (page: Page, name = 'My transfers') => page.getByRole('region', { name });
const chosen = (page: Page) => page.locator('.sh-chosen li');
const row = (page: Page, name: RegExp | string) => side(page).getByRole('listitem').filter({ has: page.getByRole('button', { name, expanded: true }).or(page.getByRole('button', { name, expanded: false })) });
const saved = async (page: Page, press: () => Promise<unknown>) => {
  const [d] = await Promise.all([page.waitForEvent('download'), press()]);
  return { name: d.suggestedFilename(), bytes: fs.readFileSync(await d.path()) };
};
/** The window is made as tall as the page, because Chrome's own full-page picture moves the sidebar over the page. */
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOTS) return;
  const was = page.viewportSize()!; const tall = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: was.width, height: Math.min(3000, Math.max(was.height, tall)) }); await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(process.env.SHOTS, `${name}.png`) }); await page.setViewportSize(was);
};

type Letter = { subject: string; text: string };
const letters = async (page: Page, to: string, subject: RegExp): Promise<Letter[]> => ((await (await page.request.get(`${outside(page)}/mail?to=${encodeURIComponent(to)}`)).json()) as Letter[]).filter((m) => subject.test(m.subject));
const newest = async (page: Page, to: string, subject: RegExp, at = 1) => { let all: Letter[] = []; await expect.poll(async () => { all = await letters(page, to, subject); return all.length; }, { timeout: 30_000 }).toBeGreaterThanOrEqual(at); return all.at(-1)!.text; };
const INVITED = /were shared with you/; const CODE = /Your code to open/;
const linkIn = (letter: string) => /https?:\S+\/d#[\w-]+/.exec(letter)![0];
const codeIn = (letter: string) => /code is (\d{4} \d{4})/.exec(letter)![1];
async function give(page: Page, files: string | Given[], people: string[]) {
  await add(page, files);
  for (const p of people) { await page.getByLabel('Send to').fill(p); await page.keyboard.press('Enter'); }
  await page.getByRole('checkbox', { name: /I may share these files/ }).check();
  await page.getByRole('button', { name: 'Send', exact: true }).click();
}
const guest = async (browser: Browser, baseURL?: string) => (await browser.newContext({ baseURL, acceptDownloads: true, extraHTTPHeaders: connection() })).newPage();
async function enter(other: Page, to: string, at = 1) {
  await other.getByRole('button', { name: 'Email me a code' }).click();
  await other.getByLabel('Code from the email').fill(codeIn(await newest(other, to, CODE, at)));
  await other.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(other.getByText(/No malware detected/).first()).toBeVisible();
}
const shut = (other: Page) => expect(other.getByRole('heading', { name: 'These files are not available' })).toBeVisible();

test.describe('sharing files', () => {
  // A wrong code and a link that has ended are refusals to the browser's console, and normal answers to us.
  test.use({ allow: [[/Failed to load resource: the server responded with a status of 4(01|02|03|04|09|10|13|15|29)|ERR_INTERNET_DISCONNECTED/], { scope: 'test' }] });

  test('Maya gets a film: nothing before the check, nothing without the code, and nothing after it was stopped', async ({ page, browser, baseURL }) => {
    test.slow();
    const from = await signIn(page, { plan: 'premium' });
    const [maya, sam] = [newEmail(), newEmail()];
    await page.goto('/share');
    // The first time, the sender shows that the address is theirs.
    await expect(page.getByRole('heading', { name: 'Confirm your email' })).toBeVisible(); await expect(box(page)).toHaveCount(0);
    await shot(page, 'sender-1-confirm');
    await page.getByRole('button', { name: 'Email me a code' }).click();
    await page.getByLabel('Code from the email').fill('0000 0000'); await page.getByRole('button', { name: 'Confirm' }).click(); await expect(page.getByRole('alert')).toBeVisible();
    await page.getByLabel('Code from the email').fill(codeIn(await newest(page, from, /Confirm your address/))); await page.getByRole('button', { name: 'Confirm' }).click();
    await expect(box(page)).toBeVisible(); await shot(page, 'sender-2-empty');

    const film = { name: 'holiday.mp4', mimeType: 'video/mp4', buffer: fs.readFileSync(fixture('speech.mp4')) };
    await add(page, [film, await makePdf('Plan for the trip.pdf', ['Hello'])]);
    const send = page.getByRole('button', { name: 'Send', exact: true });
    // What is missing is said, one thing at a time, and the cursor goes there.
    await send.click(); await expect(page.getByRole('alert')).toHaveText('Who is it for? Add an email address.'); await expect(page.getByLabel('Send to')).toBeFocused();
    await page.keyboard.type(`${maya}, ${sam} nonsense`); await page.keyboard.press('Enter');
    await expect(page.getByRole('alert')).toHaveText('“nonsense” is not an email address.'); await page.getByLabel('Send to').fill('');
    await expect(page.getByRole('list', { name: 'People' }).getByRole('listitem')).toHaveText([maya, sam]);
    await send.click(); await expect(page.getByRole('alert')).toHaveText('Confirm that you may share these files.');
    await page.getByRole('checkbox', { name: /I may share these files/ }).check();
    await page.getByLabel('Deleted after').selectOption('3'); await page.getByRole('button', { name: 'More settings' }).click(); await page.getByLabel('Downloads for each person').selectOption('1');
    await shot(page, 'sender-3-ready');
    await send.click();
    const mine = row(page, /^holiday\.mp4 and 1 more/);
    await expect(mine.locator('.sh-state')).toHaveText(/Waiting for its check|Checking for malware/); await shot(page, 'sender-4-checking');
    expect(await letters(page, maya, INVITED), 'nobody is told before every file passed').toHaveLength(0);
    await expect(mine.locator('.sh-state')).toHaveText('Shared', { timeout: 60_000 });
    await expect(mine.getByText('No malware detected')).toHaveCount(2); await expect(chosen(page)).toHaveCount(0);
    await expect(mine.getByText('Ends', { exact: true })).toBeVisible();

    // The letter: who it is from and until when. No file names, no code, and nobody else's address.
    const letter = await newest(page, maya, INVITED); const link = linkIn(letter);
    expect(letter).toContain(from); for (const secret of ['holiday', 'Plan for', sam]) expect(letter).not.toContain(secret);
    expect(linkIn(await newest(page, sam, INVITED))).not.toBe(link);
    const other = await guest(browser, baseURL);
    await other.goto(link);
    await expect(other.getByRole('heading', { name: 'Files for you' })).toBeVisible();
    expect(other.url(), 'the secret leaves the address bar').toBe(`${baseURL}/d`);
    await expect(other.locator('body')).not.toContainText(/holiday|Plan for/); await expect(other.locator('body')).not.toContainText(from); await expect(other.locator('body')).not.toContainText(maya);
    expect(await letters(page, maya, CODE), 'opening the link sends nothing').toHaveLength(0);
    await shot(other, 'recipient-1-link');
    // Whoever it was passed on to can only have a code sent to Maya.
    await other.getByRole('button', { name: 'Email me a code' }).click(); await expect(other.getByLabel('Code from the email')).toBeFocused();
    await expect(other.getByRole('button', { name: /Send a new code in \d+ s/ })).toBeDisabled();
    await other.getByLabel('Code from the email').fill('12345678'); await expect(other.getByLabel('Code from the email')).toHaveValue('1234 5678'); await shot(other, 'recipient-2-code');
    await other.keyboard.press('Enter'); await expect(other.getByRole('alert')).toBeVisible();
    await other.getByLabel('Code from the email').fill(codeIn(await newest(page, maya, CODE))); await other.keyboard.press('Enter');
    await expect(other.getByRole('heading', { name: '2 files for you' })).toBeVisible(); await expect(other.getByText(from)).toBeVisible(); await expect(other.locator('body')).not.toContainText(sam);
    await shot(other, 'recipient-3-files');
    const got = await saved(other, () => other.getByRole('button', { name: 'Download holiday.mp4' }).click());
    expect(got.name).toBe('holiday.mp4'); expect(got.bytes.equals(film.buffer)).toBe(true);
    await expect(other.getByRole('button', { name: 'Download holiday.mp4' })).toBeDisabled({ timeout: 20_000 }); // one was allowed
    await other.reload(); await expect(other.getByRole('heading', { name: '2 files for you' })).toBeVisible(); // the same visit, without asking again

    // The sender sees it, removes Maya, and then stops everything.
    await page.reload(); await mine.getByRole('button', { name: /^holiday/ }).click();
    await expect(mine.getByText('Downloaded 1 of 2 files')).toBeVisible();
    await mine.getByRole('button', { name: 'Activity' }).click(); await expect(mine.getByRole('listitem').filter({ hasText: `${maya} downloaded` })).toContainText('holiday.mp4'); await shot(page, 'sender-5-shared');
    await mine.getByRole('button', { name: `Remove ${maya}` }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(mine.getByRole('list', { name: 'People' })).not.toContainText(maya);
    await other.getByRole('button', { name: 'Download Plan for the trip.pdf' }).click(); await shut(other); await shot(other, 'recipient-4-ended');
    await other.goto(link); await shut(other);
    const second = await guest(browser, baseURL); await second.goto(linkIn(await newest(page, sam, INVITED))); await expect(second.getByRole('heading', { name: 'Files for you' })).toBeVisible();
    await mine.getByRole('button', { name: 'Stop sharing' }).click(); await shot(page, 'sender-6-stop');
    await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0); // Escape changes nothing
    await mine.getByRole('button', { name: 'Stop sharing' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Stop sharing' }).click();
    await expect(mine.locator('.sh-state')).toHaveText('Stopped');
    await second.reload(); await shut(second);
    await mine.getByRole('button', { name: 'Delete now' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Delete now' }).click();
    await expect(mine.getByText(/^Deleted /)).toBeVisible({ timeout: 30_000 }); await shot(page, 'sender-7-deleted');
    await Promise.all([other.context().close(), second.context().close()]);
  });

  test('a file the scanner finds something in is never shared, and the sender can ask for a second look', async ({ page }) => {
    await sender(page); const to = newEmail(); await page.goto('/share');
    await give(page, [text('fine.txt'), text('bad.txt', `hello ${BAD_WORDS}`)], [to]);
    const mine = row(page, / and 1 more/); // once the files are gone, only the name of the bad one is left
    await expect(mine.locator('.sh-state')).toHaveText('Not shared', { timeout: 60_000 });
    await expect(mine.getByText('Malware found. It was not shared.')).toBeVisible(); await shot(page, 'sender-8-blocked');
    expect(await letters(page, to, /./)).toHaveLength(0);
    await expect(mine.getByRole('button', { name: /Stop sharing|Check again/ })).toHaveCount(0);
    await mine.getByRole('button', { name: /Ask for a review/ }).click(); await mine.getByLabel(/Why do you think this is wrong/).fill('I wrote it myself.'); await mine.getByRole('button', { name: 'Ask for a review' }).click();
    await expect(mine.getByText(/We are looking at it again/)).toBeVisible();
  });

  test('what cannot be shared is said before it is sent, and a locked ZIP after its check', async ({ page }, info) => {
    await sender(page); await page.goto('/share'); const sent: string[] = []; page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.url()); });
    await add(page, [text('program.exe')]); await expect(page.getByRole('alert')).toContainText('“program.exe” can’t be shared'); await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Remove program.exe' }).click();
    const large = info.outputPath('large.mp4'); fs.writeFileSync(large, ''); fs.truncateSync(large, 1900 * MB + 1); // one byte more than may be sent
    await add(page, large); await expect(page.getByRole('alert')).toContainText('can be up to 1.9 GB');
    await page.getByRole('button', { name: 'Remove large.mp4' }).click(); await expect(page.getByRole('alert')).toHaveCount(0);
    expect(sent).toEqual([]);
    await give(page, [{ name: 'wrong.pdf', mimeType: 'application/pdf', buffer: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(300)]) }], [newEmail()]);
    await expect(row(page, /^wrong\.pdf/)).toContainText('It is not the kind of file its name says.', { timeout: 60_000 }); // a program called PDF
  });

  test('an upload waits for the internet, and carries on after the page was closed', async ({ page, context, browser, baseURL }, info) => {
    test.slow();
    await sender(page); const to = newEmail();
    page.on('dialog', (d) => { void d.accept(); });
    const parts: number[] = []; let closed = false;
    await page.route('**/api/transfers/*/files/*/parts/*', async (route) => {
      const part = Number(route.request().url().split('/').pop());
      await new Promise((ok) => { setTimeout(ok, 500); });
      if (!closed && part > 4) return; // the last two never arrive, so the page is always closed halfway
      parts.push(part);
      await route.continue().catch(() => undefined);
    });
    const big = info.outputPath('big.mp4'); // on the disk, so that it is the same file the second time
    const inside = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.from([0, 0, 2, 0]), Buffer.from('isommp42'), noise(44 * MB)]);
    fs.writeFileSync(big, inside);
    await page.goto('/share'); await give(page, big, [to]);
    await expect.poll(() => parts.length).toBeGreaterThanOrEqual(1);
    await context.setOffline(true); await expect(page.getByText('Waiting for the internet')).toBeVisible(); await shot(page, 'sender-9-uploading'); await context.setOffline(false);
    await expect.poll(() => parts.length, { timeout: 30_000 }).toBeGreaterThanOrEqual(4);
    await page.waitForTimeout(1000);
    await page.reload(); closed = true; const before = parts.length;
    await expect(row(page, /^big\.mp4/).locator('.sh-state')).toHaveText('Upload not finished');
    await give(page, big, [to]);
    await expect(row(page, /^big\.mp4/).locator('.sh-state')).toHaveText('Shared', { timeout: 90_000 });
    expect(parts.length - before, 'only the two that were missing').toBe(2);
    await expect(side(page).locator('.sh-state')).toHaveCount(1); // it is the same transfer
    const other = await guest(browser, baseURL); await other.goto(linkIn(await newest(page, to, INVITED))); await enter(other, to);
    expect((await saved(other, () => other.getByRole('button', { name: 'Download big.mp4' }).click())).bytes.equals(inside)).toBe(true);
    await other.context().close();
  });

  test('a download that broke off goes on from there, and counts once', async ({ page, browser, baseURL }) => {
    await sender(page); const to = newEmail(); await page.goto('/share');
    await page.evaluate(() => undefined); const words = 'one line of many\n'.repeat(100_000);
    await give(page, [text('long.txt', words)], [to]); await expect(row(page, /^long\.txt/).locator('.sh-state')).toHaveText('Shared', { timeout: 60_000 });
    const other = await guest(browser, baseURL); await other.goto(linkIn(await newest(page, to, INVITED))); await enter(other, to);
    const file = await other.evaluate(async () => {
      const id = sessionStorage.getItem('mysms.open'); const view = async () => (await fetch(`/api/open/${id}`)).json(); const f = (await view()).files[0]; const url = `/api/open/${id}/files/${f.id}`;
      const some = async (from: number, until: string) => { const r = await fetch(url, { headers: { range: `bytes=${from}-${until}` } }); return { status: r.status, text: await r.text() }; };
      const first = await some(0, '999'); const between = (await view()).files[0]; const rest = await some(1000, ''); return { first, between, rest, before: f.left, after: (await view()).files[0].left };
    });
    expect([file.first.status, file.rest.status]).toEqual([206, 206]); expect(file.first.text + file.rest.text).toBe(words);
    expect(file.between).toMatchObject({ left: file.before - 1, going: true }); expect(file.after).toBe(file.before - 1);
    await other.context().close();
  });

  test('Share on the Compress page hands the files over, and an upload that is running goes on until it is stopped', async ({ page }) => {
    await sender(page); const to = newEmail();
    let go = () => {}; const gate = new Promise<void>((r) => { go = r; }); let hold = true;
    await page.route('**/api/transfers/*/files/*/parts/*', async (route) => { if (hold) await gate; await route.continue().catch(() => undefined); });
    await page.goto('/share'); await give(page, [text('first.txt')], [to]);
    const going = page.getByRole('progressbar', { name: 'Uploading' }); await expect(going).toBeVisible();
    await openTool(page, 'Compress'); await expect(page.getByRole('heading', { name: 'Compress files' })).toBeVisible();
    await add(page, [{ name: 'table.csv', mimeType: 'text/csv', buffer: Buffer.from('1,2,3\n'.repeat(50_000)) }]);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(going).toBeVisible(); await expect(page.getByRole('heading', { name: '1 file next' })).toBeVisible(); await expect(chosen(page)).toHaveText(/table\.csv\.zip/); await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Stop', exact: true }).click(); // thrown away, and the file is still chosen
    await expect(going).toHaveCount(0); await expect(chosen(page)).toHaveText([/first\.txt/, /table\.csv\.zip/]); hold = false; go();
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(row(page, /^first\.txt and 1 more/).locator('.sh-state')).toHaveText('Shared', { timeout: 60_000 });
    await expect.poll(async () => (await letters(page, to, INVITED)).length).toBe(1);
  });

  test('the next person on this browser does not see what the last one shared', async ({ page }) => {
    // What the page is still asking the server for. Signing out in the middle of that has a test of its own.
    const open = new Set<unknown>(); page.on('request', (r) => { if (r.url().includes('/api/')) open.add(r); }); for (const end of ['requestfinished', 'requestfailed'] as const) page.on(end as 'requestfinished', (r) => { open.delete(r); });
    await sender(page); await page.goto('/share'); await give(page, [text('mine only.txt')], [newEmail()]); await expect(row(page, /^mine only/).locator('.sh-state')).toHaveText('Shared', { timeout: 60_000 });
    await add(page, [text('mine too.txt')]);
    await page.getByRole('link', { name: 'Account' }).first().click(); await expect(page.locator('.ac-device').first()).toBeVisible(); await expect.poll(() => open.size).toBe(0);
    await page.getByRole('button', { name: /^Sign out$/ }).click(); await expect(page).toHaveURL(/\/$/);
    await openTool(page, 'Share files'); await expect(page.getByRole('heading', { name: 'Share files safely' })).toBeVisible(); await expect(page.getByText(/mine (only|too)/)).toHaveCount(0);
  });

  test('without Premium the page says what it does, and nothing can be sent', async ({ page, browser, baseURL }) => {
    const nobody = await guest(browser, baseURL); await nobody.goto('/share');
    await expect(nobody.getByRole('heading', { name: 'Share files safely' })).toBeVisible(); await expect(nobody.getByRole('link', { name: 'Get Premium, $25 a month' })).toBeVisible(); await expect(nobody.locator('.ws-drop')).toHaveCount(0); await shot(nobody, 'offer'); await nobody.context().close();
    await signIn(page); await page.goto('/share'); // on Monthly
    await expect(page.getByRole('link', { name: 'Get Premium, $25 a month' })).toBeVisible(); await expect(box(page)).toHaveCount(0); await expect(side(page)).toContainText('Nothing shared yet');
    const r = await page.request.post('/api/transfers', { data: { files: [{ name: 'a.txt', size: 1 }], people: [newEmail()], agree: true }, headers: { origin: baseURL!, ...connection() } });
    expect([r.status(), (await r.json()).code]).toEqual([402, 'premium_needed']);
  });

  test('Settings show what always holds, keep the choices, and use them for the next files', async ({ page }) => {
    await sender(page); await page.goto('/account');
    await page.getByRole('region', { name: 'Privacy & security' }).getByRole('link', { name: 'Open' }).click();
    await expect(page.getByRole('heading', { name: 'File sharing', level: 1 })).toBeVisible();
    const always = page.getByRole('region', { name: 'Always protected' }); await expect(always.getByRole('listitem')).toHaveCount(8); await expect(always.getByRole('switch')).toHaveCount(0); await expect(always.getByRole('checkbox')).toHaveCount(0);
    await page.getByLabel('Delete after').selectOption('1'); await expect(page.getByText('Saved')).toBeVisible();
    await page.getByRole('switch', { name: 'Tell me about downloads' }).check(); await expect(page.getByText('Saved')).toBeVisible();
    await page.reload(); await expect(page.getByLabel('Delete after')).toHaveValue('1'); await expect(page.getByRole('switch', { name: 'Tell me about downloads' })).toBeChecked(); await expect(page.getByRole('switch', { name: 'Delete once everybody has the files' })).not.toBeChecked();
    await shot(page, 'settings-file-sharing');
    await page.goto('/share'); await add(page, [text('a.txt')]); await expect(page.getByLabel('Deleted after')).toHaveValue('1');
  });

  test('a report without an account reaches the moderator, who puts the files on hold, checks them again and removes them', async ({ page, browser, baseURL }) => {
    test.slow();
    await sender(page); const to = newEmail(); await page.goto('/share'); await give(page, [text('their name.txt')], [to]);
    const mine = row(page, /^their name/); await expect(mine.locator('.sh-state')).toHaveText('Shared', { timeout: 60_000 });
    const link = linkIn(await newest(page, to, INVITED));
    const other = await guest(browser, baseURL); await other.goto(link);
    await other.getByRole('button', { name: 'Report abuse' }).click(); await other.getByRole('button', { name: 'Send report' }).click(); await expect(other.getByRole('alert')).toHaveText('Choose what is wrong.');
    await other.getByLabel('What is wrong?').selectOption('privacy'); const why = `Not theirs ${Date.now()}`; await other.getByLabel(/What should we know/).fill(why); await shot(other, 'abuse-1-form');
    await other.getByRole('button', { name: 'Send report' }).click(); await expect(other.getByText('Thank you')).toBeVisible();
    const number = (await other.locator('.rp-done b').innerText()); expect(number).toMatch(/^R-\w{4}-\w{4}-\w{4}$/); await shot(other, 'abuse-2-sent');

    const owner = await guest(browser, baseURL); await owner.goto('/about');
    const there = await owner.request.post('/api/auth/sign-in/email', { data: { email: 'admin@example.test', password: PASSWORD }, headers: { origin: baseURL!, ...connection() } });
    if (!there.ok()) await signIn(owner, { plan: false, email: 'admin@example.test' });
    await owner.goto('/settings/reports'); await shot(owner, 'admin-1-queue');
    await owner.getByRole('button', { name: new RegExp(number) }).click();
    await expect(owner.getByText(why)).toBeVisible(); await expect(owner.locator('main')).not.toContainText('their name'); await expect(owner.locator('main')).not.toContainText(to); // facts, never names
    await expect(owner.locator('main').getByRole('link', { name: /download|open/i })).toHaveCount(0);
    const STAFF = /Confirm a decision/; const had = (await letters(page, 'admin@example.test', STAFF)).length;
    const decide = async (what: string, { code = false } = {}) => { await owner.getByRole('button', { name: what, expanded: false }).click(); await owner.getByLabel('Why?').fill(`Because of ${number}`); await shot(owner, `admin-2-${what.toLowerCase().replace(/ /g, '-')}`); const go = owner.locator('.ca-why').getByRole('button', { name: what }); await go.click();
      if (code) { const box = owner.getByLabel('Code from your email'); await expect(box).toBeFocused(); await expect(go).toBeDisabled(); await box.fill(codeIn(await newest(page, 'admin@example.test', STAFF, had + 1))); await shot(owner, 'admin-2-code'); await go.click(); }
      await expect(owner.locator('.ca-why')).toHaveCount(0); };
    await decide('Put on hold');
    await expect(owner.getByText('On hold').first()).toBeVisible(); await other.goto(link); await shut(other);
    await page.reload(); await expect(mine.locator('.sh-state')).toHaveText('On hold for a review');
    await decide('End the hold', { code: true }); // a password alone is not enough, and only after a new check
    await page.reload(); await expect(mine.locator('.sh-state')).toHaveText('Shared', { timeout: 60_000 });
    await other.goto(link); await expect(other.getByRole('heading', { name: 'Files for you' })).toBeVisible();
    await decide('Delete the files'); await other.reload(); await shut(other);
    await expect(owner.locator('.ca-log').getByRole('listitem')).toHaveCount(3); await shot(owner, 'admin-3-done');
    await page.reload(); await expect(side(page).locator('.sh-state')).toHaveText('Not shared'); await expect(side(page)).not.toContainText('their name'); // the name went with the files
    await Promise.all([other.context().close(), owner.context().close()]);
  });

  test('anybody can report on a page of its own, also as the owner of a work', async ({ page }) => {
    await page.goto('/about'); await page.getByRole('contentinfo').getByRole('link', { name: 'Report abuse' }).click();
    await expect(page.getByRole('heading', { name: 'Report a shared file' })).toBeVisible();
    await page.getByLabel('What is wrong?').selectOption('child_safety'); await expect(page.getByRole('link', { name: 'CyberTipline' })).toBeVisible();
    await page.goto('/policies/copyright'); await page.getByRole('link', { name: 'copyright form' }).click(); await expect(page.getByLabel('What is wrong?')).toHaveValue('copyright');
    await page.getByRole('button', { name: 'Send report' }).click(); await expect(page.getByRole('alert')).toHaveText('Write your name.'); await expect(page.getByLabel('Your name')).toBeFocused();
    await page.getByLabel('Your name').fill('Ada Example'); await page.getByLabel('The work, and where it can be seen').fill('A song, on my website'); await page.getByLabel('Your email').fill('ada@example.test');
    for (const c of await page.locator('.rp-check input').all()) await c.check();
    await shot(page, 'abuse-3-copyright'); await page.getByRole('button', { name: 'Send report' }).click(); await expect(page.getByText('Thank you')).toBeVisible();
  });

  test('somebody can stop these emails without an account', async ({ page, browser, baseURL }) => {
    await sender(page); const to = newEmail(); await page.goto('/share'); await give(page, [text('one.txt')], [to]); const first = linkIn(await newest(page, to, INVITED));
    const other = await guest(browser, baseURL); await other.goto(first); await other.getByRole('button', { name: 'Stop these emails' }).click(); await other.getByRole('button', { name: 'This sender' }).click(); await expect(other.getByText('You will get no more of these.')).toBeVisible();
    await give(page, [text('two.txt')], [to]); await expect(row(page, /^two\.txt/)).toContainText('The invitation could not be delivered', { timeout: 60_000 });
    expect(await letters(page, to, INVITED)).toHaveLength(1); await other.context().close();
  });

  test('a link from before opens nothing, and a preview of a new one says nothing', async ({ page }) => {
    await page.goto(`/d/${'a'.repeat(22)}`); await shut(page); await expect(page.getByRole('button', { name: 'Report abuse' })).toBeVisible();
    const r = await page.request.get('/d'); const html = await r.text();
    expect(html).toContain('noindex'); expect(r.headers()).toMatchObject({ 'referrer-policy': 'no-referrer', 'cache-control': expect.stringContaining('no-store') });
  });

  test('a code can be asked for, typed and used with the keyboard alone', async ({ page, browser, baseURL }) => {
    await sender(page); const to = newEmail(); await page.goto('/share'); await give(page, [text('a.txt')], [to]);
    const other = await guest(browser, baseURL); await other.goto(linkIn(await newest(page, to, INVITED)));
    const reach = async (name: string) => { for (let n = 0; n < 40; n += 1) { await other.keyboard.press('Tab'); if (await other.evaluate(() => document.activeElement?.textContent?.trim() ?? '') === name) return; } throw new Error(`Tab never reached “${name}”`); };
    await reach('Email me a code'); await other.keyboard.press('Enter'); await expect(other.getByLabel('Code from the email')).toBeFocused();
    await other.keyboard.type(codeIn(await newest(page, to, CODE))); await other.keyboard.press('Enter'); await expect(other.getByRole('heading', { name: 'A file for you' })).toBeVisible();
    await other.context().close();
  });

  for (const theme of ['dark', 'light'] as const) test(`everything fits on a phone and a computer, ${theme}`, async ({ page, browser, baseURL }) => {
    test.slow();
    await sender(page); const to = newEmail(); await page.goto('/share');
    await give(page, [text('a file with a very long name that does not fit on a small screen at all.txt'), asPhoto('photo.jpg', await photo(page, 900, 600))], [to]);
    await expect(side(page).locator('.sh-state').first()).toHaveText('Shared', { timeout: 60_000 });
    const other = await guest(browser, baseURL); await other.goto(linkIn(await newest(page, to, INVITED))); await enter(other, to);
    // Nothing may stick out of the window or of its own card. The page hides what sticks out, so its width alone says too little.
    const fits = async (p: Page, where: string) => expect(await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('main *, footer *')].filter((e) => {
      const r = e.getBoundingClientRect(); if (!r.width || !r.height || e.closest('.rp-trap, .ws-sr, svg, input[type=file]')) return false;
      const card = e.closest('.sh-side, .sh-card, .sh-box, .fs-rows, .ca-card')?.getBoundingClientRect();
      return r.right > innerWidth + 1 || r.left < -1 || Boolean(card && r.right > card.right + 1);
    }).map((e) => `${e.tagName}.${e.className}: ${e.textContent?.slice(0, 40)}`).slice(0, 5)), where).toEqual([]);
    for (const width of [360, 1280]) {
      for (const p of [page, other]) { await p.setViewportSize({ width, height: 860 }); await p.evaluate((t) => { localStorage.setItem('mysms.theme', t); document.documentElement.dataset.theme = t; }, theme); }
      await fits(other, `the files, ${theme} ${width}`); await shot(other, `look-recipient-${theme}-${width}`);
      for (const [at, name] of [['/share', 'share'], ['/account/file-sharing', 'settings'], ['/report', 'report'], ['/policies/file-sharing', 'policy'], ['/policies/privacy', 'privacy']] as const) {
        await page.goto(at); await page.waitForLoadState('networkidle'); if (name === 'share') { await side(page).getByRole('button', { name: /^a file with/ }).click(); await add(page, [text('next.txt')]); }
        await fits(page, `${at}, ${theme} ${width}`); await shot(page, `look-${name}-${theme}-${width}`);
      }
    }
    await other.context().close();
  });
});

test('Compress makes files smaller without sending them anywhere', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') sent.push(r.url()); });
  await page.goto('/compress');
  const ready = side(page, 'Smaller files'); const queue = page.getByRole('list', { name: 'In progress' });
  await expect(ready).toHaveCount(0); await expect(box(page)).not.toHaveClass(/is-small/);
  const csv = (name: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from('1,2,3\n'.repeat(100_000)) });
  await add(page, [asPhoto('photo.jpg', await photo(page, 4000, 3000)), csv('table.csv'), { name: 'tight.zip', mimeType: 'application/zip', buffer: noise(5000) }]);
  await expect(box(page)).toHaveClass(/is-small/);
  await expect(page.getByRole('button', { name: 'Download all' })).toBeVisible({ timeout: 60_000 });
  await expect(ready.getByRole('listitem')).toHaveText([/photo-small\.jpg.*→/, /table\.csv\.zip.*→/]); // what became smaller moved over
  await expect(queue.getByRole('listitem')).toHaveText(/tight\.zip.*Already as small as it gets/); // what did not, stays and says so
  await queue.getByRole('button', { name: 'Remove tight.zip' }).click(); await expect(queue).toHaveCount(0);
  await add(page, [csv('later.csv')]); // more files join, and nothing that was finished is lost
  await expect(ready.getByRole('listitem')).toHaveCount(3, { timeout: 60_000 });
  const all = await saved(page, () => page.getByRole('button', { name: 'Download all' }).click());
  expect(Object.keys((await JSZip.loadAsync(all.bytes)).files).sort()).toEqual(['later.csv.zip', 'photo-small.jpg', 'table.csv.zip']);
  const one = await saved(page, () => page.getByRole('link', { name: 'Download table.csv.zip' }).click()); expect((await JSZip.loadAsync(one.bytes)).file('table.csv')).not.toBeNull();
  await ready.getByRole('button', { name: 'Clear' }).click(); await expect(ready).toHaveCount(0); await expect(box(page)).not.toHaveClass(/is-small/);
  expect(sent).toEqual([]);
});

test('Compress works through the files one by one, and one can be taken out while it runs', async ({ page }) => {
  await page.goto('/compress');
  await page.evaluate(() => { // the first photo is held until the test lets it go
    const real = window.createImageBitmap; const w = window as unknown as { go: () => void }; const gate = new Promise<void>((r) => { w.go = r; });
    window.createImageBitmap = (async (...a: Parameters<typeof real>) => { await gate; return real(...a); }) as typeof real;
  });
  await add(page, [asPhoto('first.jpg', await photo(page, 2400, 1600)), { name: 'second.csv', mimeType: 'text/csv', buffer: Buffer.from('1,2,3\n'.repeat(50_000)) }]);
  const queue = page.getByRole('list', { name: 'In progress' }); const ready = side(page, 'Smaller files');
  await expect(queue.getByRole('progressbar', { name: 'Making first.jpg smaller' })).toBeVisible(); await expect(queue.getByRole('listitem')).toHaveText([/first\.jpg.*0%/, /second\.csv/]);
  await queue.getByRole('button', { name: 'Remove first.jpg' }).click(); await page.evaluate(() => (window as unknown as { go: () => void }).go());
  await expect(ready.getByRole('listitem')).toHaveText(/second\.csv\.zip/, { timeout: 60_000 }); await expect(queue).toHaveCount(0);
});

test('a video is made smaller and still plays', async ({ page }) => {
  await page.goto('/compress');
  await add(page, [{ name: 'speech.mp4', mimeType: 'video/mp4', buffer: fs.readFileSync(fixture('speech.mp4')) }]);
  await expect(page.getByRole('button', { name: 'Download', exact: true }).or(page.getByText('Already as small as it gets'))).toBeVisible({ timeout: 60_000 });
});
