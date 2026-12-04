import { afterEach, describe, expect, it, vi } from "vitest";
import { alidns, signAcs3 } from "../../src/providers/alidns";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, stubFetch, type FetchCall } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const ENDPOINT = "https://alidns.aliyuncs.com/";
const FQDN = "_acme-challenge.example.com";
const NAME = "_acme-challenge";

const provider = (overrides: Record<string, string> = {}) =>
  alidns.create({
    zone_name: "example.com",
    access_key_id: "AKIDEXAMPLE",
    access_key_secret: "sk-secret",
    ...overrides,
  });

type Handler = (call: FetchCall) => Response;

const actionOf = (call: FetchCall): string => call.headers.get("x-acs-action") ?? "";
const params = (call: FetchCall): Record<string, string> => Object.fromEntries(call.url.searchParams);

/** Dispatch stubbed calls on the `x-acs-action` header. */
const alidnsApi =
  (table: Record<string, Handler>) =>
  (call: FetchCall): Response => {
    const action = actionOf(call);
    const handler = table[action];
    if (!handler) throw new Error(`unexpected action ${action}`);
    return handler(call);
  };

type DnsRecord = { RecordId: string; RR: string; Type: string; Value: string; Line?: string };

const record = (overrides: Partial<DnsRecord> = {}): DnsRecord => ({
  RecordId: "1",
  RR: NAME,
  Type: "TXT",
  Value: "v",
  Line: "default",
  ...overrides,
});

const describeRecords = (records: DnsRecord[], total = records.length) =>
  jsonResponse({ RequestId: "req-1", TotalCount: total, DomainRecords: { Record: records } });

const addOk = () => jsonResponse({ RequestId: "req-2", RecordId: "99" });
const deleteOk = () => jsonResponse({ RequestId: "req-3", RecordId: "99" });

describe("alidns", () => {
  it("creates a signed RPC record", async () => {
    const calls = stubFetch(
      alidnsApi({
        DescribeDomainRecords: () => describeRecords([]),
        AddDomainRecord: addOk,
      }),
    );
    await provider().addTxtRecord(FQDN, "v");

    expect(calls.map(actionOf)).toEqual(["DescribeDomainRecords", "AddDomainRecord"]);
    const [read, create] = calls;
    expect(read!.method).toBe("POST");
    expect(read!.url.origin + read!.url.pathname).toBe(ENDPOINT);
    expect(params(read!)).toEqual({
      DomainName: "example.com",
      RRKeyWord: NAME,
      TypeKeyWord: "TXT",
      PageNumber: "1",
      PageSize: "100",
    });
    expect(read!.headers.get("x-acs-version")).toBe("2015-01-09");
    expect(read!.headers.get("x-acs-content-sha256")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(read!.headers.get("authorization")).toMatch(
      /^ACS3-HMAC-SHA256 Credential=AKIDEXAMPLE,SignedHeaders=host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version,Signature=[0-9a-f]{64}$/,
    );
    expect(read!.body).toBeUndefined();

    expect(params(create!)).toEqual({
      DomainName: "example.com",
      RR: NAME,
      Type: "TXT",
      Value: "v",
      TTL: "600",
      Line: "default",
    });
  });

  it("uses @ for an apex challenge and checks ancestry first", async () => {
    const calls = stubFetch(
      alidnsApi({
        DescribeDomainRecords: () => describeRecords([]),
        AddDomainRecord: addOk,
      }),
    );
    await provider().addTxtRecord("example.com", "v");
    expect(params(calls[0]!)).toMatchObject({ RRKeyWord: "@" });
    expect(params(calls[1]!)).toMatchObject({ RR: "@" });
    expect(calls).toHaveLength(2);
    vi.restoreAllMocks();

    const none = stubFetch(() => {
      throw new Error("must not fetch");
    });
    await expect(provider().addTxtRecord("_acme-challenge.example.org", "v")).rejects.toThrow(ProviderError);
    expect(none).toHaveLength(0);
  });

  it("is idempotent for an exact default-line TXT value", async () => {
    const calls = stubFetch(
      alidnsApi({
        DescribeDomainRecords: () => describeRecords([record({ Value: '"v"' })]),
        AddDomainRecord: addOk,
      }),
    );
    await provider().addTxtRecord(FQDN, "v");
    expect(calls.map(actionOf)).toEqual(["DescribeDomainRecords"]);
  });

  it("ignores records with another value, line, type or owner", async () => {
    const others = [
      record({ RecordId: "2", Value: "sibling" }),
      record({ RecordId: "3", Line: "telecom" }),
      record({ RecordId: "4", Type: "A" }),
      record({ RecordId: "5", RR: "_acme-challenge.www" }),
    ];
    const calls = stubFetch(
      alidnsApi({
        DescribeDomainRecords: () => describeRecords(others),
        AddDomainRecord: addOk,
        DeleteDomainRecord: deleteOk,
      }),
    );
    await provider().addTxtRecord(FQDN, "v");
    expect(calls.map(actionOf)).toEqual(["DescribeDomainRecords", "AddDomainRecord"]);
  });

  it("deletes only matching record ids", async () => {
    const calls = stubFetch(
      alidnsApi({
        DescribeDomainRecords: () =>
          describeRecords([record({ RecordId: "11" }), record({ RecordId: "12", Value: "sibling" }), record({ RecordId: "13" })]),
        DeleteDomainRecord: deleteOk,
      }),
    );
    await provider().removeTxtRecord(FQDN, "v");
    expect(calls.map(actionOf)).toEqual(["DescribeDomainRecords", "DeleteDomainRecord", "DeleteDomainRecord"]);
    expect(params(calls[1]!)).toEqual({ RecordId: "11" });
    expect(params(calls[2]!)).toEqual({ RecordId: "13" });
  });

  it("treats a missing record as already removed", async () => {
    const calls = stubFetch(
      alidnsApi({
        DescribeDomainRecords: () => describeRecords([record({ Value: "sibling" })]),
        DeleteDomainRecord: deleteOk,
      }),
    );
    await provider().removeTxtRecord(FQDN, "v");
    expect(calls.map(actionOf)).toEqual(["DescribeDomainRecords"]);
  });

  it("pages through a long record list within a bounded limit", async () => {
    const filler = Array.from({ length: 100 }, (_, i) => record({ RecordId: `f${i}`, Value: `other-${i}` }));
    const calls = stubFetch(
      alidnsApi({
        DescribeDomainRecords: (call) =>
          params(call).PageNumber === "1" ? describeRecords(filler, 101) : describeRecords([record({ RecordId: "77" })], 101),
        DeleteDomainRecord: deleteOk,
      }),
    );
    await provider().removeTxtRecord(FQDN, "v");
    expect(calls.map(actionOf)).toEqual(["DescribeDomainRecords", "DescribeDomainRecords", "DeleteDomainRecord"]);
    expect(params(calls[1]!)).toMatchObject({ PageNumber: "2" });
    expect(params(calls[2]!)).toEqual({ RecordId: "77" });
  });

  it("treats a duplicate record as success", async () => {
    stubFetch(
      alidnsApi({
        DescribeDomainRecords: () => describeRecords([]),
        AddDomainRecord: () => jsonResponse({ Code: "DomainRecordDuplicate", Message: "The DNS record already exists." }, 400),
      }),
    );
    await expect(provider().addTxtRecord(FQDN, "v")).resolves.toBeUndefined();
  });

  it("reports the upstream error code and message", async () => {
    stubFetch(
      alidnsApi({
        DescribeDomainRecords: () => jsonResponse({ Code: "InvalidAccessKeyId.NotFound", Message: "bad key sk-secret" }, 404),
        AddDomainRecord: addOk,
      }),
    );
    await expect(provider().addTxtRecord(FQDN, "v")).rejects.toThrow(
      "Alibaba Cloud DNS API error: InvalidAccessKeyId.NotFound: bad key sk-secret",
    );
  });
});

// Expected values come from the vendor's official SDK for the same inputs (see test/providers/signing.test.ts).
const AK = "AKIDEXAMPLE";
const SK = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
const NOW = new Date("2026-12-05T01:02:03Z");

it("signAcs3 matches alibabacloud_openapi_util: signs host and x-acs-* headers over the RFC 3986 query", async () => {
  const query = new URLSearchParams({ DomainName: "example.com", RR: "_acme-challenge.www", Type: "TXT", Value: "a b*c~", TTL: "600" });
  const signed = await signAcs3({
    method: "POST",
    url: `https://alidns.aliyuncs.com/?${query}`,
    accessKeyId: AK,
    accessKeySecret: SK,
    action: "AddDomainRecord",
    version: "2015-01-09",
    nonce: "3156853299f313e23d1673dc12e1703d",
    now: NOW,
  });
  expect(signed.url).toBe("https://alidns.aliyuncs.com/?DomainName=example.com&RR=_acme-challenge.www&TTL=600&Type=TXT&Value=a%20b%2Ac~");
  expect(signed.headers).toEqual({
    "x-acs-action": "AddDomainRecord",
    "x-acs-version": "2015-01-09",
    "x-acs-date": "2026-12-05T01:02:03Z",
    "x-acs-signature-nonce": "3156853299f313e23d1673dc12e1703d",
    "x-acs-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    Authorization:
      "ACS3-HMAC-SHA256 Credential=AKIDEXAMPLE,SignedHeaders=host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version,Signature=ec58dec1d0662e146b365322d0d6ba93d7da9bdab8ab09a13742846debf6ae36",
  });
});
