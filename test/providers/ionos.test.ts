import { afterEach, describe, expect, it, vi } from "vitest";
import { ionos } from "../../src/providers/ionos";
import { UpstreamError } from "../../src/providers/shared/http";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch, type FetchCall } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const API_KEY = "ionos-prefix.s3cret";
const ZONE = "example.com";
const ZONE_ID = "zone-1";
const FQDN = "_acme-challenge.example.com";
const VALUE = "digest-value";
const SIBLING = "sibling-value";
const ZONE_URL = "https://api.hosting.ionos.com/dns/v1/zones/zone-1";
const RECORDS = `${ZONE_URL}/records`;

const provider = () => ionos.create({ zone_name: ZONE, zone_id: ZONE_ID, api_key: API_KEY });
const zone = (records: unknown[]) => jsonResponse({ id: ZONE_ID, name: ZONE, records });
const seen = (call: FetchCall) => `${call.method} ${call.url.origin}${call.url.pathname}`;
const record = (id: string, content: string, name = FQDN, disabled = false) => ({ id, name, type: "TXT", content, ttl: 300, disabled });

describe("ionos addTxtRecord", () => {
  it("creates one TXT record in an array body when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () => zone([]),
        [`POST ${RECORDS}`]: () => jsonResponse([{ id: "rec-1" }]),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`, `POST ${RECORDS}`]);
    expect(calls[0]!.url.searchParams.get("recordName")).toBe(FQDN);
    expect(calls[0]!.url.searchParams.get("recordType")).toBe("TXT");
    expect(calls[0]!.headers.get("x-api-key")).toBe(API_KEY);
    expect(calls[1]!.json).toEqual([{ name: FQDN, type: "TXT", content: VALUE, ttl: 300, disabled: false }]);
  });

  it("is idempotent for an existing value, including quoted content", async () => {
    const calls = stubFetch(routes({ [`GET ${ZONE_URL}`]: () => zone([record("rec-1", `"${VALUE}"`)]) }));

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`]);
  });

  it("does not treat a disabled record with the value as present", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () => zone([record("rec-1", VALUE, FQDN, true)]),
        [`POST ${RECORDS}`]: () => jsonResponse([{ id: "rec-2" }]),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`, `POST ${RECORDS}`]);
  });

  it("treats a 409 as success only after a read confirms the value", async () => {
    const calls = stubFetch((call) => {
      if (call.method === "GET") {
        const confirmed = calls.filter((c) => c.method === "GET").length > 1;
        return zone(confirmed ? [record("rec-1", VALUE)] : []);
      }
      return jsonResponse({ message: "record already exists" }, 409);
    });

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map((c) => c.method)).toEqual(["GET", "POST", "GET"]);
  });

  it("sends the fully qualified zone name at the apex", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () => zone([record("rec-1", SIBLING, ZONE)]),
        [`POST ${RECORDS}`]: () => jsonResponse([{ id: "rec-2" }]),
      }),
    );

    await provider().addTxtRecord(ZONE, VALUE);

    expect(calls[0]!.url.searchParams.get("recordName")).toBe(ZONE);
    expect(calls[1]!.json).toEqual([{ name: ZONE, type: "TXT", content: VALUE, ttl: 300, disabled: false }]);
  });
});

describe("ionos removeTxtRecord", () => {
  it("deletes only records carrying the value and leaves siblings untouched", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () => zone([record("rec-1", VALUE), record("rec-2", SIBLING)]),
        [`DELETE ${RECORDS}/rec-1`]: () => new Response(null, { status: 204 }),
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`, `DELETE ${RECORDS}/rec-1`]);
  });

  it("is a no-op when no record carries the value", async () => {
    const calls = stubFetch(routes({ [`GET ${ZONE_URL}`]: () => zone([record("rec-2", SIBLING)]) }));

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`]);
  });

  it("ignores records at another owner returned by a broad read", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () => zone([record("rec-2", VALUE, "_acme-challenge.www.example.com")]),
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${ZONE_URL}`]);
  });
});

describe("ionos safety", () => {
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
    stubFetch(routes({ [`GET ${ZONE_URL}`]: () => jsonResponse({ message: "invalid key" }, 401) }));

    const error = await provider()
      .removeTxtRecord(FQDN, VALUE)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as Error).message).toBe("IONOS API error: invalid key");
  });
});
