# Test evidence

## Live on Cloudflare, 25 December 2026

Staging and production, free plan, `MEDIA_CONTAINER=off`, version `ccc32f6`.

| Check | Staging | Production |
| --- | --- | --- |
| `npm run smoke` | 16 of 16 | 16 of 16 |
| `e2e/pages.spec.ts`, desktop and phone | 18 of 18 | 18 of 18 |
| Messages walkthrough at 375, 768 and 1280: filter, copy, share, personalise, save image, create a link, open it as someone else | Passed | Passed |
| Every page at 375, 768, 1024 and 1280: no sideways scrolling, controls at least 40px up to 1024px | Not run | Passed |

A 990 KB card used up to 7 ms of CPU; the free plan allows 10 ms. Not tested: the container, Cloudflare
Access, and a shared message expiring after a real 24 hours (covered by a Worker test).

## On one Mac, 22 December 2026

Recorded 22 December 2026 on an Apple Silicon Mac (8 GB), from work on top of `6e1a62b`,
after text messaging was removed. **Everything here ran on that machine. Nothing was deployed.** Sign-in was the local stand-in, except for the Access token
checks, which used tokens signed by a test key.

| Suite | Command | Result |
| --- | --- | --- |
| Clean copy: locked installs, lint, types, build | `npm ci`, `lint`, `typecheck`, `build` | Passed (0 errors, 10 older lint warnings) |
| Worker: sign-in, uploads, jobs, logs | `npm run test:worker` | 34 of 34 passed |
| Backend inside the Linux image, built from a clean copy (cached layers) | `npm run test:backend:linux` | 19 of 19 passed |
| Backend on macOS | `npm run test:backend` | 16 passed, 3 skipped (tools only in the image) |
| Browser: desktop, phone, container killed | `npm run test:e2e` | 26 of 26 passed |
| Smoke script against the local stack | `npm run smoke` | 10 passed; sign-in and container checks skipped locally |
| Staging and production builds | `deploy.mjs <env> --check` | Both valid (dry run) |

## Files actually processed

- **120 MB through the whole app:** a valid MP4 (5.6 s of speech plus filler) uploaded in parts,
  interrupted by a refresh, resumed, transcribed, then deleted.
- **121 MB of real video data** (121,197,315 bytes, 60 s, 720p) sent straight to the container.
- **1 GiB is not verified.** At that size only the limit was checked: 1 GiB is accepted for upload
  and one byte more is refused.

## Container measurements

`backend/scripts/measure.sh`, 1 CPU and 3 GB. The image is emulated on this Mac, so real times
should differ.

| Step | Time | Peak memory so far | Temporary disk |
| --- | --- | --- | --- |
| Start to healthy | 1.2 s | 50 MiB idle | |
| Image to PNG | 0.9 s | 70 MiB | 4 MB |
| Office file to PDF, first run | 4.1 s | 280 MiB | 5 MB |
| Transcribe 5.6 s clip, loading the model | 20.3 s | 1,536 MiB | 4 MB |
| Transcribe the 121 MB, 60 s video | 57.1 s | 1,791 MiB | 121 MB |
| Transcribe it while converting two Office files | 79.1 s | 1,919 MiB | 124 MB |

Choices that follow: `standard-2`, because transcription uses a full CPU and `standard-1` has half of
one; one transcription per container; a 90 s start limit. Memory is well inside its 6 GiB, and a 1 GiB
file fits its 12 GB disk. Matching inference threads to the CPU limit cut the short clip from 57 s to 17 s.

## Known issue

The connection from the Worker to the container occasionally dropped under heavy load on this Mac. The cause was not
found. Reads are now retried once, and other requests ask the person to try again. It did not happen in
recent full browser runs. Watch for `container.connection_lost` in the staging logs.

## Not verified

- Anything on Cloudflare: real Access sign-in, D1, R2, Queues, container start time, rollback.
- Video sites such as YouTube, which may block data-centre addresses.
- The GitHub workflows, which have been syntax-checked but never run.
