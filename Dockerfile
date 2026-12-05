# syntax=docker/dockerfile:1
# Standalone self-hosted image: Node + local SQLite (libSQL). See spec/architecture.md.

# Production dependencies for the target platform. @libsql/client ships prebuilt musl binaries
# (@libsql/linux-x64-musl, @libsql/linux-arm64-musl), so nothing is compiled.
FROM node:24-alpine AS deps
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --prod --frozen-lockfile

# UI and server bundle are platform-independent: build them natively, not under emulation.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build:docker

FROM node:24-alpine
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_PATH=/data/acme-colibri.db \
    STATIC_DIR=/app/web/dist \
    MIGRATIONS_DIR=/app/migrations
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist/server.mjs ./
COPY --from=build /app/web/dist ./web/dist
COPY migrations ./migrations
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
# Probes the listen address (wildcards map to loopback) with node:http, as fetch() refuses Fetch "bad ports" such as 6000.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "const h = process.env.HOST || '127.0.0.1'; const host = h === '0.0.0.0' ? '127.0.0.1' : h === '::' ? '::1' : h; require('node:http').get({ host, port: process.env.PORT || 3000, path: '/health' }, (r) => process.exit(r.statusCode === 200 ? 0 : 1)).on('error', () => process.exit(1))"]
CMD ["node", "server.mjs"]
