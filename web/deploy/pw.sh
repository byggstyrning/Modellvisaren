#!/usr/bin/env bash
# pw.sh <folder in the repo> <command...>
#
# Runs the command in the pinned Playwright image (images.env): its browsers match the
# playwright-core the viewer pins. The repository is at /repo, .git read-only, no network
# beyond the container's own loopback, and a memory cap so a runaway browser is stopped
# before it takes this machine's 4 GB from n8n.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
. "$here/images.env"
dir="$1"
shift
exec docker run --rm --init --ipc=host --network "${MV_NET:-none}" --memory 2200m --cpus 3 \
  -v "$repo:/repo" -v "$repo/.git:/repo/.git:ro" -w "/repo/$dir" \
  -e MV_BROWSER -e MV_HEADED \
  "$PLAYWRIGHT_IMAGE" "$@"
