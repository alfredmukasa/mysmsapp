/**
 * For tests and for looking at the screens on this machine: the real scanner service (scanner/app.js, with its real look
 * at each file) in front of a ClamAV that is NOT real. It says "found" about files that hold the words below and "OK"
 * about the rest, so it proves nothing about malware. The real one is tested in scanner/test/real.js. It can only be
 * reached through LOCAL_SCANNER, which cloudflare.config.ts leaves empty everywhere but on this machine.
 */
import { createReadStream } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../scanner/app.js';

export const BAD_WORDS = 'PRETEND MALWARE FOR TESTS';

async function holds(path, words) {
  let end = '';
  for await (const chunk of createReadStream(path, 'latin1')) { const text = end + chunk; if (text.includes(words)) return true; end = text.slice(-words.length); }
  return false;
}

/** `slow` is how long each answer takes, so that the screens in between can be seen. */
export async function pretendScanner({ port, token, slow = 0 }) {
  const dir = await mkdtemp(join(tmpdir(), 'pretend-scanner-'));
  const socket = join(dir, 's.sock');
  createServer((c) => {
    c.on('error', () => {});
    c.on('data', async (d) => {
      const command = d.toString().replace(/^z|\0$/g, '');
      if (command === 'VERSION') return c.end(`ClamAV pretend/1/${new Date().toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, '$1 $3 $2 $5 $4')}\0`);
      const path = command.slice(5);
      await new Promise((r) => { setTimeout(r, slow); });
      return c.end(`${path}: ${await holds(path, BAD_WORDS) ? 'Pretend.Test FOUND' : 'OK'}\0`);
    });
  }).listen(socket);
  return createApp({ token, socket, dir: join(dir, 'in'), maxBytes: 1900 * 1024 ** 2 }).listen(port, '127.0.0.1');
}
