import { afterEach, describe, expect, it, vi } from "vitest";
import { porkbun } from "../../src/providers/porkbun";
import { UpstreamError } from "../../src/providers/shared/http";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch, type FetchCall } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const API_KEY = "pk-api-key";
const SECRET_KEY = "sk-s3cret-key";
const ZONE = "example.com";
const FQDN = "_acme-challenge.example.com";
const VALUE = "digest-value";
const SIBLING = "sibling-value";
const BASE = "https://api.porkbun.com/api/json/v3";
const LOOKUP = `${BASE}/dns/retrieveByNameType/example.com/TXT/_acme-challenge`;
const CREATE = `${BASE}/dns/create/example.com`;

const provider = () => porkbun.create({ zone_name: ZONE, api_key: API_KEY, secret_api_key: SECRET_KEY });
const credentials = { apikey: API_KEY, secretapikey: SECRET_KEY };
const success = (body: unknown = {}) => jsonResponse({ status: "SUCCESS", ...(body as object) });
const seen = (call: FetchCall) => `${call.method} ${call.url.origin}${call.url.pathname}`;
const record = (id: string, name: string, content: string) => ({ id, name, type: "TXT", content, ttl: "300" });

describe("porkbun addTxtRecord", () => {
  it("creates a TXT record with credentials and a string TTL when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${LOOKUP}`]: () => success({ records: [] }),
        [`POST ${CREATE}`]: () => success({ id: "42" }),
      }),
    );

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`POST ${LOOKUP}`, `POST ${CREATE}`]);
    expect(calls[0]!.json).toEqual(credentials);
    expect(calls[1]!.json).toEqual({ ...credentials, name: "_acme-challenge", type: "TXT", content: VALUE, ttl: "300" });
  });

  it("is idempotent for an existing value, including a quoted representation", async () => {
    const calls = stubFetch(routes({ [`POST ${LOOKUP}`]: () => success({ records: [record("42", "_acme-challenge", `"${VALUE}"`)] }) }));

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`POST ${LOOKUP}`]);
  });

  it("treats a status ERROR duplicate as success only after a read confirms the value", async () => {
    const calls = stubFetch((call) => {
      if (call.url.pathname.endsWith("/create/example.com")) {
        return jsonResponse({ status: "ERROR", message: "record already exists" });
      }
      const confirmed = calls.filter((c) => c.url.pathname.includes("retrieveByNameType")).length > 1;
      return success({ records: confirmed ? [record("42", "_acme-challenge", VALUE)] : [] });
    });

    await provider().addTxtRecord(FQDN, VALUE);

    expect(calls.map((c) => c.url.pathname)).toEqual([
      "/api/json/v3/dns/retrieveByNameType/example.com/TXT/_acme-challenge",
      "/api/json/v3/dns/create/example.com",
      "/api/json/v3/dns/retrieveByNameType/example.com/TXT/_acme-challenge",
    ]);
  });

  it("reports an unconfirmed status ERROR as an upstream error", async () => {
    stubFetch(
      routes({
        [`POST ${LOOKUP}`]: () => success({ records: [] }),
        [`POST ${CREATE}`]: () => jsonResponse({ status: "ERROR", message: "record already exists" }),
      }),
    );

    await expect(provider().addTxtRecord(FQDN, VALUE)).rejects.toThrow("Porkbun API error: record already exists");
  });

  it("uses an empty subdomain and name for the zone apex", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${BASE}/dns/retrieveByNameType/example.com/TXT`]: () => success({ records: [] }),
        [`POST ${CREATE}`]: () => success({ id: "43" }),
      }),
    );

    await provider().addTxtRecord(ZONE, VALUE);

    expect(calls[1]!.json).toEqual({ ...credentials, name: "", type: "TXT", content: VALUE, ttl: "300" });
  });
});

describe("porkbun removeTxtRecord", () => {
  it("deletes only records carrying the value and leaves siblings untouched", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${LOOKUP}`]: () => success({ records: [record("42", "_acme-challenge", VALUE), record("43", "_acme-challenge", SIBLING)] }),
        [`POST ${BASE}/dns/delete/example.com/42`]: () => success(),
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`POST ${LOOKUP}`, `POST ${BASE}/dns/delete/example.com/42`]);
    expect(calls[1]!.json).toEqual(credentials);
  });

  it("is a no-op when no record carries the value", async () => {
    const calls = stubFetch(routes({ [`POST ${LOOKUP}`]: () => success({ records: [record("43", "_acme-challenge", SIBLING)] }) }));

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toEqual([`POST ${LOOKUP}`]);
  });

  it("deletes a quoted record whose decoded value matches", async () => {
    const calls = stubFetch(
      routes({
        [`POST ${LOOKUP}`]: () => success({ records: [record("42", "_acme-challenge", `"${VALUE}"`)] }),
        [`POST ${BASE}/dns/delete/example.com/42`]: () => success(),
      }),
    );

    await provider().removeTxtRecord(FQDN, VALUE);

    expect(calls.map(seen)).toContain(`POST ${BASE}/dns/delete/example.com/42`);
  });
});

describe("porkbun safety", () => {
  it("rejects an out-of-zone fqdn before any request", async () => {
    const calls = stubFetch(() => {
      throw new Error("must not fetch");
    });
    const client = provider();

    await expect(client.addTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toBeInstanceOf(ProviderError);
    await expect(client.removeTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("passes an error body on", async () => {
    stubFetch(routes({ [`POST ${LOOKUP}`]: () => jsonResponse({ status: "ERROR", message: "bad key" }, 403) }));

    const error = await provider()
      .removeTxtRecord(FQDN, VALUE)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as Error).message).toBe("Porkbun API error: bad key");
  });
});
