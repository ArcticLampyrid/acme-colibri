import { resolve } from "node:path";
import unpluginFavicons from "@anolilab/unplugin-favicons/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    svelte(),
    unpluginFavicons({
      logo: resolve(import.meta.dirname, "../favicon.svg"),
      inject: true,
      favicons: {
        path: "/",
        appName: "ACME Colibri",
        appShortName: "ACME Colibri",
        appDescription: "ACME DNS-01 proxy",
        background: "#161616",
        theme_color: "#161616",
        icons: {
          android: true,
          appleIcon: true,
          appleStartup: false,
          favicons: true,
          windows: false,
          yandex: false,
        },
      },
    }),
  ],
  build: { outDir: "dist", emptyOutDir: true },
  // `pnpm run dev:web` proxies the API to `wrangler dev`.
  server: { proxy: { "/api": "http://localhost:8787" } },
});
