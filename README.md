# My SMS App

A React/Vite utility site for file conversion and personal message cards.

## Run or deploy

Use Node.js 22 or newer.

```sh
npm ci
npm run build
npm run lint
node --test scripts/cards.test.mjs
npm run preview
```

On Vercel, use the included configuration and a **preview branch** before production. Confirm the build is accessible to link crawlers: a preview behind Vercel authentication cannot generate third-party link previews. Open a public HTTPS message link in a private browser and check the HTML response and PNG response before sending it to a small test group. Then try pasting a fresh link into WhatsApp, Messenger, Telegram, and SMS. Their preview policies and caches vary; some apps truncate or disable previews. There is no app-side way to force them. The opened card page contains the full message.

## Message links

The link includes the sender name, message, and card theme. These public links are encoded, not encrypted, and cannot be edited or individually revoked after they are copied. Do not include private information. The recipient can start their own editable version with a blank sender field. The site does not send SMS itself. Links do not rely on MongoDB or a shortener.

## File tools

All current tools live at `/tools`; old tool routes redirect there. The input selection controls which actions are enabled. Supported actions include Markdown to PDF/HTML/TXT; PDF merge, split, text extraction and page image export; image to PNG/JPG/WebP/PDF and English OCR; and TXT or DOCX text to PDF. Text-to-PDF does not preserve document layout; PDF page-image export is not individual embedded-image extraction. Scan-only PDFs can be rendered to images first. OCR loads the English language model from this site and processes the image in the browser. Do not advertise conversion to Office, audio or video formats: those conversions are not implemented.

## Interaction and video testing

The app has phone, tablet, and desktop layouts and respects reduced-motion preferences. Interface sounds are optional and off by default. File actions report stages or page/file counts; video transfer percentages are only shown when the server provides the content length. Unknown totals show bytes received and an activity bar.

The video UI uses the existing Express service, with `http://localhost:5000` as a development-only default. Configure `VITE_VIDEO_API_URL` on an HTTPS Vercel deployment and set the frontend origin in the service’s comma-separated `VIDEO_CORS_ORIGINS` allowlist. The app reports the service as disconnected if the API URL is not configured. A valid live integration depends on the existing video service and upstream availability.
