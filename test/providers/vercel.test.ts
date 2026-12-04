import { afterEach, describe, expect, it, vi } from "vitest";
import { vercel } from "../../src/providers/vercel";
import { UpstreamError } from "../../src/providers/shared/http";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch, type FetchCall } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const TOKEN = "vercel-s3cret-token";
const TEAM = "team_abc";
const ZONE = "example.com";
const FQDN = "_acme-challenge.example.com";
const VALUE = "digest-value";
const SIBLING = "sibling-value";
const LIST = "https://api.vercel.com/v5/domains/example.com/records";
const CREATE = "https://api.vercel.com/v2/domains/example.com/records";

const provider = (values: Record<string, string> = {}) =>
  vercel.create({ zone_name: ZONE, api_token: TOKEN, ...values });
const seen = (call: FetchCall) => `${call.method} ${call.url.origin}${call.url.pathname}`;
const record = (id: string, value: string, name = "_acme-challenge") => ({ id, name, type: "TXT", value, ttl: 300 });

describe("vercel addTxtRecord", () => {
  it("lists with v5, then creates with v2 when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${LIST}`]: () => jsonResponse({ records: [], pagination: { count: 0 } }),
        [`POST ${CREATE}`]: () => jsonResponse({ uid: "rec_1" }),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${LIST}`, `POST ${CREATE}`]);
    expect(calls[0]!.url.searchParams.get("limit")).toBe("100");
    expect(calls[0]!.url.searchParams.get("teamId")).toBeNull();
    expect(calls[0]!.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(calls[1]!.json).toEqual({ name: "_acme-challenge", type: "TXT", value: VALUE, ttl: 300 });
  });

  it("is idempotent for an existing value, including a quoted representation", async () => {
    const calls = stubFetch(
      routes({ [`GET ${LIST}`]: () => jsonResponse({ records: [record("rec_1", `"${VALUE}"`)] }) }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${LIST}`]);
  });

  it("follows pagination.next with the until cursor", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${LIST}`]: (call) =>
          jsonResponse(
            call.url.searchParams.get("until") === null
              ? { records: [record("rec_1", SIBLING)], pagination: { count: 1, next: "cursor-2" } }
              : { records: [record("rec_2", VALUE)], pagination: { count: 1 } },
          ),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${LIST}`, `GET ${LIST}`]);
    expect(calls[0]!.url.searchParams.get("until")).toBeNull();
    expect(calls[1]!.url.searchParams.get("until")).toBe("cursor-2");
  });

  it("adds teamId to every request when team_id is configured", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${LIST}`]: () => jsonResponse({ records: [record("rec_1", VALUE)] }),
        [`DELETE ${CREATE}/rec_1`]: () => new Response(null, { status: 204 }),
      }),
    );
    const client = provider({ team_id: TEAM });

    await client.addTxtRecord(FQDN, VALUE);
    await client.removeTxtRecord(FQDN, VALUE);

    expect(calls.map((c) => c.url.searchParams.get("teamId"))).toEqual([TEAM, TEAM, TEAM]);
    expect(calls.map(seen).at(-1)).toBe(`DELETE ${CREATE}/rec_1`);
  });

  it("sends an empty name for the zone apex", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${LIST}`]: () => jsonResponse({ records: [record("rec_1", SIBLING, "")] }),
        [`POST ${CREATE}`]: () => jsonResponse({ uid: "rec_2" }),
      }),
    );

    await provider().addTxtRecord(ZONE, VALUE);

    expect(calls[1]!.json).toEqual({ name: "", type: "TXT", value: VALUE, ttl: 300 });
  });

  it("treats a 409 as success only after a read confirms the value", async () => {
    const calls = stubFetch((call) => {
      if (call.method === "GET") {
        const confirmed = calls.filter((c) => c.method === "GET").length > 1;
        return jsonResponse({ records: confirmed ? [record("rec_1", VALUE)] : [] });
      }
      return jsonResponse({ error: { code: "conflict", message: "record already exists" } }, 409);
    });

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map((c) => c.method)).toEqual(["GET", "POST", "GET"]);
  });
});

describe("vercel removeTxtRecord", () => {
  it("deletes only records carrying the value and leaves siblings untouched", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${LIST}`]: () =>
          jsonResponse({ records: [record("rec_1", VALUE), record("rec_2", SIBLING)] }),
        [`DELETE ${CREATE}/rec_1`]: () => new Response(null, { status: 204 }),
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${LIST}`, `DELETE ${CREATE}/rec_1`]);
  });

  it("is a no-op when no record carries the value", async () => {
    const calls = stubFetch(
      routes({ [`GET ${LIST}`]: () => jsonResponse({ records: [record("rec_2", SIBLING)] }) }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`GET ${LIST}`]);
  });
});

describe("vercel safety", () => {
  it("rejects an out-of-zone fqdn before any request", async () => {
    const calls = stubFetch(() => {
      throw new Error("must not fetch");
    });
    const client = provider();

    await expect(client.addTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toBeInstanceOf(ProviderError);
    await expect(client.removeTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("treats an error object in a 2xx body as a failure", async () => {
    stubFetch(routes({ [`GET ${LIST}`]: () => jsonResponse({ error: { code: "forbidden", message: "invalid token" } }) }));

    const error = await provider()
      .removeTxtRecord(FQDN, VALUE)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as UpstreamError).status).toBe(200);
    expect((error as Error).message).toBe("Vercel API error: invalid token");

    stubFetch(
      routes({
        [`GET ${LIST}`]: () => jsonResponse({ records: [] }),
        [`POST ${CREATE}`]: () => jsonResponse({ error: { code: "forbidden", message: "not allowed" } }),
      }),
    );
    await expect(provider().addTxtRecord(FQDN, VALUE)).rejects.toThrow("Vercel API error: not allowed");
  });
});
