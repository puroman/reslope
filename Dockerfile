# Build with --target api or --target web.
# BUN_IMAGE and NPM_REGISTRY can point at build mirrors for self-hosted installs.
ARG BUN_IMAGE=oven/bun:1.5.0-slim

FROM ${BUN_IMAGE} AS archive-reader
WORKDIR /build
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev libarchive-dev && rm -rf /var/lib/apt/lists/*
COPY scripts/archive/ ./scripts/archive/
RUN sh scripts/archive/build.sh

FROM ${BUN_IMAGE} AS deps
ARG NPM_REGISTRY=
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY patches/ ./patches/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY packages/artifact-host/package.json ./packages/artifact-host/
COPY packages/client/package.json ./packages/client/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/core/package.json ./packages/core/
COPY packages/sites/package.json ./packages/sites/
COPY packages/ui/package.json ./packages/ui/
RUN if [ -n "$NPM_REGISTRY" ]; then export NPM_CONFIG_REGISTRY="$NPM_REGISTRY"; fi \
    && bun install --frozen-lockfile

# Install the selected runtime's dependency closure from the canonical lockfile.
FROM deps AS standalone-source
COPY . .

FROM standalone-source AS api-build
# The entry for local mode has no use in a hosted image.
RUN bun run --cwd apps/api build && rm apps/api/dist/local.*

FROM standalone-source AS web-build
RUN bun run --cwd apps/web build

FROM ${BUN_IMAGE} AS standalone-deps
ARG NPM_REGISTRY=
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY patches/ ./patches/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
COPY packages/artifact-host/package.json ./packages/artifact-host/
COPY packages/client/package.json ./packages/client/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/core/package.json ./packages/core/
COPY packages/sites/package.json ./packages/sites/
COPY packages/ui/package.json ./packages/ui/

COPY scripts/runtime-notices.mjs /tmp/

FROM standalone-deps AS api-deps
RUN if [ -n "$NPM_REGISTRY" ]; then export NPM_CONFIG_REGISTRY="$NPM_REGISTRY"; fi \
    && bun install --frozen-lockfile --production --filter @reslope/api

RUN bun /tmp/runtime-notices.mjs api

FROM standalone-deps AS web-deps
RUN if [ -n "$NPM_REGISTRY" ]; then export NPM_CONFIG_REGISTRY="$NPM_REGISTRY"; fi \
    && bun install --frozen-lockfile --production --filter @reslope/web

RUN bun /tmp/runtime-notices.mjs web

FROM ${BUN_IMAGE} AS api
RUN apt-get update && apt-get install -y --no-install-recommends libarchive13t64 git \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1001 reslope \
    && useradd --system --uid 1001 --gid reslope reslope \
    && install -d -o 1001 -g 1001 /data
WORKDIR /app
ENV NODE_ENV=production RESLOPE_API_HOST=0.0.0.0 RESLOPE_API_PORT=4301 RESLOPE_DATA_DIR=/data
COPY --from=api-deps /app/ ./
COPY --from=api-build /app/apps/api/dist ./apps/api/dist
COPY public/brand/og-badge.png ./public/brand/og-badge.png
COPY public/icon.png ./public/icon.png
COPY src/content/ ./src/content/
COPY skills/reslope/SKILL.md ./skills/reslope/SKILL.md
COPY --from=archive-reader /build/dist-archive ./dist-archive
COPY LICENSE NOTICE ./
COPY licenses/ ./licenses/
# Some PaaS builders (DigitalOcean App Platform) ignore COPY --chmod, so set the bit explicitly.
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN printf '#!/bin/sh\nexec bun /app/apps/api/dist/reslope-server.mjs "$@"\n' > /usr/local/bin/reslope-server
# A checkout made with umask 077 must still work for the non-root runtime.
RUN chmod 755 /usr/local/bin/docker-entrypoint.sh /usr/local/bin/reslope-server \
    && chmod a+r public/brand/og-badge.png public/icon.png skills/reslope/SKILL.md LICENSE NOTICE \
    && chmod -R a+rX src/content licenses
EXPOSE 4301
VOLUME ["/data"]
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + process.env.RESLOPE_API_PORT + '/readyz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["bun", "apps/api/dist/server.mjs"]

FROM ${BUN_IMAGE} AS web
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4300
COPY --from=web-deps /app/ ./
COPY --from=web-build /app/apps/web/dist ./apps/web/dist
COPY apps/web/server.mjs ./apps/web/server.mjs
COPY LICENSE NOTICE ./
COPY licenses/ ./licenses/
RUN chmod a+r apps/web/server.mjs LICENSE NOTICE && chmod -R a+rX licenses
USER bun
EXPOSE 4300
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bun", "apps/web/server.mjs"]
