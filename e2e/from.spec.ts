import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, sender, signIn, test } from './helpers';

const added = (page: Page) => page.locator('.sh-chosen li');
const from = async (page: Page, place: string) => { await page.getByRole('button', { name: 'Add from' }).click(); await page.getByRole('menuitem', { name: place }).click(); };
/** This copy has no keys for cloud drives, so their answers are made up here. The server's side is in worker/test/from.test.ts. */
const withPlaces = (page: Page) => page.context().route('**/api/config', async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...(await r.json()), places: ['google', 'dropbox'] } }); });
/** The other site, which sends people straight back. */
const otherSite = (page: Page, place: string) => page.context().route(`**/api/from/${place}/open*`, (route) => route.fulfill({ contentType: 'text/html', body: `<html data-mark="${new URL(route.request().url()).searchParams.get('for')}" data-ok="1"><script src="/done.js"></script></html>` }));
const file = (name: string) => ({ headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name) }, body: 'hello' });

test.describe('adding files from elsewhere', () => {
  test.use({ allow: [[/Failed to load resource: the server responded with a status of 4(00|15|22)/], { scope: 'test' }] });

  test('a link brings the file itself, and a private address is refused', async ({ page }) => {
    await sender(page); await page.goto('/share');
    await from(page, 'By URL');
    const ask = page.getByRole('dialog', { name: 'Add by URL' });
    await expect(ask.getByLabel('Link to a file')).toBeFocused(); // not the Close button
    for (const bad of ['http://fixtures.mysms.test/to-internal.mp4', 'http://192.168.1.1/a.pdf']) {
      await ask.getByLabel('Link to a file').fill(bad); await ask.getByRole('button', { name: 'Add' }).click();
      await expect(ask.getByRole('alert')).toHaveText('That address is not allowed.');
      await expect(ask.getByLabel('Link to a file')).toHaveValue(bad); // still there to correct
    }
    await ask.getByLabel('Link to a file').fill('http://fixtures.mysms.test/office.docx'); await ask.getByRole('button', { name: 'Add' }).click();
    await expect(ask).toHaveCount(0); await expect(added(page)).toHaveText(/office\.docx/);
    // On Convert the same file is ready to be converted.
    await page.goto('/'); await from(page, 'By URL');
    await ask.getByLabel('Link to a file').fill('http://fixtures.mysms.test/office.docx'); await page.keyboard.press('Enter');
    await expect(page.locator('.ws-file-name')).toHaveText('office.docx'); await expect(page.getByRole('region', { name: 'Your files' })).toBeVisible();
  });

  test('a cloud drive is connected once, and then its files can be ticked', async ({ page }) => {
    await withPlaces(page); await otherSite(page, 'dropbox'); let connected = false;
    await page.context().route('**/api/from/dropbox/files*', (route) => {
      const q = new URL(route.request().url()).searchParams;
      return route.fulfill({ json: !connected ? { connected } : q.get('in') ? { connected, folders: [], files: [{ id: 'id:3', name: 'inside.pdf', size: 5 }] } : q.get('more') ? { connected, folders: [], files: [{ id: 'id:4', name: 'last.pdf', size: 5 }] } : { connected, folders: [{ id: 'id:1', name: 'Work' }], files: [{ id: 'id:2', name: 'plan.docx', size: 5 }], more: 'x' } });
    });
    await page.context().route('**/api/from/dropbox/file?*', (route) => route.fulfill(file('not used')));
    await sender(page); await page.goto('/share'); await from(page, 'Dropbox');
    const box = page.getByRole('dialog', { name: 'Dropbox' });
    connected = true;
    await box.getByRole('button', { name: 'Connect Dropbox' }).click();
    await box.getByRole('checkbox', { name: /plan\.docx/ }).check();
    await box.getByRole('button', { name: 'Show more' }).click(); await expect(box.getByText('last.pdf')).toBeVisible();
    await box.getByRole('button', { name: 'Work' }).click();
    await box.getByRole('checkbox', { name: /inside\.pdf/ }).check();
    await box.getByRole('button', { name: 'Work' }).click(); await expect(box.getByRole('checkbox', { name: /plan\.docx/ })).toBeChecked(); // it is still chosen
    await box.getByRole('button', { name: 'Add 2 files' }).click();
    await expect(box).toHaveCount(0); await expect(added(page)).toHaveText([/plan\.docx/, /inside\.pdf/]);
    // The next time nobody has to connect it.
    await from(page, 'Dropbox'); await expect(box.getByText('plan.docx')).toBeVisible();
    await page.keyboard.press('Escape'); await expect(box).toHaveCount(0);
  });

  test('files chosen in the window of Google Drive arrive on the page', async ({ page }) => {
    await withPlaces(page); await otherSite(page, 'google');
    await page.context().route('**/api/from/google/picked/*', (route) => route.fulfill({ json: { files: [{ id: '0', name: 'Plan.docx' }] } }));
    await page.context().route('**/api/from/google/picked/*/0', (route) => route.fulfill(file('Plan.docx')));
    await sender(page); await page.goto('/share'); await from(page, 'Google Drive');
    await expect(added(page)).toHaveText(/Plan\.docx/); await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('the account page connects a cloud drive, and disconnects it', async ({ page }) => {
    await signIn(page); await otherSite(page, 'dropbox'); let connected = false;
    await page.route('**/api/account', async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...(await r.json()), clouds: [{ id: 'dropbox', name: 'Dropbox', connected }] } }); });
    await page.route('**/api/from/dropbox/disconnect', (route) => { connected = false; return route.fulfill({ json: { ok: true } }); });
    await page.goto('/account');
    const connect = page.getByRole('button', { name: 'Connect Dropbox' }); await expect(connect).toBeVisible();
    connected = true; await connect.click();
    await page.getByRole('button', { name: 'Disconnect Dropbox' }).click(); await expect(connect).toBeVisible();
    await page.unrouteAll({ behavior: 'wait' }); // the page asks once more when it is shown again
  });

  test('somebody who is signed out is asked to sign in', async ({ page }) => {
    await page.goto('/compress'); await from(page, 'By URL');
    await expect(page.getByRole('alert').getByText('Sign in to add files from other places.')).toBeVisible(); await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

test('finished files are looked at first, and wait in a folder with the time they have left', async ({ page }) => {
  await signIn(page, { plan: false }); await page.goto('/');
  const files = page.getByRole('region', { name: 'Your files' });
  const keep = files.getByRole('switch', { name: 'Keep new files for 24 hours' });
  await expect(keep).not.toBeChecked(); // nothing is stored before somebody asks for it
  await keep.click(); await expect(keep).toBeChecked();
  const png = await page.evaluate(() => { const c = Object.assign(document.createElement('canvas'), { width: 40, height: 30 }); c.getContext('2d')!.fillRect(0, 0, 40, 30); return c.toDataURL('image/png').split(',')[1]; });
  await page.locator('main input[type=file]').first().setInputFiles({ name: 'night.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.locator('.ws-pick select').selectOption('jpg'); await page.locator('.ws-go').first().click();
  await expect(page.locator('.ws-file .ws-mark')).toHaveAttribute('data-status', 'done');

  // On top what was made, and the original one press away. The folders come under it.
  const which = page.getByRole('group', { name: 'Preview' });
  await expect(which.getByRole('button', { name: 'Result' })).toHaveAttribute('aria-pressed', 'true');
  await which.getByRole('button', { name: 'Original' }).click(); await expect(which.getByRole('button', { name: 'Original' })).toHaveAttribute('aria-pressed', 'true');
  expect((await files.boundingBox())!.y).toBeGreaterThan((await which.boundingBox())!.y);
  await page.getByRole('button', { name: 'Look at night.jpg' }).click();
  const large = page.getByRole('dialog', { name: /night\.jpg/ }); await expect(large).toBeVisible(); await page.keyboard.press('Escape'); await expect(large).toHaveCount(0);

  const folder = files.getByRole('button', { name: /^Converted\s*1 file\s*24 hours left/ });
  await folder.click();
  await expect(files.getByRole('listitem')).toHaveText(/night\.jpg.*24 hours left/);
  await files.getByRole('button', { name: 'Look at night.jpg' }).click(); await expect(large.getByRole('img').or(large.locator('canvas, img')).first()).toBeVisible();
  await page.keyboard.press('Escape'); await expect(large).toHaveCount(0);
  const [got] = await Promise.all([page.waitForEvent('download'), files.getByRole('link', { name: 'Download night.jpg' }).click()]);
  expect([...fs.readFileSync(await got.path()).subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  await files.getByRole('button', { name: 'Delete night.jpg' }).click(); await files.getByRole('button', { name: 'Delete night.jpg' }).click();
  await expect(files.getByRole('listitem')).toHaveCount(0);
  await files.getByRole('button', { name: 'Converted' }).click(); await expect(files.getByText('Empty').first()).toBeVisible(); await expect(folder).toHaveCount(0);
});

test('the Video page shows only its own folders, and Convert is above the files', async ({ page }) => {
  await signIn(page, { plan: false }); await page.goto('/video-downloader');
  const folders = page.getByRole('region', { name: 'Your files' }).getByRole('listitem');
  await expect(folders).toHaveText([/Videos\s*Empty/, /Transcripts\s*Empty/]);
  await expect(page.getByRole('button', { name: 'Add video' })).toBeVisible();
  // They stay there while a video is open.
  await page.locator('input[type=file]').first().setInputFiles(path.resolve(import.meta.dirname, '../backend/test/fixtures/speech.mp4'));
  await expect(page.getByRole('region', { name: 'Transcript' })).toBeVisible(); await expect(folders).toHaveCount(2);

  await page.goto('/'); await expect(folders.filter({ hasText: 'Transcripts' })).toHaveCount(0);
  await page.locator('main input[type=file]').first().setInputFiles({ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2') });
  const go = page.locator('.ws-go'); await expect(go).toBeVisible();
  expect((await go.boundingBox())!.y).toBeLessThan((await page.locator('.ws-file').boundingBox())!.y);
});

test('somebody whose files go to Google Drive reads that beside the folders, and can change it', async ({ page }) => {
  await signIn(page, { plan: false });
  await page.route('**/api/config', async (route) => { const now = await (await route.fetch()).json(); await route.fulfill({ json: { ...now, user: { ...now.user, saveTo: 'drive' } } }); });
  await page.goto('/');
  const files = page.getByRole('region', { name: 'Your files', exact: true });
  await expect(files).toContainText('New files go to your Google Drive.'); await expect(files.getByRole('switch')).toHaveCount(0);
  await files.getByRole('link', { name: 'Change' }).click();
  await expect(page.getByRole('group', { name: 'Where to save files' })).toBeInViewport();
  await page.unrouteAll({ behavior: 'wait' });
});
