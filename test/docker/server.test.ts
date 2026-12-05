import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

// Same bundle as `pnpm build:docker`. Under node_modules/, so its external packages resolve from the repository.
const SERVER = resolve("node_modules/.cache/acme-colibri/server.mjs");

let dir: string;
let child: ChildProcess | undefined;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "colibri-"));
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist", "index.html"), "<!doctype html>");
  await build({
    entryPoints: ["src/entries/docker.ts"],
    bundle: true,
    platform: "node",
    target: "node24",
    format: "esm",
    packages: "external",
    outfile: SERVER,
    logLevel: "silent",
  });
});

afterEach(() => {
  child?.kill("SIGKILL");
  child = undefined;
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

const freePort = async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  return port;
};

const start = (env: Record<string, string>) => {
  child = spawn(process.execPath, [SERVER], {
    env: { SECRET_KEY: "test-secret-key-test-secret-key-0123456789", HOST: "127.0.0.1", DB_PATH: join(dir, "data", "db.sqlite"), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return child;
};

describe("Docker server process", () => {
  it("exits non-zero at startup when STATIC_DIR has no index.html", async () => {
    const [code] = await once(start({ STATIC_DIR: join(dir, "missing"), PORT: String(await freePort()) }), "exit");
    expect(code).not.toBe(0);
  });

  it("serves /health and exits cleanly on SIGTERM", async () => {
    const port = await freePort();
    const server = start({ STATIC_DIR: join(dir, "dist"), PORT: String(port) });
    await new Promise<void>((listening, failed) => {
      server.stdout!.on("data", (data) => String(data).includes("listening") && listening());
      server.once("exit", (code) => failed(new Error(`server exited with ${code}`)));
    });
    expect(await (await fetch(`http://127.0.0.1:${port}/health`)).json()).toEqual({ ok: true });

    server.kill("SIGTERM");
    const [code] = await once(server, "exit");
    expect(code).toBe(0);
  });
});
