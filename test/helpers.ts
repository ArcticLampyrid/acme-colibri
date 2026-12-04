import { env as workerEnv } from "cloudflare:workers";
import { vi } from "vitest";
import app from "../src/app";
import type { Bindings } from "../src/env";

export const ORIGIN = "https://colibri.test";

export const request = (path: string, init: RequestInit = {}, overrides: Partial<Bindings> = {}) =>
  app.request(`${ORIGIN}${path}`, init, { ...workerEnv, ...overrides });

export const PASSWORD = "correct horse battery staple";
export const passcodeEnv = (): Partial<Bindings> => ({ ADMIN_PASSWORD: PASSWORD });

export const json = (body: unknown, extra: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json", ...extra },
  body: JSON.stringify(body),
});

export const basic = (id: string, key: string) => `Basic ${btoa(`${id}:${key}`)}`;

/** Log in with the passcode and return a `Cookie` header value. */
export async function adminCookie(overrides: Partial<Bindings>): Promise<string> {
  const res = await request("/api/auth/login", json({ password: PASSWORD }), overrides);
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

/** One outbound request seen by `stubFetch`, normalized from either `fetch(url, init)` or `fetch(Request)`. */
export type FetchCall = {
  url: URL;
  method: string;
  headers: Headers;
  /** Raw body text; `undefined` without a body. */
  body: string | undefined;
  /** `body` parsed as JSON; `undefined` when it is absent or not JSON. */
  json: unknown;
  /** The `init` argument as passed (e.g. for `redirect` and `signal`). */
  init: RequestInit | undefined;
};

type Handler = (call: FetchCall) => Response | Promise<Response>;

const parseJson = (text: string | undefined): unknown => {
  try {
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** Replace global fetch and record every call; a handler that throws makes fetch reject, so tests never reach the network. */
export function stubFetch(handler: Handler): FetchCall[] {
  const calls: FetchCall[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const req = new Request(input, init);
    // Decode bytes ourselves: workerd warns when .text() reads a form-encoded body.
    const body = req.body === null ? undefined : new TextDecoder().decode(await req.arrayBuffer());
    const call = { url: new URL(req.url), method: req.method, headers: req.headers, body, json: parseJson(body), init };
    calls.push(call);
    return handler(call);
  });
  return calls;
}

/** Handler dispatching on `"METHOD origin/path"` (query ignored), e.g. `"POST https://api.example.com/records"`. Unmatched requests throw. */
export const routes =
  (table: Record<string, Handler>): Handler =>
  (call) => {
    const key = `${call.method} ${call.url.origin}${call.url.pathname}`;
    const route = Object.hasOwn(table, key) ? table[key] : undefined;
    if (!route) throw new Error(`unexpected request ${key}`);
    return route(call);
  };

export const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
