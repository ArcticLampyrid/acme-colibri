# Architecture

[Index](README.md) · Related: [configuration](configuration.md), [data-model](data-model.md), [acmeproxy-protocol](acmeproxy-protocol.md), [admin-api](admin-api.md), [admin-ui](admin-ui.md), [dns-providers](dns-providers.md)

One Hono (TypeScript) application plus a static Svelte admin UI, deployable two ways:

| Deployment | Entrypoint | Database | Static UI | Configuration |
| --- | --- | --- | --- | --- |
| Cloudflare Worker (production) | `src/entries/worker.ts` | D1 (`drizzle-orm/d1`) | Workers Static Assets | bindings, parsed per request |
| Docker (self-hosted) | `src/entries/docker.ts` | local SQLite file (`drizzle-orm/libsql`; `PRAGMA journal_mode = WAL`, `synchronous = NORMAL`, `busy_timeout = 5000`, `foreign_keys = ON`, see [data-model](data-model.md#storage-and-migrations)) | Node server | `process.env`, parsed once at startup |

The layout is ports and adapters: the core (`src/app.ts` and everything it imports) uses only Web-standard APIs and depends on the `Database` type (`src/db/database.ts`, the async Drizzle SQLite database with an atomic `batch`) and `AppConfig`. `createApp(resolve)` takes a function from the runtime's per-request environment to these dependencies (`AppDeps`), which routes read as `c.var.db` and `c.var.config`. Each entrypoint adds its adapters (`src/adapters/`). Bundlers start from an entrypoint, so the Worker bundle never contains libSQL, `@hono/node-server` or `node:*` modules.

## Request routing

`wrangler.toml` `assets.run_worker_first` sends only these paths to the application; everything else is a static asset (SPA fallback to `index.html`). The Docker server reproduces this: the same paths go to the core app, other `GET`/`HEAD` requests serve `STATIC_DIR` with fallback to its `index.html`, and other methods get the core `404`.

| Path | Handler |
| --- | --- |
| `GET /health` | liveness, no configuration needed |
| `POST /present`, `POST /cleanup` | [ACME proxy](acmeproxy-protocol.md) |
| `/api/auth/*` | [admin authentication](admin-auth.md) |
| `/api/admin/*` | [admin API](admin-api.md) (requires session) |

Every other route inside the application returns `404 {"error":"not found"}`.

Docker static responses carry `Cache-Control: public, max-age=31536000, immutable` for existing fingerprinted `/assets/*` files and `no-cache` for everything else. The SPA fallback (`index.html`) is always `no-cache`, also for a missing `/assets/*` path, so a new UI build is picked up on the next load.

## Cross-cutting behavior

- Configuration is parsed and validated by `parseConfig` ([configuration](configuration.md)), which throws `ConfigError` naming the invalid fields (never their values). The Worker parses its bindings per request; an error gives `500 server misconfigured: …`. `/health` skips this. Docker parses once at startup and exits on error (fail-fast).
- All responses (except static assets and `/health`) carry `Cache-Control: no-store`.
- Errors are JSON `{"error": "<message>"}`. `HttpError` messages are client-safe; any other exception is logged with `console.error` and returned as `500 internal server error`.
- Docker HTTP boundary (`createDockerApp`), in front of the core:
  - The request URL always takes its scheme and host from the first comma-separated `X-Forwarded-Proto` / `X-Forwarded-Host` value when present (assigned with the URL setters, so path and query stay unchanged; a forwarded host without a port drops the listener's port). `Secure` cookies, the CSRF origin check and the default OIDC redirect URI thus see the URL of the reverse proxy in front. Without these headers the listener's own URL applies.
  - Request bodies are limited to 50 MiB. A declared `Content-Length` over the limit gets `413 {"error":"request body too large"}` (`Cache-Control: no-store`) at once, with or without a body. Otherwise the body is streamed to the core through a byte-counting `TransformStream` without buffering; past the limit the stream errors with `HttpError(413)`, which the body readers (`readJson`, `readRequestBody`) pass on and the core renders as the same JSON `413`. A route that answers before reading the body (e.g. `401` on `/present`) never consumes it.
  - `TRACE`, which the Fetch `Request` cannot represent, gets `405 {"error":"method not allowed"}` (`Cache-Control: no-store`). The other Fetch-forbidden methods never reach the handler: Node's HTTP parser answers `TRACK` with a plain `400`, and `CONNECT` goes to the server's `connect` event, which has no listener, so the connection is closed.
- Docker startup validates the Docker and application variables, checks that `STATIC_DIR/index.html` is a readable file, creates the `DB_PATH` directory and applies migrations; any failure exits the process. On `SIGINT` / `SIGTERM` it stops accepting connections, lets in-flight requests finish for up to 5 s, then closes the remaining connections and the database.
- The application writes no audit or request logs, only failure diagnostics; on the Worker, Cloudflare's invocation logs are separate (see [security](security.md#no-audit-logging)).

## Code layout

```
src/app.ts            createApp: route composition, dependency middleware, error handling
src/config.ts         AppEnvVars -> typed AppConfig (zod), ConfigError
src/env.ts            AppEnvVars: runtime-agnostic variables / secrets
src/entries/          worker.ts (Worker Bindings, D1), docker.ts (Node HTTP boundary, static UI, startup, shutdown)
src/adapters/         db-d1.ts (Drizzle over D1), db-sqlite.ts (Drizzle over libSQL, PRAGMAs, migrator)
src/acmeproxy/        auth (Basic), protocol (body parsing), authorize (suffix -> zone), routes
src/auth/             jwt, session cookies, oidc flow, middleware, routes
src/admin/            zone provider + access point CRUD
src/db/               Drizzle schema, Database type, queries (row <-> typed objects)
src/providers/        registry (index.ts), types, defineProvider (define.ts), one file per provider
src/providers/shared/ cross-provider primitives only: HTTP client, TXT/zone records, pagination, RRset
                      transitions, signing primitives + SigV4, OAuth token cache + client_credentials
src/lib/              crypto, fqdn, http helpers, errors
web/                  Svelte UI (built to web/dist)
migrations/           SQL migrations shared by D1 and Docker (see data-model)
```

## Build and packaging

- Worker: `wrangler deploy` bundles `src/entries/worker.ts`.
- Docker: `pnpm build:docker` builds the UI and bundles `src/entries/docker.ts` with esbuild to `dist/server.mjs`; npm packages stay external, because libSQL loads a prebuilt native binary per platform. `Dockerfile` (base `node:24-alpine`, musl) installs production dependencies on the target platform (amd64 or arm64; libSQL's prebuilt `linux-*-musl` binaries, no compilation), builds the bundle on the build platform, and runs `node server.mjs` as the non-root `node` user with `VOLUME /data` and a `HEALTHCHECK` that requests `/health` at `HOST`:`PORT` with `node:http` (`0.0.0.0` → `127.0.0.1`, `::` → `::1`; `fetch()` would refuse Fetch "bad ports" such as `6000`). `compose.yaml` is a self-hosting example.

## Development and testing

- `pnpm test` runs Vitest inside the Workers runtime (`@cloudflare/vitest-plugin`, entry `src/entries/worker.ts`) against an in-memory D1 database initialized from `migrations/`. Outbound `fetch` is stubbed with `vi.spyOn(globalThis, "fetch")` (`stubFetch` in `test/helpers.ts` records method, URL, headers, raw body and parsed JSON; `routes` dispatches on `"METHOD origin/path"`); tests never touch the network. Provider tests live in `test/providers/` (one file per provider plus shared helpers and the registry) and call provider definitions directly; the full `/present` → upstream path is covered once with Cloudflare in `test/acmeproxy.test.ts`.
- `pnpm test:docker` runs `test/docker/` in plain Node (`vitest.docker.config.ts`):
  - `sqlite.test.ts`: the libSQL adapter on temporary files (migrations applied once, PRAGMAs, foreign keys, batch rollback).
  - `app.test.ts`: CRUD and the ACME proxy in-process through `createDockerApp().fetch` (so the upstream DNS API double does not intercept the client), incl. a `413` while `/present` reads an oversized body. Everything else through a real `node:http` listener (`getRequestListener`, as in production): static UI, SPA fallback and cache headers, `HEAD`, reserved core paths, forwarded headers incl. a streamed proxied `POST` and `//` paths, the 50 MiB limit with a streamed 51 MiB body (one reused 1 MiB chunk), the unread body of a `401`, and `TRACE` → `405`. A declared over-limit `Content-Length` is tested in-process, because a real client cannot declare a length it does not send.
  - `server.test.ts`: the server bundled like `build:docker`, run as a child process: an invalid `STATIC_DIR` exits non-zero; a valid start answers `/health` and exits with code 0 on `SIGTERM`.
- `pnpm test:web` runs the frontend test suite in Vitest (`web/vitest.config.ts`) with `jsdom` and `@testing-library/svelte`, including `@ui-sdk/core` agent-readiness tests against an in-memory backend stub (`web/src/__tests__/backend.ts`).
- `pnpm typecheck` runs, in order:
  - `tsc -p tsconfig.worker.json`: the Worker production code (`src/` without the Docker entrypoint and libSQL adapter), with only the Workers types. `@types/node` is not in this program, so `node:*` imports fail. The Workers types themselves declare a few Node-compatible globals (such as `process` and `Buffer`), which are not caught.
  - `tsc -p tsconfig.json`: the same code plus the Worker tests. Vitest's types load `@types/node` here, so this pass does not isolate Node.
  - `tsc -p tsconfig.node.json`: Node types; Docker entrypoint, libSQL adapter, Docker tests, Vitest / Drizzle configs.
  - `svelte-check` for the UI.

  The bundle boundary itself comes from the entrypoints: `wrangler deploy` starts at `src/entries/worker.ts`, which never imports Docker files.
- `pnpm dev` builds the UI and starts `wrangler dev`; local runs require `.dev.vars` (see `.dev.vars.example`) and `pnpm db:migrate:local`. `pnpm build:docker && pnpm start:docker` runs the Docker server locally (reads `.env` when present).
