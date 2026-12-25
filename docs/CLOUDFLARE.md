# Running MySMSApp on Cloudflare

One Worker serves the app and `/api/*`. D1 stores jobs and usage; R2 stores files
privately; a Queue feeds long jobs to a container that runs the existing Node backend.

> **Status (25 December 2026):** staging and production are live on their `workers.dev` addresses,
> deployed with `MEDIA_CONTAINER=off`. Sign-in and the container are not set up, so video links,
> downloads, transcription and server conversion are switched off. See
> [the test evidence](CLOUDFLARE-EVIDENCE.md).

## Everyday commands

| What | Command |
| --- | --- |
| App only, as before | `npm run dev` (and `npm start` in `backend/` for the tools) |
| Everything on this machine, simulated (needs Docker) | `npm run cf:dev` |
| Sign in locally | open `/api/auth/login?user=you@example.test` |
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
3. **Sign-in (Cloudflare Access).** In Zero Trust, add a self-hosted application:
   - Destination: your hostname with the path `/api/auth/login`. **Only that path**: the pages stay
     public, so anyone can copy and share messages without signing in.
   - Leave the *Cookie Path* setting **off** (the default). With it on, the sign-in cookie would only
     reach the login page and every tool would keep asking people to sign in.
   - Policy: allow the people who may use the paid tools. Do not allow everyone.
   - Copy the application's AUD tag and your team domain (`<team>.cloudflareaccess.com`).

   The Worker checks the signed token on every protected request. Until both values are set,
   video and server conversion answer `503` instead of running unprotected.
4. **Settings.** Export these before deploying (none are secret):

   | Variable | Meaning |
   | --- | --- |
   | `PUBLIC_ORIGIN` | `https://your.host`, no trailing slash. The app's own address |
   | `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` | From step 3 |
   | `ADMIN_EMAILS` | Comma separated. Admins can see container diagnostics |
   | `MEDIA_CONTAINER` | `on` (default) or `off`, see step 1 |

5. **Secrets.** The app needs none.
6. **Deploy:** `npm run deploy:staging`. It creates anything missing, prints a database
   restore point, applies migrations, then uploads the Worker, app and container.
7. **Check:** `npm run smoke -- https://<address>`, then
   `E2E_BASE_URL=https://<address> npx playwright test e2e/pages.spec.ts`, then the live checks below.

### Checks only a live environment can answer

- **First:** sign in through Access as an allowed person and open a protected tool, which proves the
  cookie reaches `/api/*`. Then confirm someone not allowed is refused.
- Play, download and transcribe a video you have the rights to. Some sites block data-centre
  addresses, so a link that works at home may not work here.
- Upload a file over 100 MB, refresh halfway, and confirm it resumes.
- Read the Worker and container logs and confirm they hold no links or file names.

## Production

Needs committed work, `PUBLIC_ORIGIN`, and a reason to believe staging is healthy.

```bash
CONFIRM_PRODUCTION=yes npm run deploy:production
```

Until the account has the paid plan, add `MEDIA_CONTAINER=off` to every deploy, staging included.
Adding the container to the existing Worker later is expected to work but has not been tried: do it
on staging first.

Deploy to the `workers.dev` address first and repeat the checks. Only then point the domain at it.
**Keep the current host running** until the new one has been healthy for a while: moving the domain
back is the quickest rollback.

From GitHub, use *Actions → Deploy → Run workflow*. It only runs from `main`. Before first use,
create the `staging` and `production` environments, add required reviewers, limit them to `main`, and
store the secrets there. Pull requests never receive secrets. `npm run deploy` no longer publishes
the old GitHub Pages site; that is now `npm run deploy:github-pages`.

## The old Vercel address

`vercel.json` forwards every page of `mysmsapp.vercel.app` to the production Worker's
`workers.dev` address. Change it there when production gets its own domain. The redirect is temporary (307), so
browsers do not remember it. To bring the Vercel site back, remove `redirects`.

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
| Anything left in the bucket | 3 days (bucket rule set by the deploy script) |

## Limits and cost

Change a limit by exporting the variable before deploying.

| Variable | Default |
| --- | --- |
| `JOBS_USER_DAILY` | 20 transcriptions per person |
| `MEDIA_USER_DAILY`, `CONVERT_USER_DAILY` | 200 and 100 per person |
| `MAX_TRANSCRIBE_MB`, `MAX_CONVERT_MB` | 1024 and 100 |
| `CONTAINER_SLOTS`, `CONTAINER_SIZE` | 2, `standard-2` (1 vCPU, 6 GiB, 12 GB) |

Containers stop after 5 idle minutes. A job that loses its container is retried, three tries in all.

- **Containers** are the main cost: memory and disk are billed while one is awake, CPU while it works.
  At the listed rates a `standard-2` is roughly $0.06 an hour awake plus $0.07 per hour of full CPU,
  after the plan's included amount. The slot limit caps this.
- **Speech model:** built into the image, so there are no downloads at run time.
- **R2 storage** stays small because files are deleted after use.

To stop spending at once, lower
`JOBS_USER_DAILY`, `MEDIA_USER_DAILY` and `CONVERT_USER_DAILY` and deploy.
