# syntax=docker/dockerfile:1
# Backend image for Cloudflare Containers.
# Cloudflare Containers run amd64, so pin the platform: yt-dlp_linux (x86_64),
# ffmpeg-static (linux-x64) and onnxruntime-node (linux-x64) all match it. On Apple
# Silicon, Docker Desktop builds and runs it through emulation.
FROM --platform=linux/amd64 node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e

# glibc base (bookworm) so the standalone yt-dlp_linux runs.
#   LibreOffice (no GUI) + fonts ... Office → PDF
#   poppler-utils, ghostscript ..... PDF/AI and EPS pages → image
#   ImageMagick v6 (`convert`) ..... HEIC/PSD/TIFF/... ; libraw-bin → camera RAW
#   tini ........................... reaps subprocesses and forwards signals
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates tini \
      imagemagick libmagickcore-6.q16-6-extra libheif1 libraw-bin \
      libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui libreoffice-draw-nogui \
      poppler-utils ghostscript \
      fonts-dejavu-core fonts-liberation2 fonts-crosextra-carlito fonts-crosextra-caladea fonts-noto-core \
 && rm -rf /var/lib/apt/lists/*
COPY imagemagick-policy.xml /etc/ImageMagick-6/policy.xml

WORKDIR /app

# The pinned Whisper model, checksum-verified, in its own layer so app changes do not
# download it again.
COPY model.json ./
COPY scripts ./scripts
RUN node scripts/warm-model.mjs

# postinstall runs scripts/setup-media.mjs, which fetches the pinned Linux yt-dlp and
# verifies both it and ffmpeg. The GPU build of onnxruntime is not needed here.
COPY package.json package-lock.json ./
RUN ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci --omit=dev --no-audit --no-fund \
 && npm cache clean --force

# App source. node_modules, bin, tmp, .env and caches are excluded via .dockerignore.
COPY *.js ./
COPY lib ./lib

# Fail the build if anything the app calls by name is missing.
RUN for bin in soffice convert pdftoppm gs dcraw_emu; do command -v "$bin" >/dev/null || { echo "missing $bin"; exit 1; }; done \
 && ./bin/yt-dlp --version

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    HOME=/work \
    TMPDIR=/work \
    MEDIA_TMP_DIR=/work/media
RUN install -d -o node -g node /work /work/media
USER node
EXPOSE 8080
ENTRYPOINT ["tini", "--"]
CMD ["node", "server.js"]
