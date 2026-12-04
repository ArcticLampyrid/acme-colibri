import { afterEach, describe, expect, it, vi } from "vitest";
import { dnsimple } from "../../src/providers/dnsimple";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const TOKEN = "dnsimple-secret-token";
const ACCOUNT_ID = "1234";
const ZONE = "example.com";
const FQDN = `_acme-challenge.www.${ZONE}`;
const NAME = "_acme-challenge.www";
const VALUE = "first-value";
const OTHER = "second-value";
const API = `https://api.dnsimple.com/v2/${ACCOUNT_ID}/zones/${ZONE}/records`;

const provider = () => dnsimple.create({ zone_name: ZONE, account_id: ACCOUNT_ID, api_token: TOKEN });
const txt = (id: number, name: string, content: string) => ({ id, type: "TXT", name, content });
const list = (...data: unknown[]) => jsonResponse({ data, pagination: { total_pages: 1 } });
const noContent = () => new Response(null, { status: 204 });

describe("dnsimple", () => {
  it("creates a TXT record when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => list(txt(1, NAME, OTHER)),
        [`POST ${API}`]: () => jsonResponse({ data: txt(2, NAME, VALUE) }, 201),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(2);
    expect(calls[0]!.url.searchParams.get("name")).toBe(NAME);
    expect(calls[0]!.url.searchParams.get("type")).toBe("TXT");
    expect(calls[1]!.json).toEqual({ name: NAME, type: "TXT", content: VALUE, ttl: 300 });
    expect(calls[1]!.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("does not create a record that already carries the value, literal or serialized", async () => {
    for (const stored of [VALUE, `"${VALUE}"`]) {
      const calls = stubFetch(routes({ [`GET ${API}`]: () => list(txt(1, NAME, stored)) }));

      await provider().addTxtRecord(FQDN, VALUE);

      expect(calls, stored).toHaveLength(1);
    }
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
      `GET /v2/${ACCOUNT_ID}/zones/${ZONE}/records`,
      `DELETE /v2/${ACCOUNT_ID}/zones/${ZONE}/records/1`,
    ]);
  });

  it("does nothing when no record carries the value", async () => {
    const calls = stubFetch(routes({ [`GET ${API}`]: () => list(txt(1, NAME, OTHER)) }));

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("uses an empty relative name for a record at the zone apex", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => list(),
        [`POST ${API}`]: () => jsonResponse({}, 201),
      }),
    );

    await provider().addTxtRecord(ZONE, VALUE);

    expect(calls[0]!.url.searchParams.get("name")).toBe("");
    expect(calls[1]!.json).toEqual({ name: "", type: "TXT", content: VALUE, ttl: 300 });
  });

  it("rejects a name outside the configured zone without a request", async () => {
    const calls = stubFetch(() => {
      throw new Error("must not fetch");
    });

    await expect(provider().addTxtRecord("_acme-challenge.elsewhere.test", VALUE)).rejects.toThrow(ProviderError);
    await expect(provider().removeTxtRecord("_acme-challenge.elsewhere.test", VALUE)).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reads every pagination page within the page limit", async () => {
    const calls = stubFetch((call) => {
      if (call.method === "GET") {
        return call.url.searchParams.get("page") === "1"
          ? jsonResponse({ data: [], pagination: { total_pages: 2 } })
          : jsonResponse({ data: [txt(9, NAME, VALUE)], pagination: { total_pages: 2 } });
      }
      if (call.method === "DELETE" && call.url.pathname.endsWith("/records/9")) return noContent();
      throw new Error(`unexpected request ${call.method} ${call.url}`);
    });

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map((call) => call.url.searchParams.get("page"))).toEqual(["1", "2", null]);
  });

  it("passes the upstream message on", async () => {
    stubFetch(routes({ [`GET ${API}`]: () => jsonResponse({ message: "token is invalid" }, 401) }));

    await expect(provider().removeTxtRecord(FQDN, VALUE)).rejects.toThrow("DNSimple API error: token is invalid");
  });
});
