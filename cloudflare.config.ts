import { bindings, defineConfig, defineContainer, exports, triggers } from 'cf/config';
import * as entrypoint from './worker/src/index.ts' with { type: 'cf-worker' };

/**
 * One Worker per environment, each with its own database, bucket, queue and container app.
 *
 *   development npm run dev                 the same database as local, no Docker (scripts/local.mjs)
 *   local       npm run cf:dev              simulated resources, Docker container, mock-friendly
 *   staging     npm run deploy:staging
 *   production  npm run deploy:production
 *
 * Any other mode is refused, so a bare `cf deploy` cannot reach production by accident.
 */
const ENVIRONMENTS = {
  // Simulated databases still need an id for `cf d1 migrations apply --local`; these are made up.
  localdev: { suffix: 'local', environment: 'local', d1: '00000000-0000-4000-8000-000000000001' },
  development: { suffix: 'local', environment: 'local', d1: '00000000-0000-4000-8000-000000000001' }, // npm run dev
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

  // Accounts need a sender address on a domain that Cloudflare Email Service may send from.
  const mailFrom = setting('MAIL_FROM');
  const on = (key: string) => setting(key) === 'on';
  // Secret values are typed in by the owner (docs/CLOUDFLARE.md) and never pass through this file.
  // A feature that is off gets an empty value, so nothing asks for a secret it does not need.
  const secret = (key: string, needed: boolean) => (needed && !local ? bindings.secret() : bindings.text(local ? setting(key) : ''));

  // Sharing files, and the Premium plan sold for it. Only exactly "on" switches it on; on this machine it is. Without
  // the malware scanner, email and somebody to answer reports nothing could be shared safely, so that is refused here.
  const sharing = setting('SECURE_SHARING', local ? 'on' : 'off');
  const scannerSetting = setting('SCANNER') || 'off';
  if (!['on', 'off'].includes(scannerSetting)) throw new Error(`SCANNER must be "on" or "off", not "${scannerSetting}".`);
  const withScanner = scannerSetting === 'on' && !local;
  if (sharing === 'on' && !local) {
    const missing = [!withScanner && 'SCANNER=on', !mailFrom && 'MAIL_FROM', !setting('ADMIN_EMAILS') && 'ADMIN_EMAILS', !setting('SHARE_BACKUP_CONTACT') && 'SHARE_BACKUP_CONTACT'].filter(Boolean);
    if (missing.length) throw new Error(`SECURE_SHARING=on also needs ${missing.join(', ')}. See docs/CLOUDFLARE.md.`);
  }
  // A container of its own, so that a file made to break the scanner is nowhere near the files being converted.
  const scanner = defineContainer({
    name: name('scanner'),
    schedulingPolicy: 'durable-object',
    images: { scanner: { dockerfile: './scanner/Dockerfile' } },
    observability: { logs: { enabled: true } },
  });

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
      // `/d` is the page behind an invitation to shared files: the same app, with stricter headers from the Worker.
      assets: { notFoundHandling: 'single-page-application', runWorkerFirst: ['/api/*', '/s/*', '/d', '/d/*'] },
      workersDev: true,
      previewUrls: false,
      // Query strings can carry links people paste, so they are kept out of logs.
      observability: { enabled: true, redactQueryString: true },
      env: {
        ENVIRONMENT: bindings.text(environment as string),
        // This app's own address, e.g. https://app.example.com. Links back to it are refused.
        PUBLIC_ORIGIN: bindings.text(setting('PUBLIC_ORIGIN')),
        // Accounts. Until MAIL_FROM is set, sign-in and every tool that needs it stay switched off.
        MAIL_FROM: bindings.text(mailFrom),
        AUTH_SECRET: secret('AUTH_SECRET', Boolean(mailFrom)),
        // Email confirmation on sign-up. On unless CONFIRM_EMAIL is exactly "off" (beta runs it off to
        // skip the step). The Worker still confirms any ADMIN_EMAILS address by email, so the owner
        // account cannot be seized by registering its address. Not an admin-panel toggle: it gates access.
        CONFIRM_EMAIL: bindings.text(setting('CONFIRM_EMAIL')),
        ...(mailFrom || local ? { EMAIL: bindings.sendEmail(mailFrom ? { allowedSenderAddresses: [mailFrom] } : {}) } : {}),
        MAIL_SITE_DAILY: bindings.text(setting('MAIL_SITE_DAILY', '1000')),
        // Where people reach support, shown on the About page. Defaults to MAIL_FROM when left unset.
        SUPPORT_EMAIL: bindings.text(setting('SUPPORT_EMAIL')),
        GOOGLE_CLIENT_ID: secret('GOOGLE_CLIENT_ID', on('GOOGLE_SIGN_IN')),
        GOOGLE_CLIENT_SECRET: secret('GOOGLE_CLIENT_SECRET', on('GOOGLE_SIGN_IN')),
        FACEBOOK_CLIENT_ID: secret('FACEBOOK_CLIENT_ID', on('FACEBOOK_SIGN_IN')),
        FACEBOOK_CLIENT_SECRET: secret('FACEBOOK_CLIENT_SECRET', on('FACEBOOK_SIGN_IN')),
        APPLE_CLIENT_ID: secret('APPLE_CLIENT_ID', on('APPLE_SIGN_IN')),
        APPLE_CLIENT_SECRET: secret('APPLE_CLIENT_SECRET', on('APPLE_SIGN_IN')),
        // Adding files from Google Drive needs the Google keys above and Google's Picker API. Dropbox and OneDrive
        // each need an app of their own, made by the owner (docs/CLOUDFLARE.md).
        GOOGLE_PICKER: bindings.text(setting('GOOGLE_PICKER')),
        DROPBOX_KEY: secret('DROPBOX_KEY', on('DROPBOX_FILES')),
        DROPBOX_SECRET: secret('DROPBOX_SECRET', on('DROPBOX_FILES')),
        MICROSOFT_ID: secret('MICROSOFT_ID', on('ONEDRIVE_FILES')),
        MICROSOFT_SECRET: secret('MICROSOFT_SECRET', on('ONEDRIVE_FILES')),
        // Payments. Until this is on, the free try works and the plan cannot be bought.
        STRIPE_SECRET_KEY: secret('STRIPE_SECRET_KEY', on('PAYMENTS')),
        STRIPE_WEBHOOK_SECRET: secret('STRIPE_WEBHOOK_SECRET', on('PAYMENTS')),
        // For Stripe's payment panel in the phone app. This key is meant to be seen by everyone.
        STRIPE_PUBLISHABLE_KEY: bindings.text(setting('STRIPE_PUBLISHABLE_KEY')),
        // Where the phone app may sell plans itself: "ios", "android" or "ios,android". Empty: on the website only.
        APP_PAYMENTS: bindings.text(setting('APP_PAYMENTS')),
        SECURE_SHARING: bindings.text(sharing),
        // The largest file people may share. No more than the scanner was shown to check completely (.github/workflows/ci.yml), and always under ClamAV's own 2 GB.
        SHARE_MAX_FILE_MB: bindings.text(setting('SHARE_MAX_FILE_MB', '1900')),
        SHARE_MAX_TRANSFER_MB: bindings.text(setting('SHARE_MAX_TRANSFER_MB', '20480')),
        // What the check may cost: a sender's month, and everybody's day. When it is used up, new uploads are refused.
        SHARE_MONTH_GB: bindings.text(setting('SHARE_MONTH_GB', '300')),
        SHARE_SITE_DAY_GB: bindings.text(setting('SHARE_SITE_DAY_GB', '500')),
        // Emails for file sharing in a day, apart from the ones people need to sign in.
        SHARE_MAIL_DAILY: bindings.text(setting('SHARE_MAIL_DAILY', '2000')),
        SHARE_STAFF_MAIL_DAILY: bindings.text(setting('SHARE_STAFF_MAIL_DAILY', '100')),
        // Malware signatures older than this stop the check, and with it all new sharing.
        SHARE_STALE_HOURS: bindings.text(setting('SHARE_STALE_HOURS', '72')),
        // A second person who hears about urgent reports, and about ones nobody looked at.
        SHARE_BACKUP_CONTACT: bindings.text(setting('SHARE_BACKUP_CONTACT')),
        SCANNER_SLOTS: bindings.text(setting('SCANNER_SLOTS', '1')),
        SCANNER_SIZE: bindings.text(setting('SCANNER_SIZE', 'standard-2')),
        // Local only: the scanner as a plain process (scanner/README.md). Without it, files on this machine stay unchecked and are not shared.
        LOCAL_SCANNER: bindings.text(local ? setting('LOCAL_SCANNER') : ''),
        LOCAL_SCANNER_TOKEN: bindings.text(local ? setting('LOCAL_SCANNER_TOKEN') : ''),
        ADMIN_EMAILS: bindings.text(setting('ADMIN_EMAILS')),
        // Which sign-in/payment features were enabled at deploy. The admin Secrets panel reads this to
        // warn that a panel-set key is cleared on the next deploy unless its feature is on.
        FEATURES: bindings.text([on('GOOGLE_SIGN_IN') && 'google', on('APPLE_SIGN_IN') && 'apple', on('FACEBOOK_SIGN_IN') && 'facebook', on('PAYMENTS') && 'payments'].filter(Boolean).join(',')),
        // Processing controls
        JOBS_USER_DAILY: bindings.text(setting('JOBS_USER_DAILY', '20')),
        MEDIA_USER_DAILY: bindings.text(setting('MEDIA_USER_DAILY', '200')),
        CONVERT_USER_DAILY: bindings.text(setting('CONVERT_USER_DAILY', '100')),
        // The free try: size of a file, length of a recording, and how many tries the whole site gives away in a day.
        FREE_MAX_MB: bindings.text(setting('FREE_MAX_MB', '25')),
        FREE_MAX_SECONDS: bindings.text(setting('FREE_MAX_SECONDS', '300')),
        FREE_LINKS_DAILY: bindings.text(setting('FREE_LINKS_DAILY', '5')),
        FREE_SITE_DAILY: bindings.text(setting('FREE_SITE_DAILY', '200')),
        MAX_TRANSCRIBE_MB: bindings.text(setting('MAX_TRANSCRIBE_MB', '1024')),
        MAX_CONVERT_MB: bindings.text(setting('MAX_CONVERT_MB', '100')),
        MAX_PLAN_CONVERT_MB: bindings.text(setting('MAX_PLAN_CONVERT_MB', '1024')), // people on Max
        // Shared messages a day, everyone together. Each can hold a 1 MB picture for a day.
        SHARE_SITE_DAILY: bindings.text(setting('SHARE_SITE_DAILY', '2000')),
        // Runtime switches the admin panel can flip (stored in D1, overlaid at runtime). Empty means on.
        SERVICE_CONVERT: bindings.text(setting('SERVICE_CONVERT')),
        SERVICE_VIDEO: bindings.text(setting('SERVICE_VIDEO')),
        SERVICE_MESSAGES: bindings.text(setting('SERVICE_MESSAGES')),
        SERVICE_SHARING: bindings.text(setting('SERVICE_SHARING')),
        MAINTENANCE: bindings.text(setting('MAINTENANCE')),
        // Lets the admin Secrets panel write sign-in and payment keys through the Cloudflare API.
        // The token is a secret the owner sets once; the account id and script name are plain text.
        CF_API_TOKEN: secret('CF_API_TOKEN', on('ADMIN_SECRETS')),
        CF_ACCOUNT_ID: bindings.text(setting('CF_ACCOUNT_ID')),
        CF_SCRIPT_NAME: bindings.text(setting('CF_SCRIPT_NAME', `mysmsapp-${suffix}`)),
        // Local only: a stand-in for the Cloudflare API, used by tests of the secrets client.
        LOCAL_CF: bindings.text(local ? setting('LOCAL_CF') : ''),
        CONTAINER_SLOTS: bindings.text(setting('CONTAINER_SLOTS', local ? '1' : '2')),
        CONTAINER_SIZE: bindings.text(setting('CONTAINER_SIZE', 'standard-2')),
        // Local only: a fixture video host, and pretend mail and payment services, for tests.
        EGRESS_FIXTURE_ORIGIN: bindings.text(local ? setting('EGRESS_FIXTURE_ORIGIN') : ''),
        LOCAL_MAIL: bindings.text(local ? setting('LOCAL_MAIL') : ''),
        LOCAL_MEDIA: bindings.text(local ? setting('LOCAL_MEDIA') : ''),
        LOCAL_MEDIA_TOKEN: bindings.text(local ? setting('LOCAL_MEDIA_TOKEN') : ''),
        LOCAL_PAYMENTS: bindings.text(local ? setting('LOCAL_PAYMENTS') : ''),
        // scripts/deploy.mjs looks the real id up by name and passes it in.
        DB: bindings.d1({ name: name('db'), ...(databaseId ? { id: databaseId } : {}) }),
        FILES: bindings.r2({ name: name('files') }),
        // Shared files: waiting for their check, and checked. Two buckets, so that nothing unchecked can ever be sent out by mistake.
        QUARANTINE: bindings.r2({ name: name('quarantine') }),
        APPROVED: bindings.r2({ name: name('approved') }),
        // The built site itself, so the Worker can add a shared file's preview to the page it sends.
        ASSETS: bindings.assets(),
        JOBS: bindings.queue<{ jobId?: string; task?: string }>({ name: name('jobs') }),
      },
      triggers: [
        triggers.queue({ name: name('jobs'), maxBatchSize: 1, maxBatchTimeout: 0, maxRetries: 10, retryDelay: 15 }),
        triggers.scheduled({ schedule: '*/5 * * * *' }),
      ],
      exports: {
        MediaContainer: exports.durableObject({ storage: 'sqlite', ...(withContainer ? { container: media } : {}) }),
        Scanner: exports.durableObject({ storage: 'sqlite', ...(withScanner ? { container: scanner } : {}) }),
      },
    },
    containers: [...(withContainer ? [media] : []), ...(withScanner ? [scanner] : [])],
  };
});
