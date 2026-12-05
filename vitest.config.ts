import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

export default defineConfig(async () => {
  const migrations = await readD1Migrations(path.join(import.meta.dirname, "migrations"));
  return {
    plugins: [
      cloudflareTest({
        main: "./src/entries/worker.ts",
        miniflare: {
          compatibilityDate: "2026-08-01",
          d1Databases: ["DB"],
          bindings: {
            TEST_MIGRATIONS: migrations,
            SECRET_KEY: "test-secret-key-test-secret-key-0123456789",
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/setup.ts"],
      // Node-only (Docker runtime) tests run with vitest.docker.config.ts.
      exclude: [...configDefaults.exclude, "**/docker/**"],
    },
  };
});
