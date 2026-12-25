# MySMSApp

Message ideas to copy and share, video tools and file conversion. React and Vite, with a Node backend
for media work and an optional Cloudflare deployment.

```bash
npm ci
npm run dev
```

The video, transcription and server conversion tools also need the backend: in `backend/`, run
`npm ci`, `npm run setup:model` once, then `npm start`.

To run the whole Cloudflare version on your machine, or to deploy it, follow
[docs/CLOUDFLARE.md](docs/CLOUDFLARE.md).

## Tests

| Command | Covers |
| --- | --- |
| `npm run lint` and `npm run typecheck` | Code style and types |
| `npm run test:worker` | API, sign-in, uploads and jobs |
| `npm run test:backend` | Media and conversion on this machine |
| `npm run test:backend:linux` | The same, inside the production image (needs Docker) |
| `npm run test:e2e` | The app in Chrome, desktop and phone (needs Docker) |

