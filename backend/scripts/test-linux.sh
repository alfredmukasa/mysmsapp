#!/usr/bin/env bash
# Runs the backend suite inside the real Linux image, with every tool required.
# Three independent parts run side by side in separate containers.
#   SKIP_BUILD=1  reuse the existing image     SRC=1  test the working copy of the app source
set -euo pipefail
cd "$(dirname "$0")/.."
IMAGE="${IMAGE:-mysms-backend:cf}"
[ "${SKIP_BUILD:-}" = 1 ] || docker build --platform linux/amd64 -t "$IMAGE" .
run=(docker run --rm --platform linux/amd64 --cpus 2.5 -e NODE_ENV=test -e REQUIRE_ALL_TOOLS=1 -v "$PWD/test:/app/test:ro")
if [ "${SRC:-}" = 1 ]; then for f in *.js lib; do run+=(-v "$PWD/$f:/app/$f:ro"); done; fi
logs="$(mktemp -d)"
part() { "${run[@]}" -m "$1" "$IMAGE" node --test --test-reporter=spec "${@:3}" >"$logs/$2" 2>&1; }
part 1800m transcribe test/transcribe.test.js & a=$!
part 700m media test/media.test.js & b=$!
part 1000m convert test/convert.test.js test/egress.test.js test/archive.test.js test/kind.test.js test/proc.test.js & c=$!
status=0
for pid in "$a" "$b" "$c"; do wait "$pid" || status=1; done
cat "$logs"/*
rm -rf "$logs"
exit "$status"
