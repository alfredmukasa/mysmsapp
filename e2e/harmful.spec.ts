/** Files made to do harm, opened in the browser: nothing in them runs, fills up the memory or calls another server. */
import type { Page } from '@playwright/test';
import { expect, test } from './helpers';
import { addFiles, go, type Input } from './made';
import { eml, excel, word } from './office';

/** The same file, but its list of contents says that it unpacks to several gigabytes. */
function bomb(file: Input, name: string): Input {
  const b = Buffer.from(file.buffer);
  for (let at = b.indexOf('PK\x01\x02', 0, 'latin1'); at >= 0; at = b.indexOf('PK\x01\x02', at + 4, 'latin1')) b.writeUInt32LE(0x7fffffff, at + 24);
  return { ...file, name, buffer: b };
}
const why = (page: Page, name: string) => page.locator('.ws-file').filter({ hasText: name }).locator('.ws-err');
const SCRIPT = '<html><body><h1>Your account</h1><script>document.title = "ran"; fetch("/api/config")</script><img src=x onerror="document.title = \'ran\'"></body></html>';

for (const job of ['pdf', 'text'] as const) {
  test(`a Word or Excel file that would fill up the memory is refused: ${job}`, async ({ page }) => {
    await page.goto('/');
    await addFiles(page, job === 'pdf' ? [bomb(await word(), 'big.docx'), bomb(await excel(), 'big.xlsx')] : [bomb(await word(), 'big.docx')]);
    for (const s of await page.locator('.ws-pick select').all()) await s.selectOption(job === 'pdf' ? 'pdf' : { label: 'Text' });
    await page.locator('.ws-go').click();
    await expect(why(page, 'big.docx')).toHaveText(/too large to open safely/, { timeout: 15_000 });
    if (job === 'pdf') await expect(why(page, 'big.xlsx')).toHaveText(/too large to open safely/);
  });
}

test('a web page sent with an email is only something to save, never a page of this site', async ({ page }) => {
  await page.goto('/');
  await addFiles(page, eml('hello.eml', { text: 'Please open the page.', parts: [
    { type: 'text/html', name: 'login.html', data: Buffer.from(SCRIPT) }, { type: 'image/svg+xml', name: 'logo.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>document.title="ran"</script></svg>') },
  ] }), 'pdf');
  await go(page, 'Convert');
  const links = page.locator('a.ws-result');
  await expect(links).toHaveCount(3);
  const types = await links.evaluateAll((all) => Promise.all(all.map(async (a) => [(a as HTMLAnchorElement).download, (await (await fetch((a as HTMLAnchorElement).href)).blob()).type])));
  const typeOf = Object.fromEntries(types) as Record<string, string>;
  expect(typeOf['hello.pdf']).toBe('application/pdf');
  for (const name of ['login.html', 'logo.svg']) expect(typeOf[name], JSON.stringify(types)).toBe('application/octet-stream');
  await expect(page).not.toHaveTitle(/ran/);
});
