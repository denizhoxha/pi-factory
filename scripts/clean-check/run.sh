#!/usr/bin/env bash
# The clean check (issue #249): `npm run check` on a fresh clone of the current commit, in a container that is thrown away.
#   scripts/clean-check/run.sh              the tests the commit's change since origin/main reaches
#   scripts/clean-check/run.sh --full       everything
#   scripts/clean-check/run.sh --rebuild    build the image again first; --no-cache empties the download cache first
# Other options go to scripts/check.mjs (--base REF, --serial).
# What is not committed is not checked. The container is new every time; two things are kept between runs so that nothing
# is downloaded twice: the image with the toolchains (pi-factory-check, built on the first run, about 5 minutes) and the
# volume pi-factory-check-cache (npm, pip, Go, Maven, the tools of the bundles).
# Behind a proxy with its own certificate: HTTPS_PROXY as usual, and CA_FILE (or NODE_EXTRA_CA_CERTS) names the certificate.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
image=pi-factory-check; volume=pi-factory-check-cache
ca="${CA_FILE:-${NODE_EXTRA_CA_CERTS:-}}"
args=(); rebuild=0
for a in "$@"; do
  case "$a" in
    --rebuild) rebuild=1 ;;
    --no-cache) docker volume rm -f "$volume" >/dev/null ;;
    *) args+=("$a") ;;
  esac
done

# The image is built again when the Dockerfile or the script inside changed.
want="$(cat "$here/Dockerfile" "$here/inside.sh" | sha256sum | cut -c1-16)"
have="$(docker image inspect "$image" --format '{{ index .Config.Labels "clean-check" }}' 2>/dev/null || true)"
if [ "$rebuild" = 1 ] || [ "$want" != "$have" ]; then
  ctx="$(mktemp -d)"; trap 'rm -rf "$ctx"' EXIT
  cp "$here/Dockerfile" "$here/inside.sh" "$ctx/"; mkdir "$ctx/extra-ca"
  if [ -n "$ca" ]; then cp "$ca" "$ctx/extra-ca/extra.crt"; fi
  echo "Building the image $image (once, and again when scripts/clean-check changes) …"
  docker build -q --network host --label "clean-check=$want" \
    ${HTTPS_PROXY:+--build-arg HTTPS_PROXY="$HTTPS_PROXY" --build-arg https_proxy="$HTTPS_PROXY"} -t "$image" "$ctx" >/dev/null
fi

env=(); mounts=(-v "$repo:/src:ro" -v "$volume:/cache")
for v in HTTPS_PROXY https_proxy HTTP_PROXY http_proxy NO_PROXY no_proxy; do if [ -n "${!v:-}" ]; then env+=(-e "$v=${!v}"); fi; done
if [ -n "$ca" ]; then mounts+=(-v "$ca:/extra-ca.crt:ro"); env+=(-e CA_FILE=/extra-ca.crt); fi
exec docker run --rm --network host "${env[@]}" "${mounts[@]}" "$image" clean-check "$(git -C "$repo" rev-parse HEAD)" "${args[@]}"
