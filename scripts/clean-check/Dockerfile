# The image of the clean check (issue #249): the toolchains the tests need, and nothing of the repository.
# Built once by scripts/clean-check/run.sh and reused; a change to this file builds it again.
#   Node and Chromium   the Playwright image (the version the browser bundles pin in bundles/*/bundle.json)
#   Python              for py-service's tools and the Python tests of the test check
#   Go                  go-service's tools are built with it (GOTOOLCHAIN fetches the exact version once, into the cache volume)
#   Java 21 and Maven   java-service
FROM mcr.microsoft.com/playwright:v1.63.0-noble

# Behind a proxy that signs with its own certificate (CA_FILE of run.sh), the build trusts it and apt goes over https.
COPY extra-ca/ /usr/local/share/ca-certificates/extra/
RUN if ls /usr/local/share/ca-certificates/extra/*.crt >/dev/null 2>&1; then \
      update-ca-certificates && rm -f /etc/apt/sources.list.d/nodesource* && \
      sed -i 's|http://|https://|g' /etc/apt/sources.list.d/*.sources; \
    fi
RUN apt-get update && apt-get install -y --no-install-recommends \
      git curl ca-certificates xz-utils python3 python3-venv golang-go openjdk-21-jdk-headless maven \
    && rm -rf /var/lib/apt/lists/*
ENV GOTOOLCHAIN=go1.24.7
COPY inside.sh /usr/local/bin/clean-check
RUN chmod +x /usr/local/bin/clean-check
