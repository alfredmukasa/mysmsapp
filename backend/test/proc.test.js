const test = require('node:test');
const assert = require('node:assert/strict');
const { run } = require('../lib/proc');

test('a quick command runs and returns its output', async () => {
  assert.equal((await run('printf', ['hi'])).trim(), 'hi');
});

test('a command that runs too long is stopped', async () => {
  await assert.rejects(run('sleep', ['5'], { timeoutMs: 200 }), (e) => e.timedOut === true);
});

// The RSS watchdog reads /proc, so it only does its job on Linux (the production container).
test('a process that eats memory is stopped', { skip: process.platform !== 'linux' ? 'needs /proc (Linux)' : false }, async () => {
  const hog = 'const a = []; const t = setInterval(() => { for (let i = 0; i < 20; i++) a.push(Buffer.alloc(1e7, 1)); }, 20);';
  await assert.rejects(run(process.execPath, ['-e', hog], { maxRssMb: 200, timeoutMs: 10000 }), (e) => e.oversized === true);
});

test('a program’s complaint never says where files lie on the server', () => {
  const { cleanErr } = require('../lib/proc');
  for (const line of ['ERROR: Postprocessing: file:/work/media/1/media.mkv: Invalid data', 'error: cannot open /work/media/1/in.pdf', "Error opening '/app/x/y'"]) assert.equal(cleanErr(line), 'This file could not be processed.');
  assert.equal(cleanErr('ERROR: [youtube] abc: Video unavailable, error 410'), 'abc: Video unavailable, error 410');
  assert.equal(cleanErr('ERROR: Unsupported URL: https://example.com/a/b error'), 'Unsupported URL: https://example.com/a/b error');
});
