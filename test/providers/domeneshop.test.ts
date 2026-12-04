import { afterEach, describe, expect, it, vi } from "vitest";
import { domeneshop } from "../../src/providers/domeneshop";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const ZONE = "example.com";
const DOMAIN_ID = "12345";
const API_TOKEN = "domeneshop-token";
const API_SECRET = "domeneshop-secret";
const RECORDS_URL = `https://api.domeneshop.no/v0/domains/${DOMAIN_ID}/dns`;
const AUTH = `Basic ${btoa(`${API_TOKEN}:${API_SECRET}`)}`;
const provider = domeneshop.create({
  zone_name: ZONE,
  domain_id: DOMAIN_ID,
  api_token: API_TOKEN,
  api_secret: API_SECRET,
});

const record = (id: number, host: string, data: string, ttl = 300) => ({ id, host, type: "TXT", data, ttl });

describe("domeneshop", () => {
  it("adds a relative host and accepts an empty create response", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: () => jsonResponse([]),
        [`POST ${RECORDS_URL}`]: () => new Response(null, { status: 204 }),
      }),
    );

    await provider.addTxtRecord("_acme-challenge.www.example.com", "token-one");

    expect(calls.map((call) => call.method)).toEqual(["GET", "POST"]);
    expect(calls[0]!.headers.get("authorization")).toBe(AUTH);
    expect([calls[0]!.url.searchParams.get("host"), calls[0]!.url.searchParams.get("type")]).toEqual([
      "_acme-challenge.www",
      "TXT",
    ]);
    expect(calls[1]!.json).toEqual({
      host: "_acme-challenge.www",
      type: "TXT",
      data: "token-one",
      ttl: 300,
    });
  });

  it("does not add a value that is already present", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: () =>
          jsonResponse([record(1, "_acme-challenge", "token-one"), record(2, "_acme-challenge", "sibling")]),
      }),
    );

    await provider.addTxtRecord("_acme-challenge.example.com", "token-one");

    expect(calls).toHaveLength(1);
  });

  it("keeps an existing multiple-of-60 TTL", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: () => jsonResponse([record(1, "_acme-challenge", "keep", 3600)]),
        [`POST ${RECORDS_URL}`]: () => new Response(null, { status: 201 }),
      }),
    );

    await provider.addTxtRecord("_acme-challenge.example.com", "new");

    expect(calls[1]!.json).toMatchObject({ ttl: 3600 });
  });

  it("deletes only the matching value", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: () =>
          jsonResponse([
            record(1, "_acme-challenge", "keep-me"),
            record(2, "_acme-challenge", "remove-me"),
          ]),
        [`DELETE ${RECORDS_URL}/2`]: () => new Response(null, { status: 204 }),
      }),
    );

    await provider.removeTxtRecord("_acme-challenge.example.com", "remove-me");

    expect(calls.map((call) => call.method)).toEqual(["GET", "DELETE"]);
    expect(calls[1]!.url.pathname).toBe("/v0/domains/12345/dns/2");
  });

  it("is a no-op when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: () => jsonResponse([record(1, "_acme-challenge", "sibling")]),
      }),
    );

    await provider.removeTxtRecord("_acme-challenge.example.com", "missing");

    expect(calls).toHaveLength(1);
  });

  it("uses @ for the zone apex", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: () => jsonResponse([]),
        [`POST ${RECORDS_URL}`]: () => new Response(null, { status: 201 }),
      }),
    );

    await provider.addTxtRecord(ZONE, "apex");

    expect(calls[0]!.url.searchParams.get("host")).toBe("@");
    expect(calls[1]!.json).toMatchObject({ host: "@" });
  });

  it("rejects an out-of-zone owner without calling upstream", async () => {
    const calls = stubFetch(() => {
      throw new Error("create() must not fetch");
    });

    await expect(provider.addTxtRecord("www.other.test", "value")).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reports the message of an error body", async () => {
    stubFetch(() => jsonResponse({ message: "denied" }, 401));

    const error = await provider.addTxtRecord("_acme-challenge.example.com", "value").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).toBe("Domeneshop API error: denied");
  });
});
