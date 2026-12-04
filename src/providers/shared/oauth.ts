import { z } from "zod";
import { sha256Hex } from "../../lib/crypto";
import { ProviderError } from "../types";
import { upstream } from "./http";

/** Returns a valid access token, fetching a new one only when the cached one is missing or expiring. */
export type TokenProvider = () => Promise<string>;

/** A cached token is replaced this long before it expires. */
const EXPIRY_SKEW_MS = 60_000;

type CachedToken = { accessToken: string; expiresAt: number };

/**
 * Isolate-wide token cache. Keys are SHA-256 digests of the full credential identity (endpoint,
 * client, scope and secret), so different credentials never share a token and no secret is kept as a key.
 */
const tokenCache = new Map<string, CachedToken>();

/** Empty the token cache (tests). */
export const clearTokenCache = (): void => tokenCache.clear();

/** An OAuth 2.0 token endpoint response (RFC 6749 §5.1); `expires_in` may be a string-encoded number. */
export const tokenResponseSchema = z.object({
  access_token: z.string().optional(),
  expires_in: z.union([z.number(), z.string()]).optional(),
});

/** The message of an RFC 6749 §5.2 error response, e.g. `invalid_client: bad secret`. */
export const oauthErrorSchema = z
  .object({ error: z.string(), error_description: z.string() })
  .partial()
  .transform(({ error, error_description }) => [error, error_description].filter(Boolean).join(": "));

export type CachedTokenOptions = {
  /** Upstream name for error messages. */
  name: string;
  /** Everything that determines the token: endpoint, client, scope and secret. */
  identity: readonly string[];
  /** Request a new token. */
  fetchToken: () => Promise<z.infer<typeof tokenResponseSchema>>;
  /** Milliseconds since the epoch; default `Date.now`. */
  clock?: () => number;
};

/**
 * A `TokenProvider` over any grant: the token cached under `identity`, or a new one from
 * `fetchToken`. A token without a positive `expires_in` is used once and not cached.
 */
export function cachedTokenProvider({ name, identity, fetchToken, clock = Date.now }: CachedTokenOptions): TokenProvider {
  return async () => {
    const key = await sha256Hex(JSON.stringify(identity));
    const cached = tokenCache.get(key);
    if (cached && cached.expiresAt - EXPIRY_SKEW_MS > clock()) return cached.accessToken;

    const { access_token, expires_in } = await fetchToken();
    if (!access_token) throw new ProviderError(`${name} token response has no access token`);
    const now = clock();
    for (const [k, t] of tokenCache) if (t.expiresAt - EXPIRY_SKEW_MS <= now) tokenCache.delete(k);
    const lifetime = Number(expires_in);
    if (Number.isFinite(lifetime) && lifetime > 0) tokenCache.set(key, { accessToken: access_token, expiresAt: now + lifetime * 1000 });
    return access_token;
  };
}

export type ClientCredentialsOptions = {
  /** Upstream name for error messages, e.g. `"Azure"`. */
  name: string;
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  scope: string;
  /** Milliseconds since the epoch; default `Date.now`. */
  clock?: () => number;
};

/** OAuth 2.0 `client_credentials` grant (form POST, client secret in the body), e.g. Azure and OVHcloud. */
export function createClientCredentialsTokenProvider(o: ClientCredentialsOptions): TokenProvider {
  const api = upstream(o.name, oauthErrorSchema);
  return cachedTokenProvider({
    name: o.name,
    identity: ["client_credentials", o.tokenUrl, o.clientId, o.scope, o.clientSecret],
    clock: o.clock,
    fetchToken: () =>
      api.json(tokenResponseSchema, o.tokenUrl, {
        method: "POST",
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: o.clientId, client_secret: o.clientSecret, scope: o.scope }),
      }),
  });
}
