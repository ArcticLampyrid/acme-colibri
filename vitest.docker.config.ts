import { defineConfig } from "vitest/config";

/** Docker runtime tests: plain Node (libSQL, `@hono/node-server`), no Workers runtime. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/docker/**/*.test.ts"],
  },
});
