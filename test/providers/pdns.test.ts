import { afterEach, describe, expect, it, vi } from "vitest";
import { pdns } from "../../src/providers/pdns";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const ORIGIN = "https://pdns.example.test";
const ZONE = "example.com";
const API_KEY = "pdns-secret-key";
const ZONE_URL = `${ORIGIN}/api/v1/servers/localhost/zones/${encodeURIComponent(`${ZONE}.`)}`;
const provider = pdns.create({ api_origin: ORIGIN, api_key: API_KEY, zone_name: ZONE });

const txt = (content: string) => ({ content, disabled: false });
const noContent = () => new Response(null, { status: 204 });

describe("pdns", () => {
  it("adds a value with EXTEND and the presentation-format TXT content", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () => jsonResponse({ rrsets: [] }),
        [`PATCH ${ZONE_URL}`]: noContent,
      }),
    );

    await provider.addTxtRecord("_acme-challenge.www.example.com", "token-one");

    expect(calls.map((call) => call.method)).toEqual(["GET", "PATCH"]);
    expect(calls[0]!.url.searchParams.get("rrset_name")).toBe("_acme-challenge.www.example.com.");
    expect(calls[0]!.url.searchParams.get("rrset_type")).toBe("TXT");
    expect(calls[0]!.headers.get("x-api-key")).toBe(API_KEY);
    expect(calls[1]!.json).toEqual({
      rrsets: [
        {
          name: "_acme-challenge.www.example.com.",
          type: "TXT",
          ttl: 300,
          changetype: "EXTEND",
          records: [{ content: '"token-one"', disabled: false }],
        },
      ],
    });
  });

  it("is idempotent when the value is already present and keeps the RRset TTL", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () =>
          jsonResponse({
            rrsets: [
              {
                name: "_acme-challenge.www.example.com.",
                type: "TXT",
                ttl: 1800,
                records: [txt('"token-one"'), txt('"other"')],
              },
            ],
          }),
      }),
    );

    await provider.addTxtRecord("_acme-challenge.www.example.com", "token-one");

    expect(calls).toHaveLength(1);
  });

  it("removes only the matching value, one PRUNE per stored form", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () =>
          jsonResponse({
            rrsets: [
              {
                name: "_acme-challenge.www.example.com.",
                type: "TXT",
                ttl: 600,
                records: [txt('"keep-me"'), txt('"remove-me"'), txt('"remove-" "me"')],
              },
            ],
          }),
        [`PATCH ${ZONE_URL}`]: noContent,
      }),
    );

    await provider.removeTxtRecord("_acme-challenge.www.example.com", "remove-me");

    // PowerDNS accepts exactly one record in a PRUNE change.
    expect(calls.map((call) => call.method)).toEqual(["GET", "PATCH", "PATCH"]);
    expect(calls.slice(1).map((call) => call.json)).toEqual(
      ['"remove-me"', '"remove-" "me"'].map((content) => ({
        rrsets: [{ name: "_acme-challenge.www.example.com.", type: "TXT", ttl: 600, changetype: "PRUNE", records: [txt(content)] }],
      })),
    );
  });

  it("is a no-op when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () =>
          jsonResponse({
            rrsets: [{ name: "_acme-challenge.example.com.", type: "TXT", ttl: 300, records: [txt('"sibling"')] }],
          }),
      }),
    );

    await provider.removeTxtRecord("_acme-challenge.example.com", "missing");

    expect(calls).toHaveLength(1);
  });

  it("uses the absolute zone apex name", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${ZONE_URL}`]: () => jsonResponse({ rrsets: [] }),
        [`PATCH ${ZONE_URL}`]: noContent,
      }),
    );

    await provider.addTxtRecord(ZONE, "apex");

    expect(calls[1]!.json).toMatchObject({ rrsets: [{ name: "example.com." }] });
  });

  it("rejects an out-of-zone owner without calling upstream", async () => {
    const calls = stubFetch(() => {
      throw new Error("create() must not fetch");
    });

    await expect(provider.addTxtRecord("www.other.test", "value")).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reports the error or the errors of an error body", async () => {
    stubFetch(() => jsonResponse({ error: "denied for key" }, 403));

    const error = await provider.addTxtRecord("_acme-challenge.example.com", "value").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).toBe("PowerDNS API error: denied for key");

    stubFetch(() => jsonResponse({ errors: ["first", "second"] }, 400));

    await expect(provider.addTxtRecord("_acme-challenge.example.com", "value")).rejects.toThrow(
      "PowerDNS API error: first; second",
    );
  });

  it("defaults server_id to localhost and accepts a custom zone_id and trailing-slash origin", async () => {
    const custom = pdns.create({
      api_origin: `${ORIGIN}/`,
      api_key: "custom-key",
      zone_name: "example.org",
      server_id: "ns1",
      zone_id: "example.org.",
    });
    const url = `${ORIGIN}/api/v1/servers/ns1/zones/example.org.`;
    const calls = stubFetch(
      routes({
        [`GET ${url}`]: () => jsonResponse({ rrsets: [] }),
        [`PATCH ${url}`]: noContent,
      }),
    );

    await custom.addTxtRecord("_acme-challenge.example.org", "value");

    expect(calls).toHaveLength(2);
    expect(calls[0]!.url.pathname).toBe("/api/v1/servers/ns1/zones/example.org.");
  });
});
