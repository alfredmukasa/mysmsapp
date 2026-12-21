# Backend image for Cloudflare Containers.
# Cloudflare Containers run amd64, so pin the platform: yt-dlp_linux (x86_64),
# ffmpeg-static (linux-x64) and onnxruntime-node (linux-x64) all match it.
FROM --platform=linux/amd64 node:20-bookworm-slim

# glibc base (bookworm) so the standalone yt-dlp_linux runs; ImageMagick (v6 ->
# `convert`) for RAW/PSD/HEIC/TIFF image conversion; ca-certificates for fetches.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates imagemagick \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install deps first for better layer caching. postinstall (setup-media.mjs)
# downloads the Linux yt-dlp binary into bin/; ffmpeg comes from ffmpeg-static.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# App source (node_modules, bin, tmp, .cache are excluded via .dockerignore).
COPY . .

# Bake the Whisper model into the image so cold starts don't re-download ~150 MB.
RUN node scripts/warm-model.mjs

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.js"]
