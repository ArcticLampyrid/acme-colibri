import { afterEach, describe, expect, it, vi } from "vitest";
import { huaweicloud, signHuaweiSdk } from "../../src/providers/huaweicloud";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

const END = "https://dns.cn-north-4.myhuaweicloud.com/v2.1/zones/zone-1/recordsets";
const ZONE = "example.com";
const FQDN = "_acme-challenge.www.example.com";
const NAME = `${FQDN}.`;
const VALUE = "token-value";
const SECRET = "s3cret-sk";
const AUTH = /^SDK-HMAC-SHA256 Access=AKIDEXAMPLE, SignedHeaders=.+, Signature=[0-9a-f]{64}$/;

afterEach(() => vi.restoreAllMocks());

const values = () => ({
  zone_name: ZONE,
  region: "cn-north-4",
  project_id: "proj-1",
  zone_id: "zone-1",
  access_key_id: "AKIDEXAMPLE",
  secret_access_key: SECRET,
});

const recordSet = (overrides: Record<string, unknown> = {}) => ({
  id: "rec-1",
  name: NAME,
  type: "TXT",
  line: "default_view",
  ttl: 120,
  records: [`"${VALUE}"`],
  ...overrides,
});

const list = (recordsets: unknown[]) => () => jsonResponse({ recordsets, metadata: { total_count: recordsets.length } });

describe("huaweicloud", () => {
  it("creates the record set on the default line with a signed request", async () => {
    const calls = stubFetch(routes({ [`GET ${END}`]: list([]), [`POST ${END}`]: () => jsonResponse({ id: "rec-1" }, 202) }));

    await huaweicloud.create(values()).addTxtRecord(FQDN, VALUE);

    const [query, create] = calls;
    expect(query!.url.origin + query!.url.pathname).toBe(END);
    expect(Object.fromEntries(query!.url.searchParams)).toEqual({ limit: "500", name: NAME, offset: "0", type: "TXT" });
    expect(query!.headers.get("x-project-id")).toBe("proj-1");
    expect(query!.headers.get("authorization")).toMatch(AUTH);

    expect(create!.json).toEqual({ name: NAME, type: "TXT", line: "default_view", ttl: 300, records: [`"${VALUE}"`] });
    expect(create!.headers.get("content-type")).toBe("application/json");
    expect(create!.headers.get("x-project-id")).toBe("proj-1");
    expect(create!.headers.get("x-sdk-date")).toMatch(/^\d{8}T\d{6}Z$/);
    expect(create!.headers.get("authorization")).toMatch(AUTH);
    expect(create!.body).toBe(JSON.stringify(create!.json));
  });

  it("merges into the existing record set, preserving siblings and TTL", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${END}`]: list([recordSet({ records: ['"sibling"'] })]),
        [`PUT ${END}/rec-1`]: () => jsonResponse({ id: "rec-1" }, 202),
      }),
    );

    await huaweicloud.create(values()).addTxtRecord(FQDN, VALUE);

    // `name` and `type` are mandatory in a v2.1 update.
    expect(calls[1]!.json).toEqual({ name: NAME, type: "TXT", ttl: 120, records: ['"sibling"', `"${VALUE}"`] });
  });

  it("does nothing when the value is already present", async () => {
    const calls = stubFetch(routes({ [`GET ${END}`]: list([recordSet()]) }));

    await huaweicloud.create(values()).addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("treats the default weight 1 as a plain set and ignores other lines and types", async () => {
    // Public record sets report `weight: 1` by default.
    const calls = stubFetch(
      routes({
        [`GET ${END}`]: list([recordSet({ weight: 1, records: ['"sibling"'] }), recordSet({ id: "other-line", line: "weighted_view" })]),
        [`PUT ${END}/rec-1`]: () => jsonResponse({ id: "rec-1" }, 202),
      }),
    );

    await huaweicloud.create(values()).addTxtRecord(FQDN, VALUE);

    // `name` and `type` are mandatory in a v2.1 update.
    expect(calls[1]!.json).toEqual({ name: NAME, type: "TXT", ttl: 120, records: ['"sibling"', `"${VALUE}"`] });
  });

  it("refuses weighted configurations (several sets for one name and line)", async () => {
    const calls = stubFetch(routes({ [`GET ${END}`]: list([recordSet({ weight: 1 }), recordSet({ id: "rec-2", weight: 3 })]) }));
    const provider = huaweicloud.create(values());
    await expect(provider.addTxtRecord(FQDN, "new")).rejects.toThrow(/weighted TXT record sets/);
    await expect(provider.removeTxtRecord(FQDN, VALUE)).rejects.toThrow(ProviderError);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("ignores other lines and other types", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${END}`]: list([
          recordSet({ id: "other-line", line: "weighted_view" }),
          recordSet({ id: "a-record", type: "A" }),
          recordSet({ id: "elsewhere", name: "other.example.com." }),
        ]),
        [`POST ${END}`]: () => jsonResponse({ id: "rec-2" }, 202),
      }),
    );

    await huaweicloud.create(values()).addTxtRecord(FQDN, VALUE);

    expect(calls[1]!.json).toEqual({ name: NAME, type: "TXT", line: "default_view", ttl: 300, records: [`"${VALUE}"`] });
  });

  it("removes only the matching value, and deletes the set when it is the last one", async () => {
    let calls = stubFetch(
      routes({ [`GET ${END}`]: list([recordSet({ records: [`"${VALUE}"`, '"sibling"'] })]), [`PUT ${END}/rec-1`]: () => jsonResponse({}, 202) }),
    );
    await huaweicloud.create(values()).removeTxtRecord(FQDN, VALUE);
    expect(calls[1]!.method).toBe("PUT");
    expect(calls[1]!.json).toEqual({ name: NAME, type: "TXT", ttl: 120, records: ['"sibling"'] });

    calls = stubFetch(routes({ [`GET ${END}`]: list([recordSet()]), [`DELETE ${END}/rec-1`]: () => jsonResponse({}, 202) }));
    await huaweicloud.create(values()).removeTxtRecord(FQDN, VALUE);
    expect(calls[1]!.method).toBe("DELETE");
  });

  it("treats a missing set or a different value as nothing to remove", async () => {
    let calls = stubFetch(routes({ [`GET ${END}`]: list([]) }));
    await huaweicloud.create(values()).removeTxtRecord(FQDN, VALUE);

    calls = stubFetch(routes({ [`GET ${END}`]: list([recordSet({ records: ['"sibling"'] })]) }));
    await huaweicloud.create(values()).removeTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(1);
  });

  it("reads every page within the bounded offset", async () => {
    const foreign = Array.from({ length: 500 }, (_, i) => recordSet({ id: `foreign-${i}`, name: "other.example.com." }));
    const calls = stubFetch(
      routes({
        [`GET ${END}`]: (call) =>
          jsonResponse({ recordsets: call.url.searchParams.get("offset") === "0" ? foreign : [recordSet({ records: ['"sibling"'] })] }),
      }),
    );

    await huaweicloud.create(values()).removeTxtRecord(FQDN, VALUE);

    expect(calls.map((c) => c.url.searchParams.get("offset"))).toEqual(["0", "500"]);
  });

  it("rejects names outside the zone before any request", async () => {
    const calls = stubFetch(() => {
      throw new Error("unexpected fetch");
    });
    const provider = huaweicloud.create(values());

    await expect(provider.addTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toThrow('is not in zone "example.com"');
    await expect(provider.removeTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reports upstream errors with the API message", async () => {
    stubFetch(routes({ [`GET ${END}`]: () => jsonResponse({ error_code: "APIGW.0301", error_msg: `Incorrect secret ${SECRET}` }, 403) }));

    await expect(huaweicloud.create(values()).addTxtRecord(FQDN, VALUE)).rejects.toThrow(
      "Huawei Cloud DNS API error: Incorrect secret s3cret-sk",
    );
  });
});

// Expected values come from the vendor's official SDK for the same inputs (see test/providers/signing.test.ts).
const AK = "AKIDEXAMPLE";
const SK = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY";
const NOW = new Date("2026-12-05T01:02:03Z");

it("signHuaweiSdk matches huaweicloudsdkcore: signs every header with a trailing-slash canonical URI", async () => {
  const base = "https://dns.cn-north-4.myhuaweicloud.com/v2.1/zones/zone1/recordsets";
  const headers = { "Content-Type": "application/json", "X-Project-Id": "proj1" };
  const huawei = { accessKeyId: AK, secretAccessKey: SK, headers, now: NOW };
  const auth = (signature: string) =>
    `SDK-HMAC-SHA256 Access=AKIDEXAMPLE, SignedHeaders=content-type;host;x-project-id;x-sdk-date, Signature=${signature}`;

  const list = await signHuaweiSdk({ ...huawei, method: "GET", url: `${base}?type=TXT&name=_acme-challenge.example.com.` });
  expect(list.url).toBe(`${base}?name=_acme-challenge.example.com.&type=TXT`);
  expect(list.headers).toEqual({
    ...headers,
    "X-Sdk-Date": "20261205T010203Z",
    Authorization: auth("617ad74ab608d7469e68c6a04a8c4265ceae1257aad1e3f8b51102852ab6aabd"),
  });

  const body = '{"name":"_acme-challenge.example.com.","type":"TXT","records":["\\"v\\""]}';
  const create = await signHuaweiSdk({ ...huawei, method: "POST", url: base, body });
  expect([create.url, create.headers.Authorization]).toEqual([base, auth("9b49c936b51a6a362db90a1e02a60252b196829c19eded3b68927e4c29e10102")]);
});
