import { afterEach, describe, expect, it, vi } from "vitest";
import { desec } from "../../src/providers/desec";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const TOKEN = "desec-api-secret";
const ZONE = "example.com";
const RR = `https://desec.io/api/v1/domains/${ZONE}/rrsets`;
const provider = () => desec.create({ zone_name: ZONE, api_token: TOKEN });
const notFound = () => jsonResponse({ detail: "Not found." }, 404);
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

describe("desec", () => {
  it("creates a missing RRset with the Token scheme", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge/TXT/`]: notFound,
        [`POST ${RR}/`]: () => jsonResponse({ subname: "_acme-challenge", type: "TXT", records: ['"value-1"'] }, 201),
      }),
    );

    await provider().addTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual([
      `GET /api/v1/domains/${ZONE}/rrsets/_acme-challenge/TXT/`,
      `POST /api/v1/domains/${ZONE}/rrsets/`,
    ]);
    expect(calls[1]!.json).toEqual({ subname: "_acme-challenge", type: "TXT", ttl: 3600, records: ['"value-1"'] });
    for (const call of calls) expect(call.headers.get("authorization")).toBe(`Token ${TOKEN}`);
  });

  it("uses an empty subname for the zone apex and @ in the URL", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/@/TXT/`]: notFound,
        [`POST ${RR}/`]: () => jsonResponse({}, 201),
      }),
    );

    await provider().addTxtRecord(ZONE, "value-1");

    expect(calls[0]!.url.pathname).toBe(`/api/v1/domains/${ZONE}/rrsets/@/TXT/`);
    expect(calls[1]!.json).toEqual({ subname: "", type: "TXT", ttl: 3600, records: ['"value-1"'] });
  });

  it("merges a value into an existing set", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge/TXT/`]: () => jsonResponse({ records: ['"sibling"'] }),
        [`PATCH ${RR}/_acme-challenge/TXT/`]: () => jsonResponse({ records: ['"sibling"', '"value-1"'] }),
      }),
    );

    await provider().addTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls[1]!.json).toEqual({ records: ['"sibling"', '"value-1"'] });
  });

  it("does nothing when the value is already present", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge/TXT/`]: () => jsonResponse({ records: ['"sibling"', '"value-1"'] }),
      }),
    );

    await provider().addTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls).toHaveLength(1);
  });

  it("removes only the matching value", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge/TXT/`]: () => jsonResponse({ records: ['"sibling"', '"value-1"'] }),
        [`PATCH ${RR}/_acme-challenge/TXT/`]: () => jsonResponse({ records: ['"sibling"'] }),
      }),
    );

    await provider().removeTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls[1]!.json).toEqual({ records: ['"sibling"'] });
  });

  it("sends an empty array to delete the last value (204)", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge/TXT/`]: () => jsonResponse({ records: ['"value-1"'] }),
        [`PATCH ${RR}/_acme-challenge/TXT/`]: noContent,
      }),
    );

    await provider().removeTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls[1]!.json).toEqual({ records: [] });
  });

  it("does nothing when the value or the RRset is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RR}/_acme-challenge/TXT/`]: () => jsonResponse({ records: ['"sibling"'] }),
        [`GET ${RR}/missing/TXT/`]: notFound,
      }),
    );

    await provider().removeTxtRecord("_acme-challenge.example.com", "value-1");
    await provider().removeTxtRecord("missing.example.com", "value-1");

    expect(calls).toHaveLength(2);
  });

  it("rejects a name outside the zone without calling the API", async () => {
    const calls = stubFetch(() => jsonResponse({}));
    const p = provider();
    await expect(p.addTxtRecord("_acme-challenge.example.org", "v")).rejects.toThrow(ProviderError);
    await expect(p.removeTxtRecord("_acme-challenge.example.org", "v")).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reports the detail of an error body", async () => {
    stubFetch(() => jsonResponse({ detail: "Invalid token." }, 403));

    const error = await failure(provider().addTxtRecord("_acme-challenge.example.com", "value-1"));

    expect(error.message).toBe("deSEC API error: Invalid token.");
  });
});
