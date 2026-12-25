import { defineConfig, type PluginOption } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev` and `npm run build` are the plain web app, as before.
// The cf:* and deploy:* scripts set MYSMS_CF=1 to add the Cloudflare Worker.
export default defineConfig(async () => {
  // Anything started by `cf` must build the Worker too. Otherwise it would upload whatever an
  // earlier build left behind, without passing the production check in cloudflare.config.ts.
  const cloudflareBuild = process.env.MYSMS_CF === '1' || Boolean(process.env.CLOUDFLARE_VITE_FORCE_BUILD_OUTPUT);
  const plugins: PluginOption[] = [react()];
  if (cloudflareBuild) {
    const { cloudflare } = await import('@cloudflare/vite-plugin');
    plugins.push(cloudflare());
  }
  return {
    plugins,
    // Every Cloudflare build serves the API from its own address.
    define: cloudflareBuild ? { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('/api') } : {},
    server: { open: !cloudflareBuild },
    build: cloudflareBuild ? {} : { outDir: 'build' },
  };
});
