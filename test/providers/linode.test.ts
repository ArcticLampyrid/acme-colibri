import { afterEach, describe, expect, it, vi } from "vitest";
import { linode } from "../../src/providers/linode";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const TOKEN = "linode-secret-token";
const DOMAIN_ID = "424242";
const ZONE = "example.com";
const FQDN = `_acme-challenge.www.${ZONE}`;
const NAME = "_acme-challenge.www";
const VALUE = "first-value";
const OTHER = "second-value";
const API = `https://api.linode.com/v4/domains/${DOMAIN_ID}/records`;

const provider = () => linode.create({ zone_name: ZONE, domain_id: DOMAIN_ID, api_token: TOKEN });
const txt = (id: number, name: string, target: string) => ({ id, type: "TXT", name, target });
const list = (...data: unknown[]) => jsonResponse({ data, pages: 1 });
const noContent = () => new Response(null, { status: 204 });

describe("linode", () => {
  it("creates a TXT record when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => list(txt(1, NAME, OTHER)),
        [`POST ${API}`]: () => jsonResponse({ id: 2 }, 200),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(2);
    expect(calls[0]!.url.searchParams.get("page")).toBe("1");
    expect(calls[0]!.headers.get("X-Filter")).toBe('{"type":"TXT"}');
    expect(calls[1]!.json).toEqual({ type: "TXT", name: NAME, target: VALUE, ttl_sec: 300 });
    expect(calls[1]!.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
    expect(calls[1]!.headers.get("X-Filter")).toBeNull();
  });

  it("does not create a record that already carries the value", async () => {
    const calls = stubFetch(routes({ [`GET ${API}`]: () => list(txt(1, NAME, VALUE)) }));

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("matches records stored with an absolute owner", async () => {
    const calls = stubFetch(routes({ [`GET ${API}`]: () => list(txt(1, FQDN, VALUE)) }));

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("removes only the records that carry the value", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => list(txt(1, NAME, VALUE), txt(2, NAME, OTHER), txt(3, "www", VALUE)),
        [`DELETE ${API}/1`]: noContent,
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map((call) => `${call.method} ${call.url.pathname}`)).toEqual([
      `GET /v4/domains/${DOMAIN_ID}/records`,
      `DELETE /v4/domains/${DOMAIN_ID}/records/1`,
    ]);
  });

  it("does nothing when no record carries the value", async () => {
    const calls = stubFetch(routes({ [`GET ${API}`]: () => list(txt(1, NAME, OTHER)) }));

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("uses the zone name for a record at the zone apex", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => list(),
        [`POST ${API}`]: () => jsonResponse({ id: 2 }, 200),
      }),
    );

    await provider().addTxtRecord(ZONE, VALUE);

    expect(calls[1]!.json).toEqual({ type: "TXT", name: ZONE, target: VALUE, ttl_sec: 300 });
  });

  it("rejects a name outside the configured zone without a request", async () => {
    const calls = stubFetch(() => {
      throw new Error("must not fetch");
    });

    await expect(provider().addTxtRecord("_acme-challenge.elsewhere.test", VALUE)).rejects.toThrow(ProviderError);
    await expect(provider().removeTxtRecord("_acme-challenge.elsewhere.test", VALUE)).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reads every page within the page limit", async () => {
    let reads = 0;
    const calls = stubFetch((call) => {
      if (call.method === "GET") {
        reads++;
        return reads === 1 ? jsonResponse({ data: [], pages: 2 }) : jsonResponse({ data: [txt(9, NAME, VALUE)], pages: 2 });
      }
      if (call.method === "DELETE" && call.url.pathname.endsWith("/records/9")) return noContent();
      throw new Error(`unexpected request ${call.method} ${call.url}`);
    });

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map((call) => call.url.searchParams.get("page"))).toEqual(["1", "2", null]);
  });

  it("passes every upstream reason on", async () => {
    stubFetch(routes({ [`GET ${API}`]: () => jsonResponse({ errors: [{ reason: "token is invalid" }, { reason: "scope missing" }] }, 401) }));

    await expect(provider().removeTxtRecord(FQDN, VALUE)).rejects.toThrow("Linode API error: token is invalid; scope missing");
  });
});

it("matches apex records, which Linode stores with an empty name", async () => {
  const apex = `_acme-challenge.${ZONE}`;
  const calls = stubFetch(routes({ [`GET ${API}`]: () => list(txt(7, "", VALUE)), [`DELETE ${API}/7`]: noContent }));
  const delegated = linode.create({ zone_name: apex, domain_id: DOMAIN_ID, api_token: TOKEN });

  await delegated.addTxtRecord(apex, VALUE);
  await delegated.removeTxtRecord(apex, VALUE);

  expect(calls.map((c) => c.method)).toEqual(["GET", "GET", "DELETE"]);
});
