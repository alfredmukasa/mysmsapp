import { bindings, defineConfig, defineContainer, exports, triggers } from 'cf/config';
import * as entrypoint from './worker/src/index.ts' with { type: 'cf-worker' };

/**
 * One Worker per environment, each with its own database, bucket, queue and container app.
 *
 *   local       npm run cf:dev              simulated resources, Docker container, mock-friendly
 *   staging     npm run deploy:staging
 *   production  npm run deploy:production
 *
 * Any other mode is refused, so a bare `cf deploy` cannot reach production by accident.
 */
const ENVIRONMENTS = {
  // Simulated databases still need an id for `cf d1 migrations apply --local`; these are made up.
  localdev: { suffix: 'local', environment: 'local', d1: '00000000-0000-4000-8000-000000000001' },
  test: { suffix: 'test', environment: 'local', d1: '00000000-0000-4000-8000-000000000002' },
  staging: { suffix: 'staging', environment: 'staging' },
  production: { suffix: 'production', environment: 'production' },
} as const;

export default defineConfig(({ mode }) => {
  // API-only commands (such as `cf d1 list`) load this file without a mode.
  const target = ENVIRONMENTS[(mode ?? 'localdev') as keyof typeof ENVIRONMENTS];
  if (!target) throw new Error(`Unknown mode "${mode}". Use the npm scripts: cf:dev, deploy:staging or deploy:production.`);
  if (mode === 'production' && process.env.CONFIRM_PRODUCTION !== 'yes' && process.env.MYSMS_BUILD_ONLY !== '1') {
    throw new Error('Production needs CONFIRM_PRODUCTION=yes. See docs/CLOUDFLARE.md.');
  }
  const { suffix, environment } = target;
  const local = environment === 'local';
  const name = (part: string) => `mysmsapp-${part}-${suffix}`;
  const setting = (key: string, fallback = '') => process.env[key] ?? fallback;

  const databaseId = 'd1' in target ? target.d1 : setting('D1_DATABASE_ID');

  // Containers need the Workers Paid plan. MEDIA_CONTAINER=off deploys everything else without one:
  // video, transcription and server conversion then answer 503 instead of blocking the whole app.
  const mediaSetting = setting('MEDIA_CONTAINER') || 'on';
  if (!['on', 'off'].includes(mediaSetting)) throw new Error(`MEDIA_CONTAINER must be "on" or "off", not "${mediaSetting}".`);
  const withContainer = mediaSetting === 'on';

  const media = defineContainer({
    name: name('media'),
    schedulingPolicy: 'durable-object',
    images: { backend: { dockerfile: './backend/Dockerfile' } },
    observability: { logs: { enabled: true } },
  });

  return {
    worker: {
      name: `mysmsapp-${suffix}`,
      entrypoint,
      compatibilityDate: '2026-12-01',
      compatibilityFlags: ['nodejs_compat'],
      // `/s/*` is the public shared-message link: the Worker serves it with its own
      // Open Graph HTML so WhatsApp/Facebook/etc. can build a rich preview.
      assets: { notFoundHandling: 'single-page-application', runWorkerFirst: ['/api/*', '/s/*'] },
      workersDev: true,
      previewUrls: false,
      // Query strings can carry links people paste, so they are kept out of logs.
      observability: { enabled: true, redactQueryString: true },
      env: {
        ENVIRONMENT: bindings.text(environment as string),
        // This app's own address, e.g. https://app.example.com. Links back to it are refused.
        PUBLIC_ORIGIN: bindings.text(setting('PUBLIC_ORIGIN')),
        // Cloudflare Access. Until both are set, protected features stay switched off.
        ACCESS_TEAM_DOMAIN: bindings.text(setting('ACCESS_TEAM_DOMAIN')),
        ACCESS_AUD: bindings.text(setting('ACCESS_AUD')),
        ADMIN_EMAILS: bindings.text(setting('ADMIN_EMAILS')),
        // Processing controls
        JOBS_USER_DAILY: bindings.text(setting('JOBS_USER_DAILY', '20')),
        MEDIA_USER_DAILY: bindings.text(setting('MEDIA_USER_DAILY', '200')),
        CONVERT_USER_DAILY: bindings.text(setting('CONVERT_USER_DAILY', '100')),
        MAX_TRANSCRIBE_MB: bindings.text(setting('MAX_TRANSCRIBE_MB', '1024')),
        MAX_CONVERT_MB: bindings.text(setting('MAX_CONVERT_MB', '100')),
        // Shared messages a day, everyone together. Each can hold a 1 MB picture for a day.
        SHARE_SITE_DAILY: bindings.text(setting('SHARE_SITE_DAILY', '2000')),
        CONTAINER_SLOTS: bindings.text(setting('CONTAINER_SLOTS', local ? '1' : '2')),
        CONTAINER_SIZE: bindings.text(setting('CONTAINER_SIZE', 'standard-2')),
        // Local only: a fixture video host for tests.
        EGRESS_FIXTURE_ORIGIN: bindings.text(local ? setting('EGRESS_FIXTURE_ORIGIN') : ''),
        // scripts/deploy.mjs looks the real id up by name and passes it in.
        DB: bindings.d1({ name: name('db'), ...(databaseId ? { id: databaseId } : {}) }),
        FILES: bindings.r2({ name: name('files') }),
        JOBS: bindings.queue<{ jobId: string }>({ name: name('jobs') }),
      },
      triggers: [
        triggers.queue({ name: name('jobs'), maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 10, retryDelay: 15 }),
        triggers.scheduled({ schedule: '*/5 * * * *' }),
      ],
      exports: { MediaContainer: exports.durableObject({ storage: 'sqlite', ...(withContainer ? { container: media } : {}) }) },
    },
    containers: withContainer ? [media] : [],
  };
});
