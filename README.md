# Stationarry

Message ideas to copy and share, video tools and file conversion. React and Vite, with a Node backend
for media work and an optional Cloudflare deployment.

```bash
npm ci
npm run dev
```

That runs the whole app at `http://localhost:5173`: accounts, storage, plans and the media tools. Payments and
email are stand-ins, so nothing is charged or sent. The media tools need `npm ci` once in `backend/`; Office
files also need LibreOffice, and photo formats ImageMagick. Only the website: `npm run dev:web`.

To run the whole Cloudflare version on your machine, or to deploy it, follow
[docs/CLOUDFLARE.md](docs/CLOUDFLARE.md).

## Pictures, documents and QR codes

Everything done to a file is on the Convert page. `src/workspace/services.ts` lists what each kind of file can become and
`toolActions.tsx` does it. Resize, Crop and Rotate are one editor (`PictureEditor.tsx`, with its rules in `edit.ts`) on top of
`images.ts`. PDF and Word code is in `src/workspace/pdf/`. The QR code maker is at `/qr-code`.
Passport photos (`/passport-photo`, `src/workspace/passport/`) and the document scanner (`/scan`, `src/workspace/scan/`) have
pages of their own; the rules of each country, with their sources, are in `passport/rules.ts`. All of this runs in the browser.
New libraries go in `public/open-source.txt`.

The account page shows what someone did while signed in. `src/workspace/activity.ts` keeps that list in the browser, apart
for each account; it is not sent to the server.

## Tests

| Command | Covers |
| --- | --- |
| `npm run lint` and `npm run typecheck` | Code style and types |
| `npm run test:worker` | API, sign-in, uploads and jobs |
| `npm run test:backend` | Media and conversion on this machine |
| `npm run test:backend:linux` | The same, inside the production image (needs Docker) |
| `npm run test:e2e` | The app in Chrome, desktop and phone (needs Docker) |

