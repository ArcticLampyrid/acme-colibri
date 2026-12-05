import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getRequestListener } from "@hono/node-server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { openSqliteDatabase } from "../../src/adapters/db-sqlite";
import { parseConfig } from "../../src/config";
import { createDockerApp } from "../../src/entries/docker";

const PASSWORD = "correct horse battery staple";
const INDEX_HTML = "<!doctype html><title>colibri</title>";
const APP_JS = "console.log(1)";
const MiB = 1024 * 1024;

let dir: string;
let closeDb: () => void;
let app: ReturnType<typeof createDockerApp>;
let server: Server;
let origin: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "colibri-"));
  const staticDir = join(dir, "dist");
  mkdirSync(join(staticDir, "assets"), { recursive: true });
  writeFileSync(join(staticDir, "index.html"), INDEX_HTML);
  writeFileSync(join(staticDir, "assets", "app.js"), APP_JS);
  const { db, close } = await openSqliteDatabase(join(dir, "db.sqlite"), "migrations");
  closeDb = close;
  const config = parseConfig({ SECRET_KEY: "test-secret-key-test-secret-key-0123456789", ADMIN_PASSWORD: PASSWORD });
  app = createDockerApp({ deps: { db, config }, staticDir });
  server = createServer(getRequestListener(app.fetch));
  const port = await new Promise<number>((done) => server.listen(0, "127.0.0.1", () => done((server.address() as AddressInfo).port)));
  origin = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  if (server) await new Promise((done) => server.close(done));
  closeDb?.();
  rmSync(dir, { recursive: true, force: true });
});

afterEach(() => vi.restoreAllMocks());

/** Through the real listener. */
const http = (path: string, init: RequestInit = {}) => fetch(`${origin}${path}`, init);
const post = (body: RequestInit["body"], headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body,
  duplex: "half",
});
const login = JSON.stringify({ password: PASSWORD });
/** 51 MiB without Content-Length, re-enqueueing one 1 MiB chunk: about 1 MiB of memory on the client side. */
const oversized = () => {
  const chunk = new Uint8Array(MiB);
  let chunks = 51;
  return new ReadableStream<Uint8Array>({ pull: (c) => (chunks-- > 0 ? c.enqueue(chunk) : c.close()) });
};

describe("Docker app", () => {
  it("manages zone providers and access points and proxies ACME requests", async () => {
    // In-process (`app.fetch`), so the upstream DNS API double below does not intercept the client.
    const request = (path: string, init: RequestInit = {}) => app.fetch(new Request(`http://localhost${path}`, init));
    const session = await request("/api/auth/login", post(login));
    const headers = { Cookie: session.headers.getSetCookie()[0]!.split(";")[0]! };

    const zone = { id: "cf", type: "cloudflare", config: { zone_id: "zone1" }, secrets: { api_token: "t" } };
    expect((await request("/api/admin/zone-providers", post(JSON.stringify(zone), headers))).status).toBe(201);
    const created = await request("/api/admin/access-points", post(JSON.stringify({ id: "ap1", provides: { "Main.com.": "cf" } }), headers));
    const { key } = (await created.json()) as { key: string };
    const authorization = { Authorization: `Basic ${btoa(`ap1:${key}`)}` };
    // An oversized body fails while the ACME route reads it (form or JSON), not as a 400 parse error.
    const tooLarge = await request("/present", post(oversized(), { ...authorization, "Content-Type": "application/x-www-form-urlencoded" }));
    expect([tooLarge.status, await tooLarge.json()]).toEqual([413, { error: "request body too large" }]);
    const list = await request("/api/admin/access-points", { headers });
    expect(await list.json()).toEqual([expect.objectContaining({ id: "ap1", provides: { "main.com": "cf" } })]);

    const upstream = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => Response.json({ success: true, result: { id: "rec1" } }));
    const body = JSON.stringify({ fqdn: "_acme-challenge.main.com", value: "v" });
    const present = await request("/present", post(body, authorization));
    expect(await present.json()).toEqual({ fqdn: "_acme-challenge.main.com.", value: "v" });
    expect(upstream).toHaveBeenCalledOnce();

    expect((await request("/api/admin/zone-providers/cf", { method: "DELETE", headers })).status).toBe(409);
    expect((await request("/api/admin/access-points/ap1", { method: "DELETE", headers })).status).toBe(204);
    expect((await request("/api/admin/zone-providers/cf", { method: "DELETE", headers })).status).toBe(204);
  });

  it("serves static assets like Workers Static Assets, with the SPA shell revalidated", async () => {
    const asset = await http("/assets/app.js");
    expect([await asset.text(), asset.headers.get("Cache-Control")]).toEqual([APP_JS, "public, max-age=31536000, immutable"]);
    const head = await http("/assets/app.js", { method: "HEAD" });
    expect([head.status, head.headers.get("Content-Length"), await head.text()]).toEqual([200, String(APP_JS.length), ""]);
    for (const path of ["/", "/access-points"]) {
      const shell = await http(path);
      expect([await shell.text(), shell.headers.get("Cache-Control")]).toEqual([INDEX_HTML, "no-cache"]);
    }
    // The SPA fallback for a missing asset must not be cached as immutable.
    const missing = await http("/assets/missing.js", { method: "HEAD" });
    expect([missing.status, missing.headers.get("Cache-Control")]).toEqual([200, "no-cache"]);
    // Core paths never fall back to the SPA shell.
    for (const path of ["/present", "/api/unknown"]) {
      const res = await http(path);
      expect([res.status, await res.json(), res.headers.get("Cache-Control")]).toEqual([404, { error: "not found" }, "no-store"]);
    }
    expect(await (await http("/health")).json()).toEqual({ ok: true });
  });

  it("sees the URL of the reverse proxy from X-Forwarded-* headers", async () => {
    const stream = new Blob([login]).stream(); // streamed, no Content-Length
    const proxied = await http(
      "/api/auth/login",
      post(stream, { Origin: "https://acme.example.com", "X-Forwarded-Proto": "https, http", "X-Forwarded-Host": "acme.example.com, internal" }),
    );
    expect(proxied.status).toBe(200);
    expect(proxied.headers.get("Set-Cookie")).toMatch(/^__Host-colibri_session=.*; Secure/);

    const ipv6 = { Origin: "http://[::1]:8080", "X-Forwarded-Proto": "http", "X-Forwarded-Host": "[::1]:8080" };
    expect((await http("/api/auth/logout", { method: "POST", headers: ipv6 })).status).toBe(204);
    // Without forwarded headers the listener's own origin applies, so this origin is cross-site.
    expect((await http("/api/auth/logout", { method: "POST", headers: { Origin: "https://acme.example.com" } })).status).toBe(403);
    // A path starting with `//` stays a path: no route matches, the authority is not `evil.com`.
    const hijack = await http("//evil.com/api/auth/logout", { method: "POST", headers: { Origin: "https://evil.com", "X-Forwarded-Proto": "https" } });
    expect(hijack.status).toBe(404);
  });

  it("rejects request bodies over 50 MiB, streamed or declared, without buffering them", async () => {
    const streamed = await http("/api/auth/login", post(oversized()));
    expect([streamed.status, await streamed.json(), streamed.headers.get("Cache-Control")]).toEqual([
      413,
      { error: "request body too large" },
      "no-store",
    ]);

    // A declared Content-Length over the limit is refused before the body is read.
    const declared = new Request(`${origin}/api/auth/login`, { method: "POST", headers: { "Content-Length": String(50 * MiB + 1) }, body: "{}" });
    expect((await app.fetch(declared)).status).toBe(413);

    // A route that rejects before reading never consumes the body, so the limit does not apply.
    expect((await http("/present", post(oversized()))).status).toBe(401);
  });

  it("answers TRACE, which Fetch cannot represent, with 405", async () => {
    const res = await new Promise<IncomingMessage>((done, fail) => httpRequest(`${origin}/health`, { method: "TRACE" }, done).on("error", fail).end());
    let text = "";
    for await (const chunk of res) text += chunk;
    expect([res.statusCode, JSON.parse(text), res.headers["cache-control"]]).toEqual([405, { error: "method not allowed" }, "no-store"]);
  });
});
