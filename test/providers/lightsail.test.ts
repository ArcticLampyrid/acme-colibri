import { afterEach, describe, expect, it, vi } from "vitest";
import { lightsail } from "../../src/providers/lightsail";
import { quoteTxt } from "../../src/providers/shared/records";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, stubFetch, type FetchCall } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const ENDPOINT = "https://lightsail.us-east-1.amazonaws.com/";
const FQDN = "_acme-challenge.example.com";
const NAME = `${FQDN}.`;

const provider = (overrides: Record<string, string> = {}) =>
  lightsail.create({
    zone_name: "example.com",
    access_key_id: "AKIDEXAMPLE",
    secret_access_key: "sk-secret",
    ...overrides,
  });

type Handler = (call: FetchCall) => Response;

const actionOf = (call: FetchCall): string => (call.headers.get("x-amz-target") ?? "").replace("Lightsail_20161128.", "");

/** Dispatch stubbed calls on the `X-Amz-Target` action name. */
const lightsailApi =
  (table: Record<string, Handler>) =>
  (call: FetchCall): Response => {
    const action = actionOf(call);
    const handler = table[action];
    if (!handler) throw new Error(`unexpected action ${action}`);
    return handler(call);
  };

const domain = (entries: unknown[]) => jsonResponse({ domain: { name: "example.com", domainEntries: entries } });
const operation = (status = "Succeeded") => jsonResponse({ operation: { id: "op-1", status } });
const entry = (name: string, target: string, type = "TXT") => ({ name, type, target });

describe("lightsail", () => {
  it("creates a signed TXT entry", async () => {
    const calls = stubFetch(
      lightsailApi({
        GetDomain: () => domain([]),
        CreateDomainEntry: () => operation(),
      }),
    );
    await provider().addTxtRecord(FQDN, "v");

    expect(calls.map(actionOf)).toEqual(["GetDomain", "CreateDomainEntry"]);
    const [read, create] = calls;
    expect(read!.url.href).toBe(ENDPOINT);
    expect(read!.headers.get("content-type")).toBe("application/x-amz-json-1.1");
    expect(read!.headers.get("authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/us-east-1\/lightsail\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-target, Signature=[0-9a-f]{64}$/,
    );
    expect(read!.json).toEqual({ domainName: "example.com" });
    expect(create!.json).toEqual({ domainName: "example.com", domainEntry: { name: NAME, type: "TXT", target: quoteTxt("v") } });
  });

  it("is idempotent, tolerating an unquoted entry name and target", async () => {
    const calls = stubFetch(
      lightsailApi({
        GetDomain: () => domain([entry(FQDN, "v")]),
        CreateDomainEntry: () => operation(),
      }),
    );
    await provider().addTxtRecord(FQDN, "v");
    expect(calls.map(actionOf)).toEqual(["GetDomain"]);
  });

  it("adds a value without touching sibling TXT entries", async () => {
    const calls = stubFetch(
      lightsailApi({
        GetDomain: () => domain([entry(NAME, quoteTxt("other"))]),
        CreateDomainEntry: () => operation(),
      }),
    );
    await provider().addTxtRecord(FQDN, "v");
    expect(calls.map(actionOf)).toEqual(["GetDomain", "CreateDomainEntry"]);
    expect(calls[1]!.json).toEqual({ domainName: "example.com", domainEntry: { name: NAME, type: "TXT", target: quoteTxt("v") } });
  });

  it("deletes only entries carrying the exact value", async () => {
    const calls = stubFetch(
      lightsailApi({
        GetDomain: () =>
          domain([entry(NAME, quoteTxt("v")), entry(NAME, quoteTxt("sibling")), entry("_acme-challenge.www.example.com.", quoteTxt("v")), entry(NAME, quoteTxt("v"))]),
        DeleteDomainEntry: () => operation(),
      }),
    );
    await provider().removeTxtRecord(FQDN, "v");

    expect(calls.map(actionOf)).toEqual(["GetDomain", "DeleteDomainEntry", "DeleteDomainEntry"]);
    for (const call of calls.slice(1)) {
      expect(call.json).toEqual({ domainName: "example.com", domainEntry: { name: NAME, type: "TXT", target: quoteTxt("v") } });
    }
  });

  it("treats a missing entry as already removed", async () => {
    const calls = stubFetch(
      lightsailApi({
        GetDomain: () => domain([entry(NAME, quoteTxt("sibling")), entry(NAME, "v", "CNAME")]),
        DeleteDomainEntry: () => operation(),
      }),
    );
    await provider().removeTxtRecord(FQDN, "v");
    expect(calls.map(actionOf)).toEqual(["GetDomain"]);
  });

  it("checks ancestry before any request", async () => {
    const calls = stubFetch(() => {
      throw new Error("must not fetch");
    });
    await expect(provider().addTxtRecord("_acme-challenge.example.org", "v")).rejects.toThrow(ProviderError);
    await expect(provider().removeTxtRecord("_acme-challenge.example.org", "v")).rejects.toThrow(
      'record "_acme-challenge.example.org" is not in zone "example.com"',
    );
    expect(calls).toHaveLength(0);
  });

  it("reports a failed operation returned with HTTP 200", async () => {
    stubFetch(
      lightsailApi({
        GetDomain: () => domain([]),
        CreateDomainEntry: () =>
          jsonResponse({ operation: { id: "op-2", status: "Failed", errorCode: "InvalidInputException", errorDetails: "bad domain" } }),
      }),
    );
    await expect(provider().addTxtRecord(FQDN, "v")).rejects.toThrow(
      "Amazon Lightsail API error: InvalidInputException: bad domain",
    );
  });

  it("reports the API message of an error response", async () => {
    stubFetch(
      lightsailApi({
        GetDomain: () => jsonResponse({ __type: "UnauthorizedOperation", message: "bad key sk-secret" }, 400),
        CreateDomainEntry: () => operation(),
      }),
    );
    await expect(provider().addTxtRecord(FQDN, "v")).rejects.toThrow("Amazon Lightsail API error: bad key sk-secret");
  });
});
