# syntax=docker/dockerfile:1
# The malware scanner for shared files: ClamAV and a small server, in a Cloudflare Container of its own.
# The base is the one the backend uses, pinned by its digest. Cloudflare Containers run amd64.
FROM --platform=linux/amd64 node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates tini clamav-daemon clamav-freshclam \
 && rm -rf /var/lib/apt/lists/* /var/lib/clamav/*
# An engine that no longer gets signatures must not be shipped.
RUN clamd --version && clamd --version | grep -Eq 'ClamAV (1\.[4-9]|1\.[1-9][0-9]|[2-9])'
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY *.js policy.json clamd.conf freshclam.conf ./
ENV NODE_ENV=production TZ=UTC HOME=/work TMPDIR=/work/tmp
RUN install -d -o node -g node /work /work/tmp /work/in /work/signatures
USER node
EXPOSE 8080
ENTRYPOINT ["tini", "--"]
CMD ["node", "server.js"]
