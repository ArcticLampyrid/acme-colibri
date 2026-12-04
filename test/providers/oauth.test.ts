import { afterEach, describe, expect, it, vi } from "vitest";
import { clearTokenCache, createClientCredentialsTokenProvider } from "../../src/providers/shared/oauth";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => {
  vi.restoreAllMocks();
  clearTokenCache();
});

describe("createClientCredentialsTokenProvider", () => {
  const TOKEN_URL = "https://login.example.com/tenant1/oauth2/v2.0/token";

  it("caches tokens per credential until shortly before expiry", async () => {
    let issued = 0;
    const calls = stubFetch(routes({ [`POST ${TOKEN_URL}`]: () => jsonResponse({ access_token: `tok-${++issued}`, expires_in: 3600 }) }));
    let now = 1_000_000;
    const options = { name: "Azure", tokenUrl: TOKEN_URL, clientId: "app1", clientSecret: "s3cret-1", scope: "https://management.azure.com/.default", clock: () => now };
    const token = createClientCredentialsTokenProvider(options);

    expect(await token()).toBe("tok-1");
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({
      grant_type: "client_credentials",
      client_id: "app1",
      client_secret: "s3cret-1",
      scope: "https://management.azure.com/.default",
    });
    // A new provider instance (as for every proxy request) shares the cache.
    expect(await createClientCredentialsTokenProvider(options)()).toBe("tok-1");
    now += 3600_000 - 60_001;
    expect(await token()).toBe("tok-1");
    now += 1;
    expect(await token()).toBe("tok-2");
    // Same client, different secret: never shares a token.
    expect(await createClientCredentialsTokenProvider({ ...options, clientSecret: "s3cret-2" })()).toBe("tok-3");
    expect(calls).toHaveLength(3);
  });

  it("reports a token error and a response without an access token", async () => {
    stubFetch(() => jsonResponse({ error: "invalid_client", error_description: "Invalid secret s3cret-1 provided" }, 401));
    const token = createClientCredentialsTokenProvider({ name: "Azure", tokenUrl: TOKEN_URL, clientId: "app1", clientSecret: "s3cret-1", scope: "x" });
    await expect(token()).rejects.toThrow(/^Azure API error: invalid_client: Invalid secret s3cret-1 provided$/);
    stubFetch(() => jsonResponse({ token_type: "Bearer" }));
    await expect(token()).rejects.toThrow("Azure token response has no access token");
  });
});
