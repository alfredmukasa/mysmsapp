import fs from 'node:fs';
import { createRequire } from 'node:module';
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

// `npm run dev` and `npm run build` are the plain web app, as before.
// The cf:* and deploy:* scripts set MYSMS_CF=1 to add the Cloudflare Worker.
export default defineConfig(async () => {
  // Anything started by `cf` must build the Worker too. Otherwise it would upload whatever an
  // earlier build left behind, without passing the production check in cloudflare.config.ts.
  const cloudflareBuild = process.env.MYSMS_CF === '1' || Boolean(process.env.CLOUDFLARE_VITE_FORCE_BUILD_OUTPUT);
  const plugins: PluginOption[] = [react(), ocrData()];
  if (cloudflareBuild) {
    const { cloudflare } = await import('@cloudflare/vite-plugin');
    plugins.push(cloudflare());
    // Cloudflare adds these headers to the site's files. Only the built site: the development
    // server puts its own scripts in the page, which the policy would (rightly) refuse.
    plugins.push({ name: 'site-headers', apply: 'build', applyToEnvironment: (e) => e.name === 'client', generateBundle() { this.emitFile({ type: 'asset', fileName: '_headers', source: headersFile() }); } });
  }
  return {
    plugins,
    // Every Cloudflare build serves the API from its own address.
    define: cloudflareBuild ? { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('/api') } : {},
    server: { open: !cloudflareBuild },
    build: cloudflareBuild ? {} : { outDir: 'build' },
  };
});
