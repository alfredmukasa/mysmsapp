# Running Stationarry on Cloudflare

One Worker serves the app and `/api/*`. D1 stores jobs and usage; R2 stores files
privately; a Queue feeds long jobs to a container that runs the existing Node backend.

> **Status (31 December 2026):** production is live at `https://stationarry.com` with email accounts on,
> sending from `hello@mail.stationarry.com`. Accounts work only on that address, not on the `workers.dev` one.
> The media container, Google sign-in and Stripe payments are on. Staging is on its `workers.dev` address, without
> accounts. See [the test evidence](CLOUDFLARE-EVIDENCE.md), written before accounts replaced Cloudflare Access.

## Everyday commands

| What | Command |
| --- | --- |
| **Everything on this machine, no Docker**: accounts, storage, plans and the media tools, with pretend payments and email | `npm run dev` (first time: `npm ci` here and in `backend/`) |
| Only the website | `npm run dev:web` |
| Everything on this machine, simulated (needs Docker) | `npm run cf:dev` |
| Create an account locally | use the sign-up page; the confirmation email is printed in the terminal |
| The whole app with a pretend inbox and payment page | `node e2e/stack.mjs`, inbox at `http://localhost:5189/mail` |
| Real Stripe with test money on this machine | put `STRIPE_SECRET_KEY=sk_test_…` in `.env.stripe.local` (git ignores it), then `npm run dev`. Pay with card 4242 4242 4242 4242, any later date and any code |
| The tests against Stripe's sandbox | put `STRIPE_SECRET_KEY=sk_test_…` in `.env.stripe.local`, then `node --env-file=.env.stripe.local e2e/stack.mjs` |
| Fast tests | `npm run lint`, `npm run typecheck`, `npm run test:worker` |
| Backend tests on this machine / in the real Linux image | `npm run test:backend` / `npm run test:backend:linux` |
| Browser tests (needs Docker and Chrome) | `npm run test:e2e` |
| Container speed, memory and disk | `backend/scripts/measure.sh` |
| Build and validate, no account needed | `npm run deploy:check` |
| Show which resources would be created | `node scripts/deploy.mjs staging --plan` |

## First deployment

1. **Plan.** Containers need the Workers Paid plan. Someone with billing access must turn it on.
   To go live without it, export `MEDIA_CONTAINER=off`: the app, Messages, share links and in-browser
   conversion work on the free plan, and video, transcription and server conversion stay switched off.
   Later, set up sign-in (step 3) and deploy with it `on` **together**.
2. **Address.** Staging can use its `workers.dev` address. For production, add a custom domain to
   the `mysmsapp-production` Worker in the dashboard. Moving live DNS is the cutover step below.
3. **Email.** Accounts need to send confirmation and reset links. In Cloudflare, add a domain to
   *Email Service → Email Sending*, and choose a sender such as `hello@mail.example.com`.
4. **Google and Apple sign-in (optional).** The sign-in pages show *Continue with Google* and
   *Continue with Apple*; until a provider's keys are set, its button asks the person to use email instead.
   - **Google.** In Google Cloud, make an OAuth client of type *Web application* with the redirect
     address `https://<your host>/api/auth/callback/google`.
     For *Save to Google Drive*, use the same client: add a second redirect address,
     `https://<your host>/api/connections/google-drive/callback`, turn on the *Google Drive API*, and add
     the `drive.file` scope to the consent screen. Until the keys are set, *Connect* says it isn’t set up.
   - **Apple — not finished yet.** The *Continue with Apple* button appears, and with keys set the flow
     starts, but Apple's web sign-in returns by a cross-site form POST that the app still refuses, so it
     cannot complete a sign-in until that callback is finished and tested. Google works today; use it until
     then. (When Apple is finished: a *Services ID* with *Sign in with Apple*, return URL
     `https://<your host>/api/auth/callback/apple`; `APPLE_CLIENT_SECRET` is the short-lived JWT Apple
     has you generate, regenerated before it expires.)
   - Facebook works like Google (`/api/auth/callback/facebook`), but Meta must approve the app first; it
     is not shown on the sign-in pages.
5. **Payments (optional).** In Stripe:
   - Use test keys for staging and live keys for production. The Worker refuses each in the other place: with a
     test key on the live site, anybody could get a plan with Stripe's public test card.
   - Add a webhook to `https://<your host>/api/billing/webhook` for `checkout.session.completed`,
     `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`,
     `invoice.paid` and `invoice.payment_failed`. Its signing secret is `STRIPE_WEBHOOK_SECRET`.
   - The app creates the $6 Monthly and $15 Max products and prices by itself, as online software, which is the tax category
     Stripe needs.
   - Sales tax: every purchase on the website uses Stripe's **Managed Payments**. Stripe is the seller ("Sold through Link"),
     adds the tax, pays it to each country and handles disputes, for an extra fee. **Turn it on first** in the live account at
     `https://dashboard.stripe.com/settings/managed-payments`: while it is off Stripe refuses the purchase, so nobody can buy.
     Set a support email in Stripe too: Link sends customer questions there, and may refund if nobody answers within 48 hours.
     Plans bought inside the phone app cannot use it, so no tax is added to those.

   **Settings.** Export these before deploying (none are secret):

   | Variable | Meaning |
   | --- | --- |
   | `PUBLIC_ORIGIN` | `https://your.host`, no trailing slash. The app's own address |
   | `MAIL_FROM` | The sender from step 3. Accounts stay off without it |
   | `GOOGLE_SIGN_IN`, `APPLE_SIGN_IN`, `FACEBOOK_SIGN_IN`, `PAYMENTS` | `on` once their keys are in the secrets file |
   | `STRIPE_PUBLISHABLE_KEY` | Stripe's public key (`pk_live_…`, for staging `pk_test_…`). Only for paying inside the phone app |
   | `GOOGLE_PICKER`, `DROPBOX_FILES`, `ONEDRIVE_FILES` | `on` once people can add files from there, see below |
   | `SECURE_SHARING` | `on` lets Premium members share files with people they invite, and puts that plan on sale. Unset: neither is there. See "Sharing files" below before switching it on |
   | `SCANNER` | `on` publishes the malware scanner, a second container. Sharing cannot be switched on without it |
   | `SHARE_BACKUP_CONTACT` | The email address of a second person who hears about urgent and overdue reports. Needed for sharing. In GitHub it is a secret |
   | `APP_PAYMENTS` | Where the phone app may sell plans itself: `ios`, `android` or `ios,android`. Unset: the app opens the website. Apple and Google limit this for digital plans, so read their payment rules first |
   | `SUPPORT_EMAIL` | The address people write to, shown on the About page. It must be able to receive mail: `MAIL_FROM`, used when this is unset, only sends. Live: `hello@stationarry.com`, forwarded by Cloudflare Email Routing |
   | `ADMIN_EMAILS` | Comma separated. These accounts need no plan and can see container diagnostics |
   | `CONFIRM_EMAIL` | Leave unset (or `on`) to confirm emails. Set to `off` for a beta with no confirm step: sign-up signs people straight in. An `ADMIN_EMAILS` address always confirms by email even when off, so the owner account cannot be seized by registering its address |
   | `MEDIA_CONTAINER` | `on` (default) or `off`, see step 1 |

   **Secret keys.** Put them in `.secrets.staging` or `.secrets.production`, one `NAME=value` per line.
   Git ignores these files. The deploy adds `AUTH_SECRET` itself the first time; keep the file, because a
   new value signs everybody out. Names: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APPLE_CLIENT_ID`,
   `APPLE_CLIENT_SECRET`, `FACEBOOK_CLIENT_ID`, `FACEBOOK_CLIENT_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
   `DROPBOX_KEY`, `DROPBOX_SECRET`, `MICROSOFT_ID`, `MICROSOFT_SECRET`.
   For GitHub Actions, store the whole file as the secret `APP_SECRETS`.

   **Adding files from a cloud drive.** Each stays hidden until its switch is `on`.
   - **Google Drive:** uses the Google sign-in keys. Turn on "Google Drive API" and "Google Picker API" in the same Google
     Cloud project. The address `https://your.host/api/connections/google-drive/callback` must be among the allowed redirects.
   - **Dropbox:** make an app at `https://www.dropbox.com/developers/apps` (scoped access, full Dropbox) with the permissions
     `files.metadata.read` and `files.content.read`, and the redirect `https://your.host/api/from/dropbox/callback`. A new
     app works only for its owner until "Enable additional users" is pressed, and needs Dropbox's review after 50 people.
   - **OneDrive:** register an app in the Microsoft Entra admin center for work and personal accounts, as a Web app with the
     redirect `https://your.host/api/from/onedrive/callback`, the delegated permission `Files.Read`, and a client secret.
     The secret runs out on the date chosen there.

6. **Deploy:** `npm run deploy:staging`. It creates anything missing, prints a database
   restore point, applies migrations, then uploads the Worker, app and container.
7. **Check:** `npm run smoke -- https://<address>`, then
   `E2E_BASE_URL=https://<address> npx playwright test e2e/pages.spec.ts`, then the live checks below.

### Checks only a live environment can answer

- **First:** create an account, confirm it from a real inbox (check the spam folder too), and use the
  free try. Then buy the plan with Stripe's test card, cancel it on Stripe's page, and see both arrive.
- Play, download and transcribe a video you have the rights to. Some sites block data-centre
  addresses, so a link that works at home may not work here.
- Upload a file over 100 MB, refresh halfway, and confirm it resumes.
- Read the Worker and container logs and confirm they hold no links or file names.

## Production

Needs committed work, `PUBLIC_ORIGIN`, and a reason to believe staging is healthy.

```bash
CONFIRM_PRODUCTION=yes npm run deploy:production
```

Until the account has Workers Paid, add `MEDIA_CONTAINER=off` to every deploy, staging included.
Adding the container to the existing Worker later is expected to work but has not been tried: do it
on staging first.

Deploy to the `workers.dev` address first and repeat the checks. Only then point the domain at it.
**Keep the current host running** until the new one has been healthy for a while: moving the domain
back is the quickest rollback.

**From GitHub.** Merging to `main` publishes production by itself once CI passes (`.github/workflows/deploy.yml`).
For staging, or to publish again, use *Actions → Deploy → Run workflow*. It only runs from `main`, and pull
requests never receive secrets. Each environment (*Settings → Environments*, limited to `main`) holds its own:

| Kind | Names |
| --- | --- |
| Secrets | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`; production also `APP_SECRETS` (the whole `.secrets.production` file, unchanged) and `ADMIN_EMAILS` |
| Variables | `MEDIA_CONTAINER`; production also `PUBLIC_ORIGIN` and `MAIL_FROM`. The other settings above go here too |

The repository is public, so its logs are too: keep anything private in a secret. A setting changed in GitHub
takes effect at the next deploy. `npm run deploy` no longer publishes the old GitHub Pages site; that is now
`npm run deploy:github-pages`.

## The old Vercel address

`vercel.json` forwards every page of `mysmsapp.vercel.app` to
`https://stationarry.com`. The redirect is temporary (307), so
browsers do not remember it. To bring the Vercel site back, remove `redirects`.

## Sharing files

Premium members ($25 a month) send files to people they invite by email. Nothing is public, every file is checked for
malware before anybody is invited, and everything ends after 7 days at most. Nobody can switch these rules off: they
are in `worker/src/sharing/`, and the settings below only make them stricter or limit the cost.

**What it needs.** The deploy creates these by itself: two more R2 buckets (`mysmsapp-quarantine-…` for files that wait,
`mysmsapp-approved-…` for checked copies), migration `0009_secure_sharing.sql`, and the container in `scanner/`. None of
the buckets may ever get a public address; the deploy asks Cloudflare and stops when one has. The deploy stops if `SECURE_SHARING=on` is set without `SCANNER=on`,
`MAIL_FROM`, `ADMIN_EMAILS` and `SHARE_BACKUP_CONTACT`.

**Before switching it on for the live site:**

1. Stripe has agreed in writing. Without that, leave `SECURE_SHARING` unset.
2. The *scanner* job in GitHub's checks passed on the commit that is published. It runs the real ClamAV, with the harmless
   EICAR test file, a file of the largest size allowed, and EICAR hidden at the far end of one that large.
3. On staging: one clean file, one EICAR file, one revoked and one deleted transfer, in real mailboxes. Staging is published
   from `main` only, so the change is merged first, which publishes the live site with sharing off. Staging needs the
   variables `SECURE_SHARING=on`, `SCANNER=on`, `MAIL_FROM`, `PUBLIC_ORIGIN` and `PAYMENTS=on`, and the secrets `ADMIN_EMAILS`,
   `SHARE_BACKUP_CONTACT` and `APP_SECRETS` with its own `AUTH_SECRET` and Stripe's **test** keys. Only a test purchase makes a
   Premium member there: *Admin → People* gives the $6 plan.
4. Two people can answer reports: one in `ADMIN_EMAILS`, one as `SHARE_BACKUP_CONTACT`. Protect those mailboxes with a
   second step: whoever reads them can sign in there.
5. Somebody qualified has read the four policies under `/policies/`.
6. `node scripts/old-links.mjs production` shows what is left of the first version. Those links open nothing any more.

Then set the variables `SCANNER=on` and `SECURE_SHARING=on` and the secret `SHARE_BACKUP_CONTACT` in GitHub, and publish.

**Who does what.** *Admin → Reports* lists the cases, the most urgent first. Urgent ones (suspected child exploitation)
email both people at once and should be looked at within an hour, high ones (malware, phishing, privacy) within a day,
copyright within three days and the rest within five. Late ones email both again. A moderator sees facts about a file, never its name or contents, and can
put a transfer on hold, end the hold after a new check, delete it, or suspend the sender. Each step needs a reason and is written down.
Ending a hold, deleting and suspending also need a sign-in of the last 15 minutes and a code from the moderator's own inbox. Putting on hold does not, so it is quick.
Suspected child exploitation: put it on hold, do not open, copy or forward anything, and follow the law of your country
(in the United States, a report to NCMEC's CyberTipline). Decide with a lawyer, before launch, who does this.

**Watching it.** The same page shows whether the scanner answers, its signatures are fresh, and checks, deletions, emails and
Stripe's messages arrive on time. When something turns bad the administrators get one email. No alert ever opens a file.

**Stopping it.** *Admin → Services → Share files* is the emergency stop: nothing new can be sent, invited or opened from
that moment. Deleting and reporting go on. It needs no deploy.

**Rolling back.** Use the emergency stop first. Do not go back to a version from before this one while shared files exist: it
knows nothing about them, so they would only be deleted by the storage rules after 9 days. After restoring the database from a
backup, nothing that was ended comes back: notes under `closed/` in the approved bucket say which transfers are over, and are
checked before anything opens.

## Rolling back

*Commands checked with a dry run only.*

1. Find the last good version:
   `npx cf workers deployments list --worker mysmsapp-production`
2. Send all traffic to it:
   `npx cf workers deployments create --worker mysmsapp-production --strategy percentage --versions '[{"version_id":"<ID>","percentage":100}]'`
3. This changes the Worker and app, **not the container image or the database**. If the container is
   at fault, check out the last good commit and deploy that instead.
4. Database: migrations must only add things, so the previous version keeps working. To undo data
   damage, use the restore point printed by the deploy. It discards everything written since:
   `npx cf d1 time-travel restore <DATABASE_ID> --bookmark <BOOKMARK>`

## What is kept, and for how long

| Data | Kept |
| --- | --- |
| Uploaded files | Deleted after processing; unfinished uploads after 24 hours |
| Transcripts and job records | 24 hours |
| Shared messages and their card images | 24 hours |
| Daily usage counts | 7 days |
| Accounts | Until the person deletes theirs; sign-ups nobody confirmed, 7 days |
| That an email address has used its free try (a hash, not the address) | Kept, so deleting an account does not give a new one |
| Files kept in Cloud storage | 24 hours, 7 days (Monthly) or 30 days (Max, Premium) |
| Shared files | 7 days after the upload at most. Within minutes of their end or of "Delete now", a day after "Stop sharing" |
| Addresses of people who were invited, names of shared files | As long as the files. The name of a file that was refused, 7 days |
| What happened to shared files (no names, no addresses) | 90 days |
| Reports of abuse and what was decided | 365 days after the case was closed |
| That somebody wants no more invitations (a hash) | Kept |
| The key to a connected Dropbox or OneDrive (encrypted) | Until it is disconnected or the account is deleted |
| What was chosen in Google Drive (encrypted key, names) | 1 hour |
| Anything left in the bucket | 3 days, or 32 for uploads (bucket rules set by the deploy script) |

## Limits and cost

Change a limit by exporting the variable before deploying.

| Variable | Default |
| --- | --- |
| `FREE_MAX_MB`, `FREE_MAX_SECONDS` | The free try: 25 MB, 300 seconds |
| `FREE_SITE_DAILY`, `FREE_LINKS_DAILY` | 200 free tries a day in all; 5 link look-ups a day without a plan |
| `MAIL_SITE_DAILY`, `SHARE_SITE_DAILY` | 1000 emails and 2000 shared messages a day in all |
| `SHARE_MAX_FILE_MB`, `SHARE_MAX_TRANSFER_MB` | 1900 and 20480. The first can only be lowered: ClamAV does not check files of 2 GB or more |
| `SHARE_MONTH_GB`, `SHARE_SITE_DAY_GB` | 300 GB a month for each Premium member, 500 GB a day for all of them |
| `SHARE_MAIL_DAILY`, `SHARE_STAFF_MAIL_DAILY` | 2000 and 100 emails a day about shared files, apart from `MAIL_SITE_DAILY` |
| `SHARE_STALE_HOURS` | 72. With older malware signatures nothing is checked or shared |
| `SCANNER_SLOTS`, `SCANNER_SIZE` | 1 file at a time, `standard-2`. More slots check more files at once, and cost more |
| `JOBS_USER_DAILY` | 20 transcriptions per person |
| `MEDIA_USER_DAILY`, `CONVERT_USER_DAILY` | 200 and 100 per person |
| `MAX_TRANSCRIBE_MB`, `MAX_CONVERT_MB` | 1024 and 100 |
| `CONTAINER_SLOTS`, `CONTAINER_SIZE` | 2, `standard-2` (1 vCPU, 6 GiB, 12 GB) |

Containers stop after 5 idle minutes. A job that loses its container is retried, three tries in all.

- **Containers** are the main cost: memory and disk are billed while one is awake, CPU while it works.
  At the listed rates a `standard-2` is roughly $0.06 an hour awake plus $0.07 per hour of full CPU,
  after the plan's included amount. The slot limit caps this.
- **Speech model:** built into the image, so there are no downloads at run time.
- **The malware scanner** sleeps after 10 idle minutes, so waking it for one transfer costs about $0.012. On top of that a
  file costs roughly $0.005 per GB to check and $0.0045 per GB to keep for 7 days (R2 at $0.0185 per GB and month, which
  existing accounts pay from 15 March 2027). Downloads from R2 are free. The time a check takes is an estimate until the
  *scanner* job has measured it.
- **R2 storage** stays small because files are deleted after use.

To stop spending at once, lower
`JOBS_USER_DAILY`, `MEDIA_USER_DAILY` and `CONVERT_USER_DAILY` and deploy.
