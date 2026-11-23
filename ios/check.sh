#!/usr/bin/env bash
# check.sh [swift test arguments]: builds the app's core and runs its tests on Linux, in the
# pinned Swift image (web/deploy/images.env). The build is kept in ios/.build between runs.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/.." && pwd)"
. "$repo/web/deploy/images.env"
exec docker run --rm --init --network "${MV_NET:-none}" --memory 2500m --cpus 3 \
  -v "$repo/ios:/ios" -w /ios "$SWIFT_IMAGE" \
  bash -c 'swift build --build-tests --quiet && swift test --skip-build "$@"' check "$@"
