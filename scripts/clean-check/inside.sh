#!/usr/bin/env bash
# Runs inside the container of the clean check (scripts/clean-check/run.sh starts it): a fresh clone of the commit, its
# packages, and `npm run check`. /src is the repository (read-only), /cache the volume with what was downloaded before.
set -euo pipefail
commit="$1"; shift
start=$(date +%s)

# A proxy with its own certificate: every tool is told once, here. Java gets it in its trust store, Maven its proxy.
if [ -n "${CA_FILE:-}" ]; then
  export NODE_EXTRA_CA_CERTS="$CA_FILE" SSL_CERT_FILE="$CA_FILE" PIP_CERT="$CA_FILE" REQUESTS_CA_BUNDLE="$CA_FILE" CURL_CA_BUNDLE="$CA_FILE" GIT_SSL_CAINFO="$CA_FILE"
  n=0; awk -v d=/tmp/ca 'BEGIN { system("mkdir -p " d) } /BEGIN CERT/ { n++ } { print > (d "/" n ".pem") }' "$CA_FILE"
  for f in /tmp/ca/*.pem; do n=$((n + 1)); keytool -importcert -noprompt -cacerts -storepass changeit -alias "extra-$n" -file "$f" >/dev/null 2>&1 || true; done
fi
proxy="${HTTPS_PROXY:-${https_proxy:-}}"
if [ -n "$proxy" ]; then
  hostport="${proxy#*://}"; hostport="${hostport%/}"
  export MAVEN_OPTS="${MAVEN_OPTS:-} -Dhttps.proxyHost=${hostport%:*} -Dhttps.proxyPort=${hostport##*:} -Dhttp.proxyHost=${hostport%:*} -Dhttp.proxyPort=${hostport##*:}"
fi

# What was downloaded before stays in the volume: npm's and pip's caches, Go's modules and builds, Maven's repository, and
# the tools of the bundles. bundle-tools installs again only what a bundle's pinned versions changed.
mkdir -p /cache/npm /cache/pip /cache/go/mod /cache/go/build /cache/go/path /cache/m2 /cache/bundle-tools "$HOME"
export npm_config_cache=/cache/npm PIP_CACHE_DIR=/cache/pip GOMODCACHE=/cache/go/mod GOCACHE=/cache/go/build GOPATH=/cache/go/path
rm -rf "$HOME/.m2"; ln -s /cache/m2 "$HOME/.m2"

git config --global --add safe.directory '*'
git clone -q /src /work
cd /work
git fetch -q /src '+refs/remotes/origin/*:refs/remotes/origin/*' 2>/dev/null || true
git checkout -q --detach "$commit"
mkdir -p .cache; ln -s /cache/bundle-tools .cache/bundle-tools
npm ci --ignore-scripts --no-audit --no-fund >/tmp/npm-ci.log 2>&1 || { cat /tmp/npm-ci.log; exit 1; }
echo "Fresh clone of $(git rev-parse --short HEAD) with its packages: $(( $(date +%s) - start )) s"
node scripts/check.mjs "$@"
