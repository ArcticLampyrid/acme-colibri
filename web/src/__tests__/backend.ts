import { render, screen } from "@testing-library/svelte";
import { normalizeFqdn } from "../../../src/lib/fqdn";
import App from "../App.svelte";
import type { AccessPoint, AuthMode, Fetcher, FieldValues, ProviderType, ZoneProvider } from "../lib/api";

// Not Cloudflare on purpose: the UI must render any provider type the server describes.
export const acmeDns: ProviderType = {
  type: "acme-dns",
  label: "ACME-DNS",
  fields: [
    { name: "server_url", label: "Server URL", secret: false },
    { name: "subdomain", label: "Subdomain", secret: false },
    { name: "api_user", label: "API user", secret: true },
    { name: "api_password", label: "API password", secret: true },
  ],
};

export const route53: ProviderType = {
  type: "route53",
  label: "Route 53",
  fields: [
    { name: "hosted_zone", label: "Hosted zone", secret: false },
    { name: "secret_key", label: "Secret key", secret: true },
  ],
};

const NOW = "2026-01-02T03:04:05.000Z";
const ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const PASSCODE = "correct horse";

export type BackendOptions = {
  mode?: AuthMode;
  user?: string | null;
  types?: ProviderType[];
  zoneProviders?: ZoneProvider[];
  accessPoints?: AccessPoint[];
};

export const zoneProvider = (id: string, type: string, config: FieldValues): ZoneProvider => ({
  id,
  type,
  config,
  createdAt: NOW,
  updatedAt: NOW,
});

export const accessPoint = (id: string, provides: Record<string, string>): AccessPoint => ({
  id,
  provides,
  createdAt: NOW,
  updatedAt: NOW,
});

class Failure extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const fail = (status: number, message: string): never => {
  throw new Failure(status, message);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The same rules as `fieldSchemas` in src/providers (without `format` and length limits): the type's fields,
// optional ones may be left out; when partial, any subset, and `null` clears an optional field.
function fieldValues(type: ProviderType, secret: boolean, raw: unknown, partial: boolean): Record<string, string | null> {
  const path = secret ? "secrets" : "config";
  if (raw === undefined && partial) return {};
  if (!isRecord(raw)) return fail(400, `${path}: expected object`);
  const fields = type.fields.filter((f) => f.secret === secret);
  for (const key of Object.keys(raw)) if (!fields.some((f) => f.name === key)) fail(400, `${path}: unrecognized key "${key}"`);
  for (const field of fields) {
    const value = Object.hasOwn(raw, field.name) ? raw[field.name] : undefined;
    if (value === undefined && (partial || field.optional)) continue;
    if (value === null && partial && field.optional) continue;
    if (typeof value !== "string" || value.trim() === "") fail(400, `${path}.${field.name}: Too small`);
    else if (!field.multiline && /[\r\n]/.test(value)) fail(400, `${path}.${field.name}: must be a single line`);
  }
  return raw as Record<string, string | null>;
}

const merge = (current: FieldValues, patch: Record<string, string | null>): FieldValues =>
  Object.fromEntries(Object.entries({ ...current, ...patch }).filter((entry): entry is [string, string] => entry[1] !== null));

// An in-memory stand-in for the Worker's auth and admin API: same routes, bodies and status codes.
export function createBackend(options: BackendOptions = {}) {
  const session = { mode: options.mode ?? "passcode", user: options.user === undefined ? "admin" : options.user };
  const types = options.types ?? [acmeDns, route53];
  const zoneProviders = new Map((options.zoneProviders ?? []).map((z) => [z.id, z]));
  const accessPoints = new Map((options.accessPoints ?? []).map((a) => [a.id, a]));
  const secrets = new Map<string, FieldValues>();
  const requests: { method: string; path: string; body: unknown }[] = [];
  let keys = 0;
  let held: Promise<void> | null = null;

  const sorted = <T extends { id: string }>(map: Map<string, T>) => [...map.values()].sort((a, b) => a.id.localeCompare(b.id));
  const requireId = (id: unknown) => (typeof id === "string" && ID.test(id) ? id : fail(400, "id: invalid id"));
  const issueKey = (ap: AccessPoint) => ({ accessPoint: ap, key: `key-${ap.id}-${++keys}` });

  function provides(raw: unknown): Record<string, string> {
    if (!isRecord(raw)) return fail(400, "provides: expected record");
    if (Object.keys(raw).length > 100) fail(400, "provides: at most 100 entries");
    const entries = Object.entries(raw).map(([suffix, zoneId]): [string, string] => {
      if (typeof zoneId !== "string" || !zoneProviders.has(zoneId)) fail(400, `unknown zone provider "${String(zoneId)}"`);
      try {
        return [normalizeFqdn(suffix), zoneId as string];
      } catch {
        return fail(400, `invalid domain suffix "${suffix}"`);
      }
    });
    const normalized = Object.fromEntries(entries);
    if (Object.keys(normalized).length !== entries.length) fail(400, "duplicate domain suffix");
    return normalized;
  }

  const routes: { method: string; path: RegExp; handle: (params: string[], body: unknown) => [number, unknown?] }[] = [
    { method: "GET", path: /^\/api\/auth\/session$/, handle: () => [200, session] },
    {
      method: "POST",
      path: /^\/api\/auth\/login$/,
      handle: (_, body) => {
        if (session.mode !== "passcode") fail(404, "passcode login is not enabled");
        if (!isRecord(body) || body.password !== PASSCODE) fail(401, "invalid passcode");
        session.user = "admin";
        return [200, { user: "admin" }];
      },
    },
    {
      method: "POST",
      path: /^\/api\/auth\/logout$/,
      handle: () => {
        session.user = null;
        return [204];
      },
    },
    { method: "GET", path: /^\/api\/admin\/provider-types$/, handle: () => [200, types] },
    { method: "GET", path: /^\/api\/admin\/zone-providers$/, handle: () => [200, sorted(zoneProviders)] },
    {
      method: "POST",
      path: /^\/api\/admin\/zone-providers$/,
      handle: (_, body) => {
        if (!isRecord(body)) return fail(400, "body: expected object");
        const id = requireId(body.id);
        const type = types.find((t) => t.type === body.type) ?? fail(400, `unknown provider type "${String(body.type)}"`);
        const config = merge({}, fieldValues(type, false, body.config, false));
        const secret = merge({}, fieldValues(type, true, body.secrets, false));
        if (zoneProviders.has(id)) fail(409, `zone provider "${id}" already exists`);
        const created = zoneProvider(id, type.type, config);
        zoneProviders.set(id, created);
        secrets.set(id, secret);
        return [201, created];
      },
    },
    {
      method: "PATCH",
      path: /^\/api\/admin\/zone-providers\/([^/]+)$/,
      handle: ([id], body) => {
        const existing = zoneProviders.get(id!) ?? fail(404, `zone provider "${id}" not found`);
        const type = types.find((t) => t.type === existing.type) ?? fail(400, `unknown provider type "${existing.type}"`);
        if (!isRecord(body)) return fail(400, "body: expected object");
        const updated = { ...existing, config: merge(existing.config, fieldValues(type, false, body.config, true)) };
        zoneProviders.set(existing.id, updated);
        secrets.set(existing.id, merge(secrets.get(existing.id) ?? {}, fieldValues(type, true, body.secrets, true)));
        return [200, updated];
      },
    },
    {
      method: "DELETE",
      path: /^\/api\/admin\/zone-providers\/([^/]+)$/,
      handle: ([id]) => {
        if (!zoneProviders.has(id!)) fail(404, `zone provider "${id}" not found`);
        const users = sorted(accessPoints).filter((ap) => Object.values(ap.provides).includes(id!));
        if (users.length > 0) fail(409, `zone provider "${id}" is used by access point(s): ${users.map((u) => u.id).join(", ")}`);
        zoneProviders.delete(id!);
        return [204];
      },
    },
    { method: "GET", path: /^\/api\/admin\/access-points$/, handle: () => [200, sorted(accessPoints)] },
    {
      method: "POST",
      path: /^\/api\/admin\/access-points$/,
      handle: (_, body) => {
        if (!isRecord(body)) return fail(400, "body: expected object");
        const id = requireId(body.id);
        if (accessPoints.has(id)) fail(409, `access point "${id}" already exists`);
        const created = accessPoint(id, provides(body.provides ?? {}));
        accessPoints.set(id, created);
        return [201, issueKey(created)];
      },
    },
    {
      method: "PUT",
      path: /^\/api\/admin\/access-points\/([^/]+)$/,
      handle: ([id], body) => {
        const existing = accessPoints.get(id!) ?? fail(404, `access point "${id}" not found`);
        if (!isRecord(body)) return fail(400, "body: expected object");
        const updated = { ...existing, provides: provides(body.provides) };
        accessPoints.set(existing.id, updated);
        return [200, updated];
      },
    },
    {
      method: "POST",
      path: /^\/api\/admin\/access-points\/([^/]+)\/rotate-key$/,
      handle: ([id]) => [200, issueKey(accessPoints.get(id!) ?? fail(404, `access point "${id}" not found`))],
    },
    {
      method: "DELETE",
      path: /^\/api\/admin\/access-points\/([^/]+)$/,
      handle: ([id]) => {
        if (!accessPoints.delete(id!)) fail(404, `access point "${id}" not found`);
        return [204];
      },
    },
  ];

  function respond(method: string, path: string, body: unknown): [number, unknown?] {
    if (path.startsWith("/api/admin/") && !session.user) fail(401, "authentication required");
    for (const route of routes) {
      const match = route.method === method ? route.path.exec(path) : null;
      if (match) return route.handle(match.slice(1).map(decodeURIComponent), body);
    }
    return fail(404, "not found");
  }

  const fetcher: Fetcher = async (path, init = {}) => {
    const method = init.method ?? "GET";
    const body: unknown = init.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ method, path, body });
    await held;
    let status: number;
    let data: unknown;
    try {
      [status, data] = respond(method, path, body);
    } catch (e) {
      if (!(e instanceof Failure)) throw e;
      [status, data] = [e.status, { error: e.message }];
    }
    const json = data === undefined ? null : JSON.stringify(data);
    return new Response(json, { status, headers: { "Content-Type": "application/json" } });
  };

  return {
    fetcher,
    requests,
    secrets,
    accessPoints,
    lastRequest: (method: string) => requests.filter((r) => r.method === method).at(-1),
    expireSession: () => {
      session.user = null;
    },
    // Holds every response until the returned function runs, to test what the UI allows meanwhile.
    hold: () => {
      let release = () => {};
      held = new Promise((resolve) => (release = resolve));
      return () => {
        held = null;
        release();
      };
    },
  };
}

export type Backend = ReturnType<typeof createBackend>;

export async function renderApp(backend: Backend) {
  const view = render(App, { fetcher: backend.fetcher });
  await screen.findByRole("heading", { level: 1 });
  return view;
}
