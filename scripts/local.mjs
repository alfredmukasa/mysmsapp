/**
 * `npm run dev`: the whole app on this machine without Docker. The Worker runs inside Vite with a
 * simulated database and storage (kept in .cloudflare/ between runs), the media service runs as a plain
 * process, and email is a stand-in. Payments are pretend too, or Stripe's own test payments when
 * `.env.stripe.local` holds a test key.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SIGNING, standIns } from '../e2e/stand-ins.mjs';
import { passMessagesOn, publishableKey, testKey } from './stripe.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUTSIDE = 5199;
const MEDIA = 5198;
const SCANNER = 5197;
/** Vite reads its settings again when they change; what is already running carries on. */
const running = (globalThis.__mysmsLocal ??= { app: 'http://localhost:5173', token: randomUUID() + randomUUID(), started: false });

function start(key) {
  running.started = true;
  const state = path.join(root, '.cloudflare');
  fs.mkdirSync(state, { recursive: true });
  const outside = standIns({ app: () => running.app, self: `http://localhost:${OUTSIDE}`, file: path.join(state, 'pretend-payments.json') });
  http.createServer(async (req, res) => {
    const answered = await outside(req, res, new URL(req.url, `http://localhost:${OUTSIDE}`)).catch((e) => { console.error(e); return false; });
    if (!answered && !res.headersSent) { res.writeHead(404); res.end(); }
  }).on('error', (e) => console.error(`Pretend email and payments could not start: ${e.message}`)).listen(OUTSIDE);

  if (key) {
    passMessagesOn({ key, secret: SIGNING, app: () => running.app });
    console.log('  Payments go to Stripe in test mode. Pay with the test card 4242 4242 4242 4242, any later date and any code.');
  }

  // Shared files have to pass the malware check here as well. Nothing pretends to be it unless somebody asks for that.
  if (process.env.LOCAL_CLAMD) {
    const scanner = spawn(process.execPath, ['server.js'], { cwd: path.join(root, 'scanner'), stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PORT: String(SCANNER), HOST: '127.0.0.1', INTERNAL_TOKEN: running.token, MAX_FILE_BYTES: String(1900 * 1024 ** 2), CLAMD_CONF: '', CLAMD_SOCKET: process.env.LOCAL_CLAMD, WORK_DIR: path.join(state, 'scanner') } });
    scanner.on('error', (e) => console.error(`The malware scanner could not start: ${e.message}`));
    process.on('exit', () => scanner.kill());
  } else if (process.env.PRETEND_SCANNER === '1') {
    // As an address, so that Vite does not put it into its own settings: it needs the packages in scanner/, which a build has not.
    import(pathToFileURL(path.join(root, 'e2e/pretend-scanner.mjs')).href).then((m) => m.pretendScanner({ port: SCANNER, token: running.token, slow: 1500 })).catch((e) => console.error(`The pretend scanner could not start. Run \`npm ci\` in scanner/ first. ${e.message}`));
    console.warn('  The malware check is PRETEND. It is only for looking at the screens.');
  } else console.warn('  No malware scanner here, so files you share wait and nobody is invited. See scanner/README.md.');

  if (!fs.existsSync(path.join(root, 'backend/node_modules'))) {
    console.warn('\n  Video, transcripts and Office files are off. Run `npm ci` in backend/ to add them.\n');
    return;
  }
  if (process.platform === 'darwin') {
    const dirs = [...(process.env.PATH ?? '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', '/Applications/LibreOffice.app/Contents/MacOS'];
    const wanted = [['soffice', '--cask libreoffice', 'Word, Excel and PowerPoint'], ['pdftoppm', 'poppler', 'documents to images'], ['magick', 'imagemagick', 'WebP and photo formats']];
    for (const [bin, brew, what] of wanted) if (!dirs.some((d) => fs.existsSync(path.join(d, bin)))) console.warn(`  Off until installed: ${what}. Run: brew install ${brew}`);
  }
  const media = spawn(process.execPath, ['server.js'], { cwd: path.join(root, 'backend'), stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, PORT: String(MEDIA), HOST: '127.0.0.1', INTERNAL_TOKEN: running.token, MAX_CONVERT_MB: '1024' } });
  media.on('error', (e) => console.error(`The media service could not start: ${e.message}`));
  process.on('exit', () => media.kill());
}

/** Set everything up, and give Vite a plugin that tells the stand-ins where the app ended up. */
export async function prepare() {
  const key = testKey(root);
  Object.assign(process.env, {
    MEDIA_CONTAINER: 'off', LOCAL_MEDIA: `http://127.0.0.1:${MEDIA}`, LOCAL_MEDIA_TOKEN: running.token, LOCAL_SCANNER: `http://127.0.0.1:${SCANNER}`, LOCAL_SCANNER_TOKEN: running.token,
    LOCAL_MAIL: `http://localhost:${OUTSIDE}`, STRIPE_WEBHOOK_SECRET: SIGNING,
    LOCAL_PAYMENTS: key ? '' : `http://localhost:${OUTSIDE}`, STRIPE_SECRET_KEY: key ?? 'sk_test_only_for_this_machine',
    STRIPE_PUBLISHABLE_KEY: (key && publishableKey(root)) ?? '', APP_PAYMENTS: 'ios,android',
  });
  process.env.CONFIRM_EMAIL ||= 'off'; // sign up and go straight in
  process.env.PUBLIC_ORIGIN ||= 'http://localhost:5173'; // links in emails
  const applied = spawnSync(process.execPath, [path.join(root, 'node_modules/cf/bin/cf'), 'd1', 'migrations', 'apply', '00000000-0000-4000-8000-000000000001', '--local', '--mode', 'localdev'], { cwd: root, encoding: 'utf8', env: { ...process.env, CI: '1' } });
  if (applied.status) throw new Error(`The local database could not be prepared.\n${applied.stdout}\n${applied.stderr}`);
  if (!running.started) start(key);
  return {
    name: 'local-app',
    configureServer(server) {
      server.httpServer?.once('listening', () => { running.app = `http://localhost:${server.httpServer.address().port}`; });
    },
  };
}
