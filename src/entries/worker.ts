import { d1Database } from "../adapters/db-d1";
import { createApp } from "../app";
import { parseConfig } from "../config";
import type { AppEnvVars } from "../env";

/** Worker bindings: D1, static assets, and the app variables / secrets (see spec/configuration.md). */
export type Bindings = AppEnvVars & { DB: D1Database; ASSETS?: Fetcher };

/** Cloudflare Worker entrypoint. Bindings arrive with each request, so configuration is validated per request. */
export default createApp<Bindings>((env) => ({ db: d1Database(env.DB), config: parseConfig(env) }));
