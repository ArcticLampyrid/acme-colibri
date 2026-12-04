import { afterEach, describe, expect, it, vi } from "vitest";
import { technitium } from "../../src/providers/technitium";
import { ProviderError } from "../../src/providers/types";
import { UpstreamError } from "../../src/providers/shared/http";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const ORIGIN = "https://dns.example.test";
const ZONE = "example.com";
const TOKEN = "technitium-secret-token";
const GET_URL = `${ORIGIN}/api/zones/records/get`;
const ADD_URL = `${ORIGIN}/api/zones/records/add`;
const DELETE_URL = `${ORIGIN}/api/zones/records/delete`;
const provider = technitium.create({ api_origin: ORIGIN, api_token: TOKEN, zone_name: ZONE });

const form = (body: string | undefined) => new URLSearchParams(body ?? "");
const record = (name: string, text: string) => ({ name, type: "TXT", ttl: 300, rData: { text } });
const ok = (records: unknown[] = []) => jsonResponse({ status: "ok", response: { records } });

describe("technitium", () => {
  it("checks state with a form-encoded get and adds with overwrite=false", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${GET_URL}`]: () => ok(),
        [`POST ${ADD_URL}`]: () =>
          jsonResponse({ status: "ok", response: { addedRecord: record("_acme-challenge.www.example.com", "token-one") } }),
      }),
    );

    await provider.addTxtRecord("_acme-challenge.www.example.com", "token-one");

    expect(calls.map((call) => call.method)).toEqual(["POST", "POST"]);
    expect(calls[0]!.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]!.headers.get("content-type")).toBe("application/x-www-form-urlencoded");
    const get = form(calls[0]!.body);
    expect([get.get("domain"), get.get("zone"), get.get("type"), get.get("listZone")]).toEqual([
      "_acme-challenge.www.example.com",
      ZONE,
      "TXT",
      "false",
    ]);
    const add = form(calls[1]!.body);
    expect([add.get("domain"), add.get("zone"), add.get("type"), add.get("text"), add.get("ttl"), add.get("overwrite")]).toEqual([
      "_acme-challenge.www.example.com",
      ZONE,
      "TXT",
      "token-one",
      "300",
      "false",
    ]);
  });

  it("does not add a value that is already present", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${GET_URL}`]: () => ok([record("_acme-challenge.example.com", "token-one"), record("_acme-challenge.example.com", "sibling")]),
      }),
    );

    await provider.addTxtRecord("_acme-challenge.example.com", "token-one");

    expect(calls).toHaveLength(1);
  });

  it("matches a quoted TXT representation returned by the API", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${GET_URL}`]: () => ok([{ name: "_acme-challenge.example.com.", type: "TXT", rData: { text: '"quoted"' } }]),
      }),
    );

    await provider.addTxtRecord("_acme-challenge.example.com", "quoted");

    expect(calls).toHaveLength(1);
  });

  it("deletes only the matching value and leaves sibling values", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${GET_URL}`]: () =>
          ok([record("_acme-challenge.example.com", "keep-me"), record("_acme-challenge.example.com", "remove-me")]),
        [`POST ${DELETE_URL}`]: () => jsonResponse({ status: "ok", response: {} }),
      }),
    );

    await provider.removeTxtRecord("_acme-challenge.example.com", "remove-me");

    expect(calls.map((call) => call.method)).toEqual(["POST", "POST"]);
    const del = form(calls[1]!.body);
    expect([del.get("domain"), del.get("zone"), del.get("type"), del.get("text")]).toEqual([
      "_acme-challenge.example.com",
      ZONE,
      "TXT",
      "remove-me",
    ]);
  });

  it("is a no-op when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${GET_URL}`]: () => ok([record("_acme-challenge.example.com", "sibling")]),
      }),
    );

    await provider.removeTxtRecord("_acme-challenge.example.com", "missing");

    expect(calls).toHaveLength(1);
  });

  it("uses the zone apex owner directly", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${GET_URL}`]: () => ok(),
        [`POST ${ADD_URL}`]: () => jsonResponse({ status: "ok", response: {} }),
      }),
    );

    await provider.addTxtRecord(ZONE, "apex");

    expect(form(calls[1]!.body).get("domain")).toBe(ZONE);
  });

  it("rejects an out-of-zone owner without calling upstream", async () => {
    const calls = stubFetch(() => {
      throw new Error("create() must not fetch");
    });

    await expect(provider.addTxtRecord("www.other.test", "value")).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("treats a 2xx status:error body as a failure", async () => {
    stubFetch(() => jsonResponse({ status: "error", errorMessage: "invalid token" }));

    const error = await provider.addTxtRecord("_acme-challenge.example.com", "value").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as UpstreamError).status).toBe(200);
    expect((error as Error).message).toBe("Technitium API error: invalid token");
  });

  it("treats status invalid-token as a failure even with HTTP 200", async () => {
    stubFetch(() => jsonResponse({ status: "invalid-token", errorMessage: "token rejected" }));

    await expect(provider.addTxtRecord("_acme-challenge.example.com", "value")).rejects.toThrow(
      "Technitium API error: token rejected",
    );
  });
});

it("deletes a value stored in quoted form by its stored text", async () => {
  const fqdn = "_acme-challenge.example.com";
  const calls = stubFetch(routes({ [`POST ${GET_URL}`]: () => ok([record(fqdn, '"value"')]), [`POST ${DELETE_URL}`]: () => ok() }));

  await provider.removeTxtRecord(fqdn, "value");

  expect(calls).toHaveLength(2);
  expect(form(calls[1]!.body).get("text")).toBe('"value"');
});
