import { afterEach, describe, expect, it, vi } from "vitest";
import { netlify } from "../../src/providers/netlify";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const TOKEN = "netlify-secret-token";
const ZONE_ID = "zone-123";
const ZONE = "example.com";
const FQDN = `_acme-challenge.www.${ZONE}`;
const VALUE = "first-value";
const OTHER = "second-value";
const API = `https://api.netlify.com/api/v1/dns_zones/${ZONE_ID}/dns_records`;

const provider = () => netlify.create({ zone_name: ZONE, zone_id: ZONE_ID, api_token: TOKEN });
const txt = (id: string, hostname: string, value: string) => ({ id, hostname, type: "TXT", value });
const noContent = () => new Response(null, { status: 204 });

describe("netlify", () => {
  it("creates a TXT record with the full hostname when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => jsonResponse([txt("rec-1", FQDN, OTHER)]),
        [`POST ${API}`]: () => jsonResponse(txt("rec-2", FQDN, VALUE), 201),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(2);
    expect(calls[1]!.json).toEqual({ hostname: FQDN, type: "TXT", value: VALUE, ttl: 300 });
    expect(calls[1]!.headers.get("Authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("does not create a record that already carries the value", async () => {
    const calls = stubFetch(routes({ [`GET ${API}`]: () => jsonResponse([txt("rec-1", FQDN, VALUE)]) }));

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("ignores managed records when adding", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => jsonResponse([{ id: "managed", hostname: ZONE, type: "NETLIFY", value: VALUE, managed: true }]),
        [`POST ${API}`]: () => jsonResponse({}, 201),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(2);
  });

  it("removes only the records that carry the value", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () =>
          jsonResponse([
            txt("rec-1", FQDN, VALUE),
            txt("rec-2", FQDN, OTHER),
            txt("rec-3", `_acme-challenge.${ZONE}`, VALUE),
            { id: "managed", hostname: FQDN, type: "NETLIFY", value: VALUE, managed: true },
          ]),
        [`DELETE ${API}/rec-1`]: noContent,
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map((call) => `${call.method} ${call.url.pathname}`)).toEqual([
      `GET /api/v1/dns_zones/${ZONE_ID}/dns_records`,
      `DELETE /api/v1/dns_zones/${ZONE_ID}/dns_records/rec-1`,
    ]);
  });

  it("does nothing when no record carries the value", async () => {
    const calls = stubFetch(routes({ [`GET ${API}`]: () => jsonResponse([txt("rec-1", FQDN, OTHER)]) }));

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("uses the zone name as hostname at the zone apex", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${API}`]: () => jsonResponse([]),
        [`POST ${API}`]: () => jsonResponse({}, 201),
      }),
    );

    await provider().addTxtRecord(ZONE, VALUE);

    expect(calls[1]!.json).toEqual({ hostname: ZONE, type: "TXT", value: VALUE, ttl: 300 });
  });

  it("rejects a name outside the configured zone without a request", async () => {
    const calls = stubFetch(() => {
      throw new Error("must not fetch");
    });

    await expect(provider().addTxtRecord("_acme-challenge.elsewhere.test", VALUE)).rejects.toThrow(ProviderError);
    await expect(provider().removeTxtRecord("_acme-challenge.elsewhere.test", VALUE)).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("passes the upstream message on", async () => {
    stubFetch(routes({ [`GET ${API}`]: () => jsonResponse({ code: 401, message: "token is invalid" }, 401) }));

    await expect(provider().removeTxtRecord(FQDN, VALUE)).rejects.toThrow("Netlify API error: token is invalid");
  });
});
