import { defineConfig } from "drizzle-kit";

/**
 * `migrations/` is shared: `wrangler d1 migrations apply` reads the `*.sql` files (sorted by name), the Docker
 * runtime's Drizzle migrator reads `meta/_journal.json`. Timestamp prefixes keep new files sorting after `0001_init.sql`.
 */
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./migrations",
  migrations: { prefix: "timestamp" },
});
