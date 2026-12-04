import { afterEach, describe, expect, it, vi } from "vitest";
import { bunny } from "../../src/providers/bunny";
import { UpstreamError } from "../../src/providers/shared/http";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch, type FetchCall } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const API_KEY = "bunny-s3cret-key";
const ZONE = "example.com";
const ZONE_ID = "42";
const FQDN = "_acme-challenge.example.com";
const VALUE = "digest-value";
const SIBLING = "sibling-value";
const ZONE_URL = "https://api.bunny.net/dnszone/42";
const RECORDS = `${ZONE_URL}/records`;
const TXT = 3;

const provider = () => bunny.create({ zone_name: ZONE, zone_id: ZONE_ID, api_key: API_KEY });
const zone = (records: unknown[]) => jsonResponse({ Id: 42, Records: records });
const seen = (call: FetchCall) => `${call.method} ${call.url.origin}${call.url.pathname}`;
const record = (id: number, value: string, name = "_acme-challenge") => ({ Id: id, Type: TXT, Name: name, Value: value, Ttl: 300 });

describe("bunny addTxtRecord", () => {
  it("adds one TXT record with a numeric type when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () => zone([]),
        [`PUT ${RECORDS}`]: () => jsonResponse({ Id: 7 }, 201),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`, `PUT ${RECORDS}`]);
    expect(calls[0]!.headers.get("accesskey")).toBe(API_KEY);
    expect(calls[1]!.json).toEqual({ Type: TXT, Name: "_acme-challenge", Value: VALUE, Ttl: 300 });
  });

  it("is idempotent for an existing value, including a quoted representation", async () => {
    const calls = stubFetch(routes({ [`GET ${ZONE_URL}`]: () => zone([record(7, `"${VALUE}"`)]) }));

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`]);
  });

  it("matches a TXT record by value, not only by name and type", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () => zone([record(7, SIBLING)]),
        [`PUT ${RECORDS}`]: () => jsonResponse({ Id: 8 }, 201),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`, `PUT ${RECORDS}`]);
  });

  it("uses an empty record name for the zone apex", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () => zone([record(7, SIBLING, "")]),
        [`PUT ${RECORDS}`]: () => jsonResponse({ Id: 8 }, 201),
      }),
    );

    await provider().addTxtRecord(ZONE, VALUE);

    expect(calls[1]!.json).toEqual({ Type: TXT, Name: "", Value: VALUE, Ttl: 300 });
  });

  it("treats a rejected duplicate as success only after a read confirms the value", async () => {
    const calls = stubFetch((call) => {
      if (call.method === "GET") {
        const confirmed = calls.filter((c) => c.method === "GET").length > 1;
        return zone(confirmed ? [record(7, VALUE)] : []);
      }
      return jsonResponse({ Message: "record already exists" }, 400);
    });

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map((c) => c.method)).toEqual(["GET", "PUT", "GET"]);
  });
});

describe("bunny removeTxtRecord", () => {
  it("deletes only records carrying the value and leaves siblings untouched", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () => zone([record(7, VALUE), record(8, SIBLING)]),
        [`DELETE ${RECORDS}/7`]: () => new Response(null, { status: 204 }),
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`, `DELETE ${RECORDS}/7`]);
  });

  it("is a no-op when no record carries the value", async () => {
    const calls = stubFetch(routes({ [`GET ${ZONE_URL}`]: () => zone([record(8, SIBLING)]) }));

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`]);
  });

  it("ignores TXT records with the value at another owner", async () => {
    const calls = stubFetch(
      routes({ [`GET ${ZONE_URL}`]: () => zone([record(8, VALUE, "_acme-challenge.www.example.com")]) }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`]);
  });
});

describe("bunny safety", () => {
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
    stubFetch(routes({ [`GET ${ZONE_URL}`]: () => jsonResponse({ Message: "bad key" }, 401) }));

    const error = await provider()
      .removeTxtRecord(FQDN, VALUE)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as Error).message).toBe("bunny.net API error: bad key");
  });
});

it("fails fast on a service failure instead of re-reading or retrying", async () => {
  const calls = stubFetch(
    routes({
      [`GET ${ZONE_URL}`]: () => jsonResponse({ Records: [] }),
      [`PUT ${ZONE_URL}/records`]: () => jsonResponse({ Message: "unavailable" }, 503),
    }),
  );

  await expect(provider().addTxtRecord(FQDN, VALUE)).rejects.toThrow("bunny.net API error: unavailable");
  expect(calls.map((c) => c.method)).toEqual(["GET", "PUT"]);
});
