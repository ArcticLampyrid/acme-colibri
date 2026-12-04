import { afterEach, describe, expect, it, vi } from "vitest";
import { luadns } from "../../src/providers/luadns";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const ZONE = "example.com";
const ZONE_ID = "42";
const EMAIL = "ops@example.com";
const API_KEY = "luadns-secret-key";
const RECORDS_URL = `https://api.luadns.com/v1/zones/${ZONE_ID}/records`;
const AUTH = `Basic ${btoa(`${EMAIL}:${API_KEY}`)}`;
const provider = luadns.create({ zone_name: ZONE, zone_id: ZONE_ID, email: EMAIL, api_key: API_KEY });

const record = (id: number, name: string, content: string, ttl = 300) => ({ id, name, type: "TXT", content, ttl });

describe("luadns", () => {
  it("adds an absolute owner with literal content", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: () => jsonResponse([]),
        [`POST ${RECORDS_URL}`]: () => jsonResponse({ id: 1 }, 201),
      }),
    );

    await provider.addTxtRecord("_acme-challenge.www.example.com", "token-one");

    expect(calls.map((call) => call.method)).toEqual(["GET", "POST"]);
    expect(calls[0]!.headers.get("authorization")).toBe(AUTH);
    expect([calls[0]!.url.searchParams.get("page"), calls[0]!.url.searchParams.get("limit")]).toEqual(["1", "100"]);
    expect(calls[1]!.json).toEqual({
      name: "_acme-challenge.www.example.com.",
      type: "TXT",
      content: "token-one",
      ttl: 300,
    });
  });

  it("does not add a value that is already present", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: () =>
          jsonResponse([
            record(1, "_acme-challenge.example.com.", "token-one"),
            record(2, "_acme-challenge.example.com.", "sibling"),
          ]),
      }),
    );

    await provider.addTxtRecord("_acme-challenge.example.com", "token-one");

    expect(calls).toHaveLength(1);
  });

  it("keeps the TTL of an existing TXT RRset when adding a sibling value", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: () => jsonResponse([record(1, "_acme-challenge.example.com.", "keep", 3600)]),
        [`POST ${RECORDS_URL}`]: () => jsonResponse({ id: 2 }, 201),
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
            record(1, "_acme-challenge.example.com.", "keep-me"),
            record(2, "_acme-challenge.example.com.", "remove-me"),
          ]),
        [`DELETE ${RECORDS_URL}/2`]: () => new Response(null, { status: 204 }),
      }),
    );

    await provider.removeTxtRecord("_acme-challenge.example.com", "remove-me");

    expect(calls.map((call) => call.method)).toEqual(["GET", "DELETE"]);
    expect(calls[1]!.url.pathname).toBe("/v1/zones/42/records/2");
  });

  it("is a no-op when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: () => jsonResponse([record(1, "_acme-challenge.example.com.", "sibling")]),
      }),
    );

    await provider.removeTxtRecord("_acme-challenge.example.com", "missing");

    expect(calls).toHaveLength(1);
  });

  it("pages through records and deletes a match beyond the first page", async () => {
    const filler = Array.from({ length: 100 }, (_, i) =>
      record(i + 1, `_acme-challenge.host${i}.example.com.`, `filler-${i}`),
    );
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: (call) =>
          jsonResponse(
            call.url.searchParams.get("page") === "1"
              ? filler
              : [record(999, "_acme-challenge.example.com.", "remove-me")],
          ),
        [`DELETE ${RECORDS_URL}/999`]: () => new Response(null, { status: 204 }),
      }),
    );

    await provider.removeTxtRecord("_acme-challenge.example.com", "remove-me");

    expect(calls.map((call) => call.method)).toEqual(["GET", "GET", "DELETE"]);
    expect(calls.map((call) => call.url.searchParams.get("page"))).toEqual(["1", "2", null]);
  });

  it("uses the absolute zone apex owner", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS_URL}`]: () => jsonResponse([]),
        [`POST ${RECORDS_URL}`]: () => jsonResponse({ id: 1 }, 201),
      }),
    );

    await provider.addTxtRecord(ZONE, "apex");

    expect(calls[1]!.json).toMatchObject({ name: "example.com." });
  });

  it("rejects an out-of-zone owner without calling upstream", async () => {
    const calls = stubFetch(() => {
      throw new Error("create() must not fetch");
    });

    await expect(provider.addTxtRecord("www.other.test", "value")).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reports the message of an error body", async () => {
    stubFetch(() => jsonResponse({ message: "bad key" }, 401));

    const error = await provider.addTxtRecord("_acme-challenge.example.com", "value").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).toBe("LuaDNS API error: bad key");
  });
});
