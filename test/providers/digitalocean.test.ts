import { afterEach, describe, expect, it, vi } from "vitest";
import { digitalocean } from "../../src/providers/digitalocean";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const TOKEN = "do-secret-token";
const ZONE = "example.com";
const FQDN = `_acme-challenge.www.${ZONE}`;
const NAME = "_acme-challenge.www";
const VALUE = "first-value";
const OTHER = "second-value";
const API = `https://api.digitalocean.com/v2/domains/${ZONE}/records`;

const provider = () => digitalocean.create({ zone_name: ZONE, api_token: TOKEN });
const txt = (id: number, name: string, data: string) => ({ id, type: "TXT", name, data });
const list = (...domain_records: unknown[]) => jsonResponse({ domain_records });
const noContent = () => new Response(null, { status: 204 });

describe("digitalocean", () => {
  it("creates a TXT record when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => list(txt(1, NAME, OTHER)),
        [`POST ${API}`]: () => jsonResponse({ domain_record: txt(2, NAME, VALUE) }, 201),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(2);
    expect(calls[0]!.url.searchParams.get("type")).toBe("TXT");
    expect(calls[0]!.url.searchParams.get("name")).toBe(FQDN);
    expect(calls[1]!.json).toEqual({ type: "TXT", name: NAME, data: VALUE, ttl: 300 });
    expect(calls[1]!.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("does not create a record that already carries the value", async () => {
    const calls = stubFetch(routes({ [`GET ${API}`]: () => list(txt(1, NAME, VALUE)) }));

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("removes only the records that carry the value", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () =>
          list(
            txt(1, NAME, VALUE),
            txt(2, NAME, OTHER),
            { id: 3, type: "A", name: NAME, data: VALUE },
            txt(4, "www", VALUE),
          ),
        [`DELETE ${API}/1`]: noContent,
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map((call) => `${call.method} ${call.url.pathname}`)).toEqual([
      `GET /v2/domains/${ZONE}/records`,
      `DELETE /v2/domains/${ZONE}/records/1`,
    ]);
  });

  it("does nothing when no record carries the value", async () => {
    const calls = stubFetch(routes({ [`GET ${API}`]: () => list(txt(1, NAME, OTHER)) }));

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("uses @ for a record at the zone apex", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => list(txt(1, "@", OTHER)),
        [`POST ${API}`]: () => jsonResponse({}, 201),
      }),
    );

    await provider().addTxtRecord(ZONE, VALUE);

    expect(calls[0]!.url.searchParams.get("name")).toBe(ZONE);
    expect(calls[1]!.json).toEqual({ type: "TXT", name: "@", data: VALUE, ttl: 300 });
  });

  it("rejects a name outside the configured zone without a request", async () => {
    const calls = stubFetch(() => {
      throw new Error("must not fetch");
    });

    await expect(provider().addTxtRecord("_acme-challenge.elsewhere.test", VALUE)).rejects.toThrow(ProviderError);
    await expect(provider().removeTxtRecord("_acme-challenge.elsewhere.test", VALUE)).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("follows links.pages.next within the page limit", async () => {
    const calls = stubFetch((call) => {
      if (call.method === "GET" && call.url.pathname === `/v2/domains/${ZONE}/records`) {
        if (call.url.searchParams.get("page") === "2") return list(txt(7, NAME, VALUE));
        return jsonResponse({ domain_records: [], links: { pages: { next: `${call.url.href}&page=2` } } });
      }
      if (call.method === "DELETE" && call.url.pathname.endsWith("/records/7")) return noContent();
      throw new Error(`unexpected request ${call.method} ${call.url}`);
    });

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map((call) => call.method)).toEqual(["GET", "GET", "DELETE"]);
  });

  it("passes the upstream message on", async () => {
    stubFetch(routes({ [`GET ${API}`]: () => jsonResponse({ id: "unauthorized", message: "token is invalid" }, 401) }));

    await expect(provider().removeTxtRecord(FQDN, VALUE)).rejects.toThrow("DigitalOcean API error: token is invalid");
  });
});
