import { accessSync, constants, mkdirSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { getRequestListener } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { openSqliteDatabase } from "../adapters/db-sqlite";
import { createApp, type AppDeps } from "../app";
import { parseConfig } from "../config";
import { HttpError } from "../lib/errors";

/** Paths the core handles; every other path is a static asset. Mirrors `run_worker_first` in wrangler.toml. */
const CORE_ROUTES = ["/api/*", "/present", "/cleanup", "/health"];
/** Request body limit of the listener; streamed bodies without `Content-Length` included. */
const MAX_BODY_BYTES = 50 * 1024 * 1024;
const SHUTDOWN_DRAIN_MS = 5000;

/** Docker runtime variables (see spec/configuration.md); the app variables are parsed by `parseConfig`. */
const dockerEnvSchema = z.object({
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DB_PATH: z.string().min(1).default("./data/acme-colibri.db"),
  STATIC_DIR: z.string().min(1).default("./web/dist"),
  MIGRATIONS_DIR: z.string().min(1).default("./migrations"),
});

/**
 * The URL as seen by clients: scheme and host from the first `X-Forwarded-Proto` / `X-Forwarded-Host` value
 * (set by a reverse proxy in front), else the listener's own. The URL setters keep path and query as they are,
 * so a path such as `//evil.com` cannot become the authority; invalid values are ignored by the setters.
 */
function publicUrl(req: Request): URL {
  const forwarded = (name: string) => req.headers.get(name)?.split(",", 1)[0]!.trim() || undefined;
  const url = new URL(req.url);
  const proto = forwarded("X-Forwarded-Proto");
  const host = forwarded("X-Forwarded-Host");
  if (proto) url.protocol = proto;
  if (host) {
    url.port = ""; // the `host` setter keeps the listener's port when the forwarded host has none
    url.host = host;
  }
  return url;
}

const errorResponse = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * Passes the body through without buffering, and errors it with `HttpError(413)` once more than
 * `MAX_BODY_BYTES` have passed. Only a route that reads the body sees the error; the core renders it as JSON.
 */
function bodyLimit() {
  let size = 0;
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) controller.error(new HttpError(413, "request body too large"));
      else controller.enqueue(chunk);
    },
  });
}

/** `index.html` and other unversioned files are revalidated; Vite's fingerprinted `/assets/*` never change. */
const cachePolicy = (_path: string, c: Context) =>
  c.header("Cache-Control", c.req.path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");

export type DockerAppOptions = { deps: AppDeps; staticDir: string };

/**
 * The core app plus the HTTP boundary that Cloudflare provides to the Worker: request URL as seen by clients,
 * body size limit, and static assets (GET/HEAD of other paths serve `staticDir`, falling back to `index.html`).
 */
export function createDockerApp({ deps, staticDir }: DockerAppOptions) {
  const core = createApp(() => deps);
  const toCore = (c: Context) => core.fetch(c.req.raw, c.env);
  const app = new Hono();
  for (const path of CORE_ROUTES) app.all(path, toCore);
  app.get("*", serveStatic({ root: staticDir, onFound: cachePolicy }));
  // The SPA shell is never immutable, even for a missing `/assets/*` file.
  app.get("*", serveStatic({ root: staticDir, path: "index.html", onFound: (_path, c) => c.header("Cache-Control", "no-cache") }));
  app.all("*", toCore);

  return {
    async fetch(req: Request, env?: object): Promise<Response> {
      // `new Request` refuses Fetch's forbidden methods. Of these, only TRACE reaches this handler on Node's
      // HTTP server: its parser rejects TRACK with 400, and CONNECT goes to the (unhandled) `connect` event.
      if (req.method === "TRACE") return errorResponse(405, "method not allowed");
      if (Number(req.headers.get("Content-Length") ?? 0) > MAX_BODY_BYTES) return errorResponse(413, "request body too large");
      const body = req.body?.pipeThrough(bodyLimit()) ?? null;
      return app.fetch(new Request(publicUrl(req), { method: req.method, headers: req.headers, body, duplex: "half", signal: req.signal }), env);
    },
  };
}

async function main() {
  const env = dockerEnvSchema.parse(process.env);
  const config = parseConfig(process.env);
  const staticDir = resolve(env.STATIC_DIR);
  const indexHtml = join(staticDir, "index.html");
  if (!statSync(indexHtml).isFile()) throw new Error(`not a file: ${indexHtml}`);
  accessSync(indexHtml, constants.R_OK);

  mkdirSync(dirname(resolve(env.DB_PATH)), { recursive: true });
  const { db, close } = await openSqliteDatabase(env.DB_PATH, env.MIGRATIONS_DIR);

  const app = createDockerApp({ deps: { db, config }, staticDir });
  const server = createServer(getRequestListener(app.fetch)).listen(env.PORT, env.HOST, () =>
    console.log(`acme-colibri listening on ${env.HOST}:${env.PORT}`),
  );

  let stopping = false;
  const shutdown = (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: shutting down`);
    // Let in-flight requests finish, then cut the remaining connections; the database closes last either way.
    const drain = setTimeout(() => server.closeAllConnections(), SHUTDOWN_DRAIN_MS).unref();
    server.close(() => {
      clearTimeout(drain);
      close();
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

if (import.meta.main) await main();
