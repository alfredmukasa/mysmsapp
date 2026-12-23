#!/usr/bin/env bash
# Start-up time, peak memory, temporary disk, CPU and processing time in the real image,
# under the limits of a Cloudflare instance size. On Apple Silicon the image is emulated,
# so treat its times as an upper bound; memory and disk are representative.
#   IMAGE=mysms-backend:cf CPUS=1 MEMORY=3g ./scripts/measure.sh
set -euo pipefail
cd "$(dirname "$0")/.."
IMAGE="${IMAGE:-mysms-backend:cf}"; CPUS="${CPUS:-1}"; MEMORY="${MEMORY:-3g}"; SECONDS_OF_VIDEO="${SECONDS_OF_VIDEO:-60}"
work="$(mktemp -d)"; name="mysms-measure-$$"; token="measure-token-0123456789"
trap 'docker rm -f "$name" >/dev/null 2>&1; rm -rf "$work"' EXIT
now() { node -p 'Date.now()'; }
ffmpeg="$(node -p 'require("ffmpeg-static")')"
"$ffmpeg" -v error -stream_loop -1 -i test/fixtures/speech.mp4 -t "$SECONDS_OF_VIDEO" -vf "scale=1280:720,noise=alls=60:allf=t" -c:v mpeg4 -b:v 16M -minrate 16M -maxrate 16M -bufsize 8M -c:a aac "$work/real.mp4"
bytes() { wc -c <"$1" | tr -d ' '; }

t=$(now)
docker run -d --platform linux/amd64 --name "$name" --cpus "$CPUS" -m "$MEMORY" --memory-swap "$MEMORY" -e INTERNAL_TOKEN="$token" -p 127.0.0.1::8080 "$IMAGE" >/dev/null
base="http://$(docker port "$name" 8080 | head -1)"
until curl -sf -o /dev/null "$base/healthz"; do sleep 0.1; done
echo "limits: $CPUS cpu, $MEMORY"; echo "start to healthy: $(( $(now) - t )) ms"
stat() { docker exec "$name" sh -c 'echo "$(cat /sys/fs/cgroup/memory.current) $(cat /sys/fs/cgroup/memory.peak) $(awk "/usage_usec/{print \$2}" /sys/fs/cgroup/cpu.stat)"'; }
read -r cur _ cpu0 <<<"$(stat)"; echo "idle memory: $((cur / 1048576)) MiB"
step() { # label, command...
  local label="$1"; shift; local s; s=$(now); local disk=0 d
  "$@" & local pid=$!
  while kill -0 $pid 2>/dev/null; do d=$(docker exec "$name" sh -c 'du -sm /work /tmp 2>/dev/null | awk "{n+=\$1}END{print n}"'); [ "${d:-0}" -gt "$disk" ] && disk=$d; sleep 0.5; done
  wait $pid
  read -r cur peak cpu <<<"$(stat)"
  echo "$label: $(( $(now) - s )) ms, cpu $(( (cpu - cpu0) / 1000 )) ms, peak memory so far $((peak / 1048576)) MiB, temporary disk ${disk} MB"; cpu0=$cpu
}
conv() { curl -sf -F "file=@$1" -F "format=$2" -o "$work/out" "$base/api/convert-to-image"; }
trans() { curl -sfN -F "file=@$1" "$base/api/media/transcribe" | grep -q 'event: done'; }
two() { conv test/fixtures/office.docx pdf & conv test/fixtures/office.docx pdf; wait; }
step "image tiff to png" conv test/fixtures/red.tiff png
step "office to pdf (cold)" conv test/fixtures/office.docx pdf
step "transcribe 5.6 s clip, $(bytes test/fixtures/speech.mp4) bytes (loads model)" trans test/fixtures/speech.mp4
step "transcribe ${SECONDS_OF_VIDEO} s video, $(bytes "$work/real.mp4") bytes" trans "$work/real.mp4"
both() { trans "$work/real.mp4" & two; wait; }
step "transcribe + two office files at once" both
docker inspect -f 'out of memory: {{.State.OOMKilled}}' "$name"
