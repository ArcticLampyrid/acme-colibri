import { afterEach, describe, expect, it, vi } from "vitest";
import { godaddyv3 } from "../../src/providers/godaddyv3";
import { UpstreamError } from "../../src/providers/shared/http";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch, type FetchCall } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const TOKEN = "gd-pat-s3cret";
const ZONE = "example.com";
const FQDN = "_acme-challenge.example.com";
const VALUE = "digest-value";
const SIBLING = "sibling-value";
const COLLECTION = "https://api.godaddy.com/v3/domains/zones/example.com/dns-records";

const provider = () => godaddyv3.create({ zone_name: ZONE, personal_access_token: TOKEN });
/** The documented v3 listing: `totalPages` at the top level, omitted for an empty result. */
const page = (items: unknown[]) => jsonResponse(items.length === 0 ? { items } : { items, totalItems: items.length, totalPages: 1 });
const seen = (call: FetchCall) => `${call.method} ${call.url.origin}${call.url.pathname}`;

const record = (recordId: string, name: string, data: string) => ({ recordId, name, type: "TXT", data, ttl: 600 });

describe("godaddyv3 addTxtRecord", () => {
  it("creates a TXT record with a relative owner when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${COLLECTION}`]: () => page([]),
        [`POST ${COLLECTION}`]: () => jsonResponse({ recordId: "r1" }),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${COLLECTION}`, `POST ${COLLECTION}`]);
    expect(calls[0]!.url.searchParams.get("type")).toBe("TXT");
    expect(calls[0]!.url.searchParams.get("name")).toBe("_acme-challenge");
    expect(calls[0]!.url.searchParams.get("page")).toBe("1");
    expect(calls[0]!.url.searchParams.get("totalRequired")).toBe("true");
    expect(calls[0]!.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(calls[1]!.json).toEqual({ name: "_acme-challenge", type: "TXT", data: VALUE, ttl: 600 });
  });

  it("is idempotent for an existing value, including a quoted representation", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${COLLECTION}`]: () => page([record("r1", "_acme-challenge", `"${VALUE}"`)]),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${COLLECTION}`]);
  });

  it("treats a 409 as success only after a read confirms the value", async () => {
    const calls = stubFetch((call) => {
      if (call.method === "GET") {
        const confirmed = calls.filter((c) => c.method === "GET").length > 1;
        return page(confirmed ? [record("r1", "_acme-challenge", VALUE)] : []);
      }
      return jsonResponse({ message: "record already exists" }, 409);
    });

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map((c) => c.method)).toEqual(["GET", "POST", "GET"]);
  });

  it("reports an unconfirmed 409 as an upstream error", async () => {
    stubFetch(routes({
      [`GET ${COLLECTION}`]: () => page([]),
      [`POST ${COLLECTION}`]: () => jsonResponse({ message: "record already exists" }, 409),
    }));

    const error = await provider().addTxtRecord(FQDN, VALUE).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as UpstreamError).status).toBe(409);
  });

  it("uses @ for the zone apex and accepts the apex FQDN from reads", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${COLLECTION}`]: () => page([record("r1", ZONE, SIBLING)]),
        [`POST ${COLLECTION}`]: () => jsonResponse({ recordId: "r2" }),
      }),
    );

    await provider().addTxtRecord(ZONE, VALUE);

    expect(calls[0]!.url.searchParams.get("name")).toBe("@");
    expect(calls[1]!.json).toEqual({ name: "@", type: "TXT", data: VALUE, ttl: 600 });
  });
});

describe("godaddyv3 removeTxtRecord", () => {
  it("deletes only records carrying the value and leaves siblings untouched", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${COLLECTION}`]: () => page([record("r1", "_acme-challenge", VALUE), record("r2", "_acme-challenge", SIBLING)]),
        [`DELETE ${COLLECTION}/r1`]: () => new Response(null, { status: 204 }),
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${COLLECTION}`, `DELETE ${COLLECTION}/r1`]);
  });

  it("deletes matches found on later pages and stops at the last page", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${COLLECTION}`]: (call) =>
          jsonResponse({
            items:
              call.url.searchParams.get("page") === "1"
                ? [record("r1", "_acme-challenge", SIBLING)]
                : [record("r2", "_acme-challenge", VALUE)],
            totalItems: 2,
            totalPages: 2,
          }),
        [`DELETE ${COLLECTION}/r2`]: () => new Response(null, { status: 204 }),
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map((c) => c.url.searchParams.get("page"))).toEqual(["1", "2", null]);
    expect(calls.map(seen).at(-1)).toBe(`DELETE ${COLLECTION}/r2`);
  });

  it("is a no-op when no record carries the value", async () => {
    const calls = stubFetch(
      routes({ [`GET ${COLLECTION}`]: () => page([record("r1", "_acme-challenge", SIBLING)]) }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${COLLECTION}`]);
  });
});

describe("godaddyv3 safety", () => {
  it("rejects an out-of-zone fqdn before any request", async () => {
    const calls = stubFetch(() => {
      throw new Error("must not fetch");
    });
    const client = provider();

    await expect(client.addTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toBeInstanceOf(ProviderError);
    await expect(client.removeTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("passes the upstream message on", async () => {
    stubFetch(routes({ [`GET ${COLLECTION}`]: () => jsonResponse({ message: "invalid token" }, 403) }));

    await expect(provider().removeTxtRecord(FQDN, VALUE)).rejects.toThrow("GoDaddy API error: invalid token");
  });
});
