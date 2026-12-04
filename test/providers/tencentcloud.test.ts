import { afterEach, describe, expect, it, vi } from "vitest";
import { signTc3, tencentcloud } from "../../src/providers/tencentcloud";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, stubFetch, type FetchCall } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const ENDPOINT = "https://dnspod.tencentcloudapi.com/";
const FQDN = "_acme-challenge.example.com";
const NAME = "_acme-challenge";

const provider = (overrides: Record<string, string> = {}) =>
  tencentcloud.create({
    zone_name: "example.com",
    secret_id: "AKIDEXAMPLE",
    secret_key: "sk-secret",
    ...overrides,
  });

type Handler = (call: FetchCall) => Response;

const actionOf = (call: FetchCall): string => call.headers.get("x-tc-action") ?? "";

/** Dispatch stubbed calls on the `X-TC-Action` header. */
const dnspodApi =
  (table: Record<string, Handler>) =>
  (call: FetchCall): Response => {
    const action = actionOf(call);
    const handler = table[action];
    if (!handler) throw new Error(`unexpected action ${action}`);
    return handler(call);
  };

type DnsRecord = { RecordId: number; Name: string; Type: string; Value: string; Line: string };

const record = (overrides: Partial<DnsRecord> = {}): DnsRecord => ({
  RecordId: 1,
  Name: NAME,
  Type: "TXT",
  Value: "v",
  Line: "默认",
  ...overrides,
});

const listRecords = (records: DnsRecord[], total = records.length) =>
  jsonResponse({ Response: { RequestId: "req-1", RecordCountInfo: { TotalCount: total, ListCount: records.length }, RecordList: records } });

const noRecords = () =>
  jsonResponse({
    Response: { RequestId: "req-2", Error: { Code: "ResourceNotFound.NoDataOfRecord", Message: "No records found." } },
  });

describe("tencentcloud", () => {
  it("creates a signed record with Subdomain on list and SubDomain on create", async () => {
    const calls = stubFetch(
      dnspodApi({
        DescribeRecordList: () => listRecords([]),
        CreateRecord: () => jsonResponse({ Response: { RequestId: "req-3", RecordId: 12345 } }),
      }),
    );
    await provider().addTxtRecord(FQDN, "v");

    expect(calls.map(actionOf)).toEqual(["DescribeRecordList", "CreateRecord"]);
    const [read, create] = calls;
    expect(read!.method).toBe("POST");
    expect(read!.url.origin + read!.url.pathname).toBe(ENDPOINT);
    expect(read!.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(read!.headers.get("x-tc-version")).toBe("2021-03-23");
    expect(read!.headers.get("x-tc-timestamp")).toMatch(/^\d{10}$/);
    expect(read!.headers.get("authorization")).toMatch(
      /^TC3-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{4}-\d{2}-\d{2}\/dnspod\/tc3_request, SignedHeaders=content-type;host;x-tc-action, Signature=[0-9a-f]{64}$/,
    );

    expect(read!.json).toEqual({
      Domain: "example.com",
      Subdomain: NAME,
      RecordType: "TXT",
      RecordLine: "默认",
      Offset: 0,
      Limit: 100,
    });
    expect(create!.json).toEqual({
      Domain: "example.com",
      SubDomain: NAME,
      RecordType: "TXT",
      RecordLine: "默认",
      Value: "v",
      TTL: 600,
    });
  });

  it("uses @ for an apex challenge and checks ancestry first", async () => {
    const calls = stubFetch(
      dnspodApi({
        DescribeRecordList: () => listRecords([]),
        CreateRecord: () => jsonResponse({ Response: { RecordId: 1 } }),
      }),
    );
    await provider().addTxtRecord("example.com", "v");
    expect(calls[0]!.json).toMatchObject({ Subdomain: "@" });
    expect(calls[1]!.json).toMatchObject({ SubDomain: "@" });
    vi.restoreAllMocks();

    const none = stubFetch(() => {
      throw new Error("must not fetch");
    });
    await expect(provider().removeTxtRecord("_acme-challenge.example.org", "v")).rejects.toThrow(ProviderError);
    expect(none).toHaveLength(0);
  });

  it("is idempotent when the exact default-line value exists", async () => {
    const calls = stubFetch(
      dnspodApi({
        DescribeRecordList: () => listRecords([record({ Value: '"v"' })]),
        CreateRecord: () => jsonResponse({ Response: { RecordId: 1 } }),
      }),
    );
    await provider().addTxtRecord(FQDN, "v");
    expect(calls.map(actionOf)).toEqual(["DescribeRecordList"]);
  });

  it("deletes only matching numeric record ids", async () => {
    const calls = stubFetch(
      dnspodApi({
        DescribeRecordList: () =>
          listRecords([
            record({ RecordId: 11 }),
            record({ RecordId: 12, Value: "sibling" }),
            record({ RecordId: 13, Line: "电信" }),
            record({ RecordId: 14, Type: "CNAME" }),
          ]),
        DeleteRecord: () => jsonResponse({ Response: { RequestId: "req-4" } }),
      }),
    );
    await provider().removeTxtRecord(FQDN, "v");

    expect(calls.map(actionOf)).toEqual(["DescribeRecordList", "DeleteRecord"]);
    expect(calls[1]!.json).toEqual({ Domain: "example.com", RecordId: 11 });
  });

  it("treats ResourceNotFound.NoDataOfRecord as an empty list", async () => {
    const calls = stubFetch(
      dnspodApi({
        DescribeRecordList: () => noRecords(),
        CreateRecord: () => jsonResponse({ Response: { RecordId: 1 } }),
      }),
    );
    await provider().addTxtRecord(FQDN, "v");
    expect(calls.map(actionOf)).toEqual(["DescribeRecordList", "CreateRecord"]);

    const removeCalls = stubFetch(
      dnspodApi({
        DescribeRecordList: () => noRecords(),
        DeleteRecord: () => jsonResponse({ Response: {} }),
      }),
    );
    await expect(provider().removeTxtRecord(FQDN, "v")).resolves.toBeUndefined();
    expect(removeCalls.map(actionOf)).toEqual(["DescribeRecordList"]);
  });

  it("pages through a long record list within a bounded limit", async () => {
    const filler = Array.from({ length: 100 }, (_, i) => record({ RecordId: 1000 + i, Value: `other-${i}` }));
    const calls = stubFetch(
      dnspodApi({
        DescribeRecordList: (call) =>
          (call.json as { Offset: number }).Offset === 0 ? listRecords(filler, 101) : listRecords([record({ RecordId: 77 })], 101),
        DeleteRecord: () => jsonResponse({ Response: {} }),
      }),
    );
    await provider().removeTxtRecord(FQDN, "v");
    expect(calls.map(actionOf)).toEqual(["DescribeRecordList", "DescribeRecordList", "DeleteRecord"]);
    expect(calls[1]!.json).toMatchObject({ Offset: 100 });
    expect(calls[2]!.json).toEqual({ Domain: "example.com", RecordId: 77 });
  });

  it("rejects any other error reported inside a 200 response", async () => {
    stubFetch(
      dnspodApi({
        DescribeRecordList: () =>
          jsonResponse({
            Response: { RequestId: "req-5", Error: { Code: "AuthFailure.SignatureFailure", Message: "bad key sk-secret" } },
          }),
        DeleteRecord: () => jsonResponse({ Response: {} }),
      }),
    );
    await expect(provider().removeTxtRecord(FQDN, "v")).rejects.toThrow(
      "Tencent Cloud DNSPod API error: AuthFailure.SignatureFailure: bad key sk-secret",
    );
  });
});

// Expected values come from the vendor's official SDK for the same inputs (see test/providers/signing.test.ts).
const AK = "AKIDEXAMPLE";
const SK = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
const NOW = new Date("2026-12-05T01:02:03Z");

it("signTc3 matches the tencentcloud-sdk-python signer: signs content-type, host and x-tc-action", async () => {
  const body = '{"Domain":"example.com","Subdomain":"_acme-challenge.www","RecordType":"TXT"}';
  const signed = await signTc3({
    method: "POST",
    url: "https://dnspod.tencentcloudapi.com/",
    body,
    secretId: AK,
    secretKey: SK,
    service: "dnspod",
    action: "DescribeRecordList",
    version: "2021-03-23",
    now: NOW,
  });
  expect(signed).toEqual({
    url: "https://dnspod.tencentcloudapi.com/",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-TC-Action": "DescribeRecordList",
      "X-TC-Version": "2021-03-23",
      "X-TC-Timestamp": "1796432523",
      Authorization:
        "TC3-HMAC-SHA256 Credential=AKIDEXAMPLE/2026-12-05/dnspod/tc3_request, SignedHeaders=content-type;host;x-tc-action, Signature=56378c50bbdd72c7eb6020f566828808f9bc260485c00044b5bf0f83f4d94955",
    },
  });
});
