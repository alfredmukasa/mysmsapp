import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { defineConfig, type PluginOption } from 'vite';
import react from '@vitejs/plugin-react';
import { headersFile } from './worker/src/headers.ts';

/** Text recognition asks for its language file by this exact name, so it cannot be a hashed asset. */
const ENGLISH = createRequire(import.meta.url).resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
const ocrData = (): PluginOption => ({
  name: 'ocr-data',
  applyToEnvironment: (e) => e.name === 'client',
  configureServer(server) {
    server.middlewares.use('/ocr/eng.traineddata.gz', (_req, res) => { res.setHeader('Content-Type', 'application/gzip'); fs.createReadStream(ENGLISH).pipe(res); });
  },
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'ocr/eng.traineddata.gz', source: fs.readFileSync(ENGLISH) }); },
});

/**
 * Says which copy this is: "local" from the development server, "staging" for the test site, which workspace.css colours blue.
 * The live site has no mark. It is green, like a local copy.
 */
const whichCopy = (): PluginOption => {
  let copy = '';
  return {
    name: 'which-copy',
    configResolved: ({ command, mode }) => { copy = command === 'serve' ? 'local' : mode === 'staging' ? 'staging' : ''; },
    transformIndexHtml: (html) => (copy ? html.replace('<html ', `<html data-copy="${copy}" `) : html),
  };
};

// `npm run dev` runs the whole app on this machine (scripts/local.mjs). `npm run dev:web` is only the
// website, and `npm run build` is the plain web app, as before.
// The cf:* and deploy:* scripts set MYSMS_CF=1 to add the Cloudflare Worker.
export default defineConfig(async ({ command, mode, isPreview }) => {
  // Anything started by `cf` must build the Worker too. Otherwise it would upload whatever an
  // earlier build left behind, without passing the production check in cloudflare.config.ts.
  const full = command === 'serve' && !isPreview && mode === 'development' && process.env.MYSMS_CF !== '1';
  const local = full ? await (await import('./scripts/local.mjs')).prepare() : null;
  const cloudflareBuild = full || process.env.MYSMS_CF === '1' || Boolean(process.env.CLOUDFLARE_VITE_FORCE_BUILD_OUTPUT);
  const plugins: PluginOption[] = [react(), ocrData(), whichCopy(), local];
  if (cloudflareBuild) {
    const { cloudflare } = await import('@cloudflare/vite-plugin');
    plugins.push(cloudflare());
    // Cloudflare adds these headers to the site's files. Only the built site: the development
    // server puts its own scripts in the page, which the policy would (rightly) refuse.
    plugins.push({ name: 'site-headers', apply: 'build', applyToEnvironment: (e) => e.name === 'client', generateBundle() { this.emitFile({ type: 'asset', fileName: '_headers', source: headersFile() }); } });
  }
  return {
    plugins,
    // The Outlook reader asks for a large library of old alphabets, which browsers already know.
    resolve: { alias: { 'iconv-lite': fileURLToPath(new URL('./src/workspace/office/iconv.ts', import.meta.url)) } },
    // Every Cloudflare build serves the API from its own address.
    define: cloudflareBuild ? { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('/api') } : {},
    // Test reports are web pages too. Writing one must not reload the app someone has open.
    server: { open: full || !cloudflareBuild, watch: { ignored: ['**/playwright-report/**', '**/test-results/**'] } },
    build: cloudflareBuild ? {} : { outDir: 'build' },
  };
});
