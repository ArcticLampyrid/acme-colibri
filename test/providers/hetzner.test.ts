import { afterEach, describe, expect, it, vi } from "vitest";
import { hetzner } from "../../src/providers/hetzner";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const TOKEN = "hetzner-secret-token";
const ZONE = "example.com";
const RR = `https://api.hetzner.cloud/v1/zones/${ZONE}/rrsets`;
const provider = () => hetzner.create({ zone_name: ZONE, api_token: TOKEN });
const notFound = () => jsonResponse({ error: { code: "not_found", message: "RRSet not found" } }, 404);
const done = () => jsonResponse({ action: { id: 1, status: "success" } });

const failure = async (run: Promise<void>): Promise<ProviderError> => {
  try {
    await run;
  } catch (e) {
    if (e instanceof ProviderError) return e;
    throw e;
  }
  throw new Error("expected the call to fail");
};

describe("hetzner", () => {
  it("creates a missing RRset with a TTL and waits for the action", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge.www/TXT`]: notFound,
        [`POST ${RR}/_acme-challenge.www/TXT/actions/add_records`]: () => jsonResponse({ action: { id: 7, status: "running" } }),
        "GET https://api.hetzner.cloud/v1/actions/7": done,
      }),
    );

    await provider().addTxtRecord("_acme-challenge.www.example.com", "value-1");

    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      "GET /v1/zones/example.com/rrsets/_acme-challenge.www/TXT",
      "POST /v1/zones/example.com/rrsets/_acme-challenge.www/TXT/actions/add_records",
      "GET /v1/actions/7",
    ]);
    expect(calls[1]!.json).toEqual({ records: [{ value: '"value-1"' }], ttl: 300 });
    for (const call of calls) expect(call.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("adds a value to an existing RRset without touching its TTL or siblings", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge/TXT`]: () => jsonResponse({ rrset: { records: [{ value: '"sibling"' }] } }),
        [`POST ${RR}/_acme-challenge/TXT/actions/add_records`]: done,
      }),
    );

    await provider().addTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls).toHaveLength(2);
    expect(calls[1]!.json).toEqual({ records: [{ value: '"value-1"' }] });
  });

  it("does nothing when the value is already present", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge/TXT`]: () => jsonResponse({ rrset: { records: [{ value: '"other"' }, { value: '"value-1"' }] } }),
      }),
    );

    await provider().addTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls).toHaveLength(1);
  });

  it("removes only the matching value", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge/TXT`]: () =>
          jsonResponse({ rrset: { records: [{ value: '"sibling"' }, { value: '"value-1"' }] } }),
        [`POST ${RR}/_acme-challenge/TXT/actions/remove_records`]: done,
      }),
    );

    await provider().removeTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls).toHaveLength(2);
    expect(calls[1]!.json).toEqual({ records: [{ value: '"value-1"' }] });
  });

  it("does nothing when the value or the RRset is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge/TXT`]: () => jsonResponse({ rrset: { records: [{ value: '"sibling"' }] } }),
        [`GET ${RR}/missing/TXT`]: notFound,
      }),
    );

    await provider().removeTxtRecord("_acme-challenge.example.com", "value-1");
    await provider().removeTxtRecord("missing.example.com", "value-1");

    expect(calls).toHaveLength(2);
  });

  it("uses the apex marker for the zone apex", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/@/TXT`]: notFound,
        [`POST ${RR}/@/TXT/actions/add_records`]: done,
      }),
    );

    await provider().addTxtRecord(ZONE, "value-1");

    expect(calls.map((c) => c.url.pathname)).toEqual([
      "/v1/zones/example.com/rrsets/@/TXT",
      "/v1/zones/example.com/rrsets/@/TXT/actions/add_records",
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
    stubFetch(() => jsonResponse({ error: { code: "unauthorized", message: "invalid token" } }, 401));

    const error = await failure(provider().addTxtRecord("_acme-challenge.example.com", "value-1"));

    expect(error.message).toBe("Hetzner Cloud API error: invalid token");
  });

  it("reports a failed action in a 2xx body as an API error", async () => {
    stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge/TXT`]: notFound,
        [`POST ${RR}/_acme-challenge/TXT/actions/add_records`]: () =>
          jsonResponse({ action: { id: 9, status: "error", error: { code: "conflict", message: "value exists" } } }),
      }),
    );

    await expect(provider().addTxtRecord("_acme-challenge.example.com", "value-1")).rejects.toThrow(
      "Hetzner Cloud API error: conflict: value exists",
    );
  });
});
