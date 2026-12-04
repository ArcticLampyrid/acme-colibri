import { afterEach, describe, expect, it, vi } from "vitest";
import { gandiv5 } from "../../src/providers/gandiv5";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const TOKEN = "gandi-pat-secret";
const ZONE = "example.com";
const BASE = `https://api.gandi.net/v5/livedns/domains/${ZONE}`;
const provider = () => gandiv5.create({ zone_name: ZONE, personal_access_token: TOKEN });
const notFound = () => jsonResponse({ message: "Not Found" }, 404);
const noContent = () => new Response(null, { status: 204 });

const failure = async (run: Promise<void>): Promise<ProviderError> => {
  try {
    await run;
  } catch (e) {
    if (e instanceof ProviderError) return e;
    throw e;
  }
  throw new Error("expected the call to fail");
};

describe("gandiv5", () => {
  it("adds a verification value when the RRset does not exist", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${BASE}/records/_acme-challenge/TXT`]: notFound,
        [`POST ${BASE}/verification/_acme-challenge/TXT`]: () => jsonResponse({ rrset_values: ['"value-1"'] }),
      }),
    );

    await provider().addTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      `GET /v5/livedns/domains/${ZONE}/records/_acme-challenge/TXT`,
      `POST /v5/livedns/domains/${ZONE}/verification/_acme-challenge/TXT`,
    ]);
    expect(calls[1]!.json).toEqual({ rrset_values: ['"value-1"'] });
    for (const call of calls) expect(call.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("adds a value without replacing existing values", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${BASE}/records/_acme-challenge/TXT`]: () => jsonResponse({ rrset_values: ['"sibling"'] }),
        [`POST ${BASE}/verification/_acme-challenge/TXT`]: () => jsonResponse({ rrset_values: ['"sibling"', '"value-1"'] }),
      }),
    );

    await provider().addTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls[1]!.json).toEqual({ rrset_values: ['"value-1"'] });
  });

  it("does nothing when the value is already present", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${BASE}/records/_acme-challenge/TXT`]: () =>
          jsonResponse({ rrset_values: ['"value-1"'], rrset_ttl: 300 }),
      }),
    );

    await provider().addTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls).toHaveLength(1);
  });

  it("removes only the matching value and keeps the set", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${BASE}/records/_acme-challenge/TXT`]: () => jsonResponse({ rrset_values: ['"sibling"', '"value-1"'] }),
        [`PATCH ${BASE}/records/_acme-challenge/TXT`]: () => jsonResponse({ rrset_values: ['"sibling"'] }),
      }),
    );

    await provider().removeTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls[1]!.json).toEqual({ remove_rrset_values: ['"value-1"'] });
  });

  it("accepts the 204 that a vanished RRset returns", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${BASE}/records/_acme-challenge/TXT`]: () => jsonResponse({ rrset_values: ['"value-1"'] }),
        [`PATCH ${BASE}/records/_acme-challenge/TXT`]: noContent,
      }),
    );

    await provider().removeTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls[1]!.json).toEqual({ remove_rrset_values: ['"value-1"'] });
  });

  it("does nothing when the value or the RRset is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${BASE}/records/_acme-challenge/TXT`]: () => jsonResponse({ rrset_values: ['"sibling"'] }),
        [`GET ${BASE}/records/missing/TXT`]: notFound,
      }),
    );

    await provider().removeTxtRecord("_acme-challenge.example.com", "value-1");
    await provider().removeTxtRecord("missing.example.com", "value-1");

    expect(calls).toHaveLength(2);
  });

  it("uses the apex marker for the zone apex", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${BASE}/records/@/TXT`]: notFound,
        [`POST ${BASE}/verification/@/TXT`]: () => jsonResponse({ rrset_values: ['"value-1"'] }),
      }),
    );

    await provider().addTxtRecord(ZONE, "value-1");

    expect(calls.map((c) => c.url.pathname)).toEqual([
      `/v5/livedns/domains/${ZONE}/records/@/TXT`,
      `/v5/livedns/domains/${ZONE}/verification/@/TXT`,
    ]);
  });

  it("rejects a name outside the zone without calling the API", async () => {
    const calls = stubFetch(() => jsonResponse({}));
    const p = provider();
    await expect(p.addTxtRecord("_acme-challenge.example.org", "v")).rejects.toThrow(ProviderError);
    await expect(p.removeTxtRecord("_acme-challenge.example.org", "v")).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reports the message of an error body", async () => {
    stubFetch(() => jsonResponse({ message: "bad token", code: 401 }, 401));

    const error = await failure(provider().addTxtRecord("_acme-challenge.example.com", "value-1"));

    expect(error.message).toBe("Gandi LiveDNS API error: bad token");
  });
});
