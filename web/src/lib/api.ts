export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type AuthMode = "oidc" | "passcode" | "disabled";
export type Session = { mode: AuthMode; user: string | null };
// Mirrors `ProviderField` in src/providers/types.ts (see spec/dns-providers.md).
export type ProviderField = {
  name: string;
  label: string;
  secret: boolean;
  optional?: boolean;
  multiline?: boolean;
  format?: "domain" | "https_base_url";
  hint?: string;
};
export type ProviderType = { type: string; label: string; fields: ProviderField[] };
export type ZoneProvider = { id: string; type: string; config: Record<string, string>; createdAt: string; updatedAt: string };
export type AccessPoint = { id: string; provides: Record<string, string>; createdAt: string; updatedAt: string };
export type KeyReveal = { accessPoint: AccessPoint; key: string };
export type FieldValues = Record<string, string>;
export type ZoneProviderCreate = { id: string; type: string; config: FieldValues; secrets: FieldValues };
// `null` clears an optional field.
export type ZoneProviderPatch = { config?: Record<string, string | null>; secrets?: FieldValues };

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export function createApi(fetcher: Fetcher, onUnauthorized: () => void) {
  async function request<T = void>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetcher(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return undefined as T;
    const data: unknown = await res.json().catch(() => ({}));
    if (!res.ok) {
      // A 401 from /api/auth/login means a wrong passcode, not an expired session.
      if (res.status === 401 && !path.startsWith("/api/auth/")) onUnauthorized();
      throw new ApiError(res.status, (data as { error?: string }).error ?? `HTTP ${res.status}`);
    }
    return data as T;
  }

  const admin = (path: string) => `/api/admin/${path}`;
  const item = (collection: string, id: string) => admin(`${collection}/${encodeURIComponent(id)}`);

  return {
    session: () => request<Session>("GET", "/api/auth/session"),
    login: (password: string) => request<{ user: string }>("POST", "/api/auth/login", { password }),
    logout: () => request("POST", "/api/auth/logout"),

    providerTypes: () => request<ProviderType[]>("GET", admin("provider-types")),
    zoneProviders: () => request<ZoneProvider[]>("GET", admin("zone-providers")),
    createZoneProvider: (input: ZoneProviderCreate) => request<ZoneProvider>("POST", admin("zone-providers"), input),
    updateZoneProvider: (id: string, patch: ZoneProviderPatch) =>
      request<ZoneProvider>("PATCH", item("zone-providers", id), patch),
    deleteZoneProvider: (id: string) => request("DELETE", item("zone-providers", id)),

    accessPoints: () => request<AccessPoint[]>("GET", admin("access-points")),
    createAccessPoint: (id: string, provides: FieldValues) =>
      request<KeyReveal>("POST", admin("access-points"), { id, provides }),
    updateAccessPoint: (id: string, provides: FieldValues) =>
      request<AccessPoint>("PUT", item("access-points", id), { provides }),
    rotateKey: (id: string) => request<KeyReveal>("POST", `${item("access-points", id)}/rotate-key`),
    deleteAccessPoint: (id: string) => request("DELETE", item("access-points", id)),
  };
}

export type Api = ReturnType<typeof createApi>;

// Field names come from the server, so they may be "constructor" or "__proto__": read own keys only.
export const own = (dict: FieldValues, key: string): string | undefined => (Object.hasOwn(dict, key) ? dict[key] : undefined);

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

// The server reports validation errors as `"config.zone: Too small; id: …"`.
export const validationErrors = (message: string): Record<string, string> =>
  Object.fromEntries(
    message
      .split("; ")
      .map((part) => part.match(/^([\w.-]+): (.+)$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map(([, path, text]) => [path, text]),
  );
