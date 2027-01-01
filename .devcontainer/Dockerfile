FROM oven/bun:1.5.0

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential git libarchive-dev nodejs \
    && rm -rf /var/lib/apt/lists/*

USER bun
