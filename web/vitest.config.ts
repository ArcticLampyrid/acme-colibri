import { svelte } from "@sveltejs/vite-plugin-svelte";
import { svelteTesting } from "@testing-library/svelte/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [svelte(), svelteTesting({ autoCleanup: true })],
  test: {
    environment: "jsdom",
    // Node's own experimental localStorage would shadow jsdom's.
    execArgv: ["--no-experimental-webstorage"],
    include: ["src/__tests__/**/*.test.ts"],
    setupFiles: ["./src/__tests__/setup.ts"],
    css: false,
  },
});
