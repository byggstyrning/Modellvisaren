#!/usr/bin/env bash
# node.sh <folder in the repo> <command...>
#
# Runs the command in the pinned Node image (images.env), with the repository at /repo and
# that folder as the working directory. This machine has node but no npm, and nothing is
# installed on it for the build: every npm and node step of web/ runs through here.
#
# The network is off unless MV_NET says otherwise (npm ci needs it: MV_NET=bridge).
# .git is mounted read-only, so nothing run here can touch the history.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
. "$here/images.env"
dir="$1"
shift
exec docker run --rm --init --network "${MV_NET:-none}" --memory 2g --cpus 3 \
  -v "$repo:/repo" -v "$repo/.git:/repo/.git:ro" -v mv-npm-cache:/root/.npm \
  -w "/repo/$dir" -e MV_VERSION -e MV_COMMIT -e npm_config_update_notifier=false \
  "$NODE_IMAGE" "$@"
