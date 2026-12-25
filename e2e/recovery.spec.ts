import { execFileSync } from 'node:child_process';
import { expect, fixture, signIn, test } from './helpers';

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
/** Only containers belonging to this test stack. */
const containers = () => docker('ps', '--format', '{{.Names}}').split('\n').filter((n) => /^workerd-.*-mysmsapp-test-MediaContainer-[0-9a-f]+$/.test(n));

test('a job survives its container being killed', async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);
  await page.goto('/video-downloader');
  await page.locator('input[type=file]').setInputFiles(fixture('speech.mp4'));
  await page.getByRole('button', { name: 'Transcribe', exact: true }).click();
  const job = async () => (await (await page.request.get('/api/jobs')).json()).jobs[0];
  await expect.poll(async () => { const j = await job(); return j?.status === 'running' && j.progress.phase; }, { timeout: 120_000, intervals: [200] }).toMatch(/model|transcribe|extract/);
  const { id } = await job();
  const [running] = containers();
  docker('kill', running);
  await expect(page.getByRole('region', { name: 'Transcript' })).toContainText(/lazy dog/i, { timeout: 240_000 });
  expect(await job()).toMatchObject({ id, status: 'done' });
});
