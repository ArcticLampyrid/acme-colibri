import { DrizzleQueryError } from "drizzle-orm/errors";
import { Hono } from "hono";
import { acmeProxyRoutes } from "./acmeproxy/routes";
import { accessPointRoutes } from "./admin/accessPoints";
import { zoneProviderRoutes } from "./admin/zoneProviders";
import { requireAdmin, sameOriginOnly } from "./auth/middleware";
import { authRoutes } from "./auth/routes";
import { ConfigError, type AppConfig } from "./config";
import type { Database } from "./db/database";
import { HttpError } from "./lib/errors";

/** What the core needs from its runtime. Routes read them as `c.var.db` / `c.var.config`. */
export type AppDeps = { db: Database; config: AppConfig };

export type AppEnv = { Variables: AppDeps };

/**
 * Compose the HTTP application. An entrypoint supplies `resolve`, which maps the runtime's per-request
 * environment `B` to the dependencies: the Worker builds them from its bindings on every request,
 * Docker returns the ones it built once at startup. `resolve` throws `ConfigError` on misconfiguration.
 */
export function createApp<B extends object>(resolve: (env: B) => AppDeps) {
  const app = new Hono<{ Bindings: B; Variables: AppDeps }>();

  app.get("/health", (c) => c.json({ ok: true }));

  // Everything except /health needs the dependencies (and thus valid configuration).
  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const { db, config } = resolve(c.env);
    c.set("db", db);
    c.set("config", config);
    await next();
  });

  app.route("/", acmeProxyRoutes);

  app.use("/api/*", sameOriginOnly);
  app.route("/api/auth", authRoutes);
  app.use("/api/admin/*", requireAdmin);
  app.route("/api/admin", zoneProviderRoutes);
  app.route("/api/admin", accessPointRoutes);

  app.notFound((c) => c.json({ error: "not found" }, 404));

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status, err.headers);
    if (err instanceof ConfigError) {
      console.error("Invalid configuration:", err.message);
      return c.json({ error: `server misconfigured: ${err.message}` }, 500);
    }
    if (err instanceof DrizzleQueryError) {
      // Its message and stack embed the bound parameters (key hashes, ciphertexts): log the SQL and the driver error only.
      const cause = err.cause instanceof Error ? `${err.cause.name}: ${err.cause.message}` : "unknown cause";
      console.error("Database query failed:", err.query, "|", cause);
      return c.json({ error: "internal server error" }, 500);
    }
    console.error("Unhandled error:", err instanceof Error ? err.stack : err);
    return c.json({ error: "internal server error" }, 500);
  });

  return app;
}
