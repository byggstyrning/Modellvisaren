#!/usr/bin/env bash
# check.sh [version]: asks the live site what a browser and the iPhone app will ask, and
# says what is wrong. With a version, also that the site and the server are that one.
set -uo pipefail
base="${MV_BASE:-http://10.10.10.10:8080}"
want="${1:-}"
failed=0
ok() { printf 'ok    %s\n' "$1"; }
bad() { printf 'FAIL  %s\n' "$1"; failed=1; }

for i in $(seq 1 30); do
  curl -fsS -o /dev/null "$base/api/health" && break
  sleep 1
done
health="$(curl -fsS "$base/api/health")" && ok "api/health: $health" || bad "api/health does not answer"
if [ -n "$want" ]; then
  [[ "$health" == *"\"version\":\"$want\""* ]] && ok "the server is $want" || bad "the server is not $want"
fi
site="$(curl -fsS "$base/site.json")" && ok "site.json: $(echo "$site" | tr -d '\n ' )" || bad "site.json does not answer"
version="$(echo "$site" | sed -n 's/.*"version": *"\([^"]*\)".*/\1/p')"
pack="$(echo "$site" | sed -n 's/.*"pack": *"\([^"]*\)".*/\1/p')"
[ -z "$want" ] || [ "$version" = "$want" ] && ok "the site is $version" || bad "the site is $version, not $want"

header() { curl -fsS -o /dev/null -D - "$@" | tr -d '\r' | awk -v IGNORECASE=1 -v n="$H" 'tolower($0) ~ "^"tolower(n)":" { sub(/^[^:]*: */, ""); print }'; }
H=content-type; t="$(header "$base/")"; [ "$t" = "text/html; charset=utf-8" ] && ok "index.html is $t" || bad "index.html is '$t'"
H=cache-control; c="$(header "$base/")"; [ "$c" = "no-cache" ] && ok "index.html is $c" || bad "index.html cache-control '$c'"
H=content-type; t="$(header "$base/a/$version/lib/assets/web-ifc.wasm")"; [ "$t" = "application/wasm" ] && ok "web-ifc.wasm is $t" || bad "web-ifc.wasm is '$t'"
H=content-type; t="$(header "$base/a/$version/lib/assets/fragments-worker.mjs")"; [ "$t" = "text/javascript; charset=utf-8" ] && ok "fragments-worker.mjs is $t" || bad "fragments-worker.mjs is '$t'"
H=cache-control; c="$(header "$base/a/$version/src/main.js")"; [[ "$c" == *immutable* ]] && ok "a version's files: $c" || bad "a version's files: '$c'"
H=content-encoding; e="$(header -H 'Accept-Encoding: br' "$base/a/$version/lib/index.js")"; [ "$e" = "br" ] && ok "the viewer is sent compressed ($e)" || bad "the viewer is not sent compressed"
size="$(curl -fsS -o /dev/null -w '%{size_download}' "$base/$pack")"
[ "$size" -gt 1000000 ] && ok "the pack: $size bytes" || bad "the pack: $size bytes"
code="$(curl -sS -o /dev/null -w '%{http_code}' "$base/app/status")"; [ "$code" = 404 ] && ok "app/ is left to the app ($code)" || bad "app/status answered $code"
code="$(curl -sS -o /dev/null -w '%{http_code}' -H 'Host: evil.example.com' "$base/api/health")"; [ "$code" = 421 ] && ok "another host name is refused ($code)" || bad "another host name got $code"
code="$(curl -sS -o /dev/null -w '%{http_code}' -X DELETE -H 'Origin: https://evil.example.com' "$base/api/models/00000000000000000000000000000000")"; [ "$code" = 403 ] && ok "a write from another site is refused ($code)" || bad "a write from another site got $code"
code="$(curl -sS -o /dev/null -w '%{http_code}' --path-as-is "$base/../server/server.mjs")"; [ "$code" = 404 ] && ok "nothing outside the site ($code)" || bad "outside the site: $code"
exit $failed
