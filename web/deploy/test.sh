#!/usr/bin/env bash
# test.sh [unit|canary|e2e|all]: the checks of web/ and of the viewer it carries.
#
#   unit    the viewer's unit tests and type check, the server's and the pages' tests
#   canary  the viewer's canary (viewer/test/canary) on Chromium, in the Playwright image
#   e2e     the web version end to end (web/test/e2e), desktop and phone, on Chromium
#   all     the three
#
# Build first (build.sh): canary and e2e run the built viewer and site.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

unit() {
  "$here/node.sh" viewer npm test --silent
  "$here/node.sh" viewer npm run --silent typecheck
  "$here/node.sh" web node --test "test/*.test.mjs"
}
canary() {
  "$here/pw.sh" viewer node --import ../web/test/canary-chromium.mjs test/canary/run.mjs
}
e2e() {
  # The app's core as a plain HTTP host for the app checks: static, so it runs in the Playwright image.
  . "$here/images.env"
  docker run --rm -v "$here/../../ios:/ios" -w /ios "$SWIFT_IMAGE" \
    swift build -c release --static-swift-stdlib --product core-host --quiet
  "$here/pw.sh" web node test/e2e/run.mjs
}

case "${1:-unit}" in
  unit) unit ;;
  canary) canary ;;
  e2e) e2e ;;
  all) unit && canary && e2e ;;
  *) echo "test.sh [unit|canary|e2e|all]" >&2; exit 2 ;;
esac
