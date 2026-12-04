import { afterEach, describe, expect, it, vi } from "vitest";
import { vultr } from "../../src/providers/vultr";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const KEY = "vultr-secret-key";
const ZONE = "example.com";
const FQDN = `_acme-challenge.www.${ZONE}`;
const NAME = "_acme-challenge.www";
const VALUE = "first-value";
const OTHER = "second-value";
const API = `https://api.vultr.com/v2/domains/${ZONE}/records`;

const provider = () => vultr.create({ zone_name: ZONE, api_key: KEY });
const txt = (id: string, name: string, data: string) => ({ id, type: "TXT", name, data });
const list = (...records: unknown[]) => jsonResponse({ records, meta: { links: {} } });
const noContent = () => new Response(null, { status: 204 });

describe("vultr", () => {
  it("creates a quoted TXT record when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => list(txt("rec-1", NAME, `"${OTHER}"`)),
        [`POST ${API}`]: () => jsonResponse({ record: txt("rec-2", NAME, `"${VALUE}"`) }, 201),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(2);
    expect(calls[1]!.json).toEqual({ name: NAME, type: "TXT", data: `"${VALUE}"`, ttl: 300, priority: 0 });
    expect(calls[1]!.headers.get("Authorization")).toBe(`Bearer ${KEY}`);
  });

  it("does not create a record that already carries the value", async () => {
    const calls = stubFetch(routes({ [`GET ${API}`]: () => list(txt("rec-1", NAME, `"${VALUE}"`)) }));

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("removes only the records that carry the value", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => list(txt("rec-1", NAME, `"${VALUE}"`), txt("rec-2", NAME, `"${OTHER}"`), txt("rec-3", "www", `"${VALUE}"`)),
        [`DELETE ${API}/rec-1`]: noContent,
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map((call) => `${call.method} ${call.url.pathname}`)).toEqual([
      `GET /v2/domains/${ZONE}/records`,
      `DELETE /v2/domains/${ZONE}/records/rec-1`,
    ]);
  });

  it("does nothing when no record carries the value", async () => {
    const calls = stubFetch(routes({ [`GET ${API}`]: () => list(txt("rec-1", NAME, `"${OTHER}"`)) }));

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("uses @ for a record at the zone apex", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => list(),
        [`POST ${API}`]: () => jsonResponse({}, 201),
      }),
    );

    await provider().addTxtRecord(ZONE, VALUE);

    expect(calls[1]!.json).toEqual({ name: "@", type: "TXT", data: `"${VALUE}"`, ttl: 300, priority: 0 });
  });

  it("rejects a name outside the configured zone without a request", async () => {
    const calls = stubFetch(() => {
      throw new Error("must not fetch");
    });

    await expect(provider().addTxtRecord("_acme-challenge.elsewhere.test", VALUE)).rejects.toThrow(ProviderError);
    await expect(provider().removeTxtRecord("_acme-challenge.elsewhere.test", VALUE)).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("follows meta.links.next cursors within the page limit", async () => {
    const calls = stubFetch((call) => {
      if (call.method === "GET") {
        return call.url.searchParams.get("cursor") === null
          ? jsonResponse({ records: [], meta: { links: { next: "cursor-2" } } })
          : jsonResponse({ records: [txt("rec-9", NAME, `"${VALUE}"`)], meta: { links: {} } });
      }
      if (call.method === "DELETE" && call.url.pathname.endsWith("/records/rec-9")) return noContent();
      throw new Error(`unexpected request ${call.method} ${call.url}`);
    });

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map((call) => call.url.searchParams.get("cursor"))).toEqual([null, "cursor-2", null]);
  });

  it("passes the upstream error on", async () => {
    stubFetch(routes({ [`GET ${API}`]: () => jsonResponse({ error: "invalid key" }, 401) }));

    await expect(provider().removeTxtRecord(FQDN, VALUE)).rejects.toThrow("Vultr API error: invalid key");
  });
});
