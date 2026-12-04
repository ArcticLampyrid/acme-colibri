import { afterEach, describe, expect, it, vi } from "vitest";
import { ovh } from "../../src/providers/ovh";
import { clearTokenCache } from "../../src/providers/shared/oauth";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

const EU_TOKEN = "https://www.ovh.com/auth/oauth2/token";
const CA_TOKEN = "https://ca.ovh.com/auth/oauth2/token";
const ZONE = "example.com";
const FQDN = "_acme-challenge.www.example.com";
const SUB = "_acme-challenge.www";
const VALUE = "token-value";
const SECRET = "s3cret-client";
const RECORDS = `https://api.eu.ovhcloud.com/v1/domain/zone/${ZONE}/record`;
const REFRESH = `https://api.eu.ovhcloud.com/v1/domain/zone/${ZONE}/refresh`;

afterEach(() => {
  vi.restoreAllMocks();
  clearTokenCache();
});

const values = () => ({ zone_name: ZONE, api_region: "eu", client_id: "client-1", client_secret: SECRET });

const token = (accessToken: string) => () => jsonResponse({ access_token: accessToken, expires_in: 3600 });
const record = (id: number, target: string, subDomain = SUB) => ({ id, fieldType: "TXT", subDomain, target, ttl: 300 });
const ids = (list: number[]) => () => jsonResponse(list);
const refreshed = () => jsonResponse(null);

describe("ovh", () => {
  it("creates the record and refreshes the zone", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${EU_TOKEN}`]: token("ovh.token"),
        [`GET ${RECORDS}`]: ids([123]),
        [`GET ${RECORDS}/123`]: () => jsonResponse(record(123, "sibling")),
        [`POST ${RECORDS}`]: () => jsonResponse({ id: 456 }),
        [`POST ${REFRESH}`]: refreshed,
      }),
    );

    await ovh.create(values()).addTxtRecord(FQDN, VALUE);

    expect(calls.map((c) => `${c.method} ${c.url.href}`)).toEqual([
      `POST ${EU_TOKEN}`,
      `GET ${RECORDS}?fieldType=TXT&subDomain=${SUB}`,
      `GET ${RECORDS}/123`,
      `POST ${RECORDS}`,
      `POST ${REFRESH}`,
    ]);
    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({
      grant_type: "client_credentials",
      client_id: "client-1",
      client_secret: SECRET,
      scope: "all",
    });
    expect(Object.fromEntries(calls[1]!.url.searchParams)).toEqual({ fieldType: "TXT", subDomain: SUB });
    expect(calls[3]!.json).toEqual({ fieldType: "TXT", subDomain: SUB, target: VALUE, ttl: 300 });
    expect(calls[3]!.headers.get("authorization")).toBe("Bearer ovh.token");
  });

  it("does not write an existing value but still refreshes", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${EU_TOKEN}`]: token("ovh.token"),
        [`GET ${RECORDS}`]: ids([123]),
        [`GET ${RECORDS}/123`]: () => jsonResponse(record(123, VALUE)),
        [`POST ${REFRESH}`]: refreshed,
      }),
    );

    await ovh.create(values()).addTxtRecord(FQDN, VALUE);

    // A retry after a failed refresh must still rebuild the zone, or the record is never served.
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      "POST /auth/oauth2/token",
      `GET /v1/domain/zone/${ZONE}/record`,
      `GET /v1/domain/zone/${ZONE}/record/123`,
      `POST /v1/domain/zone/${ZONE}/refresh`,
    ]);
  });

  it("removes only the record with the exact value, then refreshes once", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${EU_TOKEN}`]: token("ovh.token"),
        [`GET ${RECORDS}`]: ids([123, 456]),
        [`GET ${RECORDS}/123`]: () => jsonResponse(record(123, "sibling")),
        [`GET ${RECORDS}/456`]: () => jsonResponse(record(456, VALUE)),
        [`DELETE ${RECORDS}/456`]: () => jsonResponse(null),
        [`POST ${REFRESH}`]: refreshed,
      }),
    );

    await ovh.create(values()).removeTxtRecord(FQDN, VALUE);

    const deletes = calls.filter((c) => c.method === "DELETE");
    expect(deletes.map((c) => c.url.pathname)).toEqual([`/v1/domain/zone/${ZONE}/record/456`]);
    expect(calls.filter((c) => c.url.pathname === `/v1/domain/zone/${ZONE}/refresh`)).toHaveLength(1);
  });

  it("keeps other values when nothing matches, and still refreshes", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${EU_TOKEN}`]: token("ovh.token"),
        [`GET ${RECORDS}`]: ids([123]),
        [`GET ${RECORDS}/123`]: () => jsonResponse(record(123, "sibling")),
        [`POST ${REFRESH}`]: refreshed,
      }),
    );

    await ovh.create(values()).removeTxtRecord(FQDN, VALUE);

    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(calls.at(-1)!.url.href).toBe(REFRESH);
  });

  it("uses the CA token and API hosts for api_region ca", async () => {
    const records = `https://api.ca.ovhcloud.com/v1/domain/zone/${ZONE}/record`;
    const calls = stubFetch(
      routes({
        [`POST ${CA_TOKEN}`]: token("ca.token"),
        [`GET ${records}`]: ids([]),
        [`POST ${records}`]: () => jsonResponse({ id: 789 }),
        [`POST https://api.ca.ovhcloud.com/v1/domain/zone/${ZONE}/refresh`]: refreshed,
      }),
    );

    await ovh.create({ ...values(), api_region: "ca" }).addTxtRecord(FQDN, VALUE);

    expect(calls.map((c) => c.url.href)).toEqual([
      CA_TOKEN,
      `${records}?fieldType=TXT&subDomain=${SUB}`,
      records,
      `https://api.ca.ovhcloud.com/v1/domain/zone/${ZONE}/refresh`,
    ]);
  });

  it("addresses the apex with an empty subDomain", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${EU_TOKEN}`]: token("ovh.token"),
        [`GET ${RECORDS}`]: ids([]),
        [`POST ${RECORDS}`]: () => jsonResponse({ id: 1 }),
        [`POST ${REFRESH}`]: refreshed,
      }),
    );

    await ovh.create(values()).addTxtRecord(ZONE, VALUE);

    expect(calls[1]!.url.searchParams.get("subDomain")).toBe("");
    expect((calls[2]!.json as { subDomain: string }).subDomain).toBe("");
  });

  it("rejects an unknown api_region lazily, without any request", async () => {
    const calls = stubFetch(() => {
      throw new Error("unexpected fetch");
    });
    const provider = ovh.create({ ...values(), api_region: "sample" });

    for (const operation of [provider.addTxtRecord, provider.removeTxtRecord]) {
      const error = await operation.call(provider, FQDN, VALUE).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as Error).message).toBe('OVHcloud API region must be "eu" or "ca"');
    }
    expect(calls).toHaveLength(0);
  });

  it("rejects names outside the zone before any request", async () => {
    const calls = stubFetch(() => {
      throw new Error("unexpected fetch");
    });
    const provider = ovh.create(values());

    await expect(provider.addTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toThrow('is not in zone "example.com"');
    await expect(provider.removeTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reports upstream errors with the API message", async () => {
    stubFetch(routes({ [`POST ${EU_TOKEN}`]: token("ovh.token"), [`GET ${RECORDS}`]: () => jsonResponse({ message: `Invalid secret ${SECRET}` }, 403) }));

    await expect(ovh.create(values()).addTxtRecord(FQDN, VALUE)).rejects.toThrow("OVHcloud API error: Invalid secret s3cret-client");
  });

  it("fails when the zone refresh fails after a write", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${EU_TOKEN}`]: token("ovh.token"),
        [`GET ${RECORDS}`]: ids([]),
        [`POST ${RECORDS}`]: () => jsonResponse({ id: 1 }),
        [`POST ${REFRESH}`]: () => jsonResponse({ message: "Service unavailable" }, 503),
      }),
    );

    await expect(ovh.create(values()).addTxtRecord(FQDN, VALUE)).rejects.toThrow("OVHcloud API error: Service unavailable");
    expect(calls.at(-1)!.url.pathname).toBe(`/v1/domain/zone/${ZONE}/refresh`);
  });
});
