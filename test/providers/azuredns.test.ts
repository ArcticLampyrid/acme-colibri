import { afterEach, describe, expect, it, vi } from "vitest";
import { azuredns } from "../../src/providers/azuredns";
import { clearTokenCache } from "../../src/providers/shared/oauth";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch, type FetchCall } from "../helpers";

const TOKEN = "POST https://login.microsoftonline.com/tenant-1/oauth2/v2.0/token";
const ZONE = "example.com";
const FQDN = "_acme-challenge.www.example.com";
const RECORDS = "https://management.azure.com/subscriptions/sub-1/resourceGroups/rg-1/providers/Microsoft.Network/dnsZones/example.com/TXT";
const RECORD = `${RECORDS}/_acme-challenge.www`;
const VALUE = "token-value";
const SECRET = "s3cret-client";

afterEach(() => {
  vi.restoreAllMocks();
  clearTokenCache();
});

const values = () => ({
  zone_name: ZONE,
  tenant_id: "tenant-1",
  client_id: "client-1",
  client_secret: SECRET,
  subscription_id: "sub-1",
  resource_group: "rg-1",
});

const token = () => jsonResponse({ access_token: "arm.token", expires_in: 3600 });
const notFound = () => jsonResponse({ error: { code: "NotFound", message: "The resource was not found" } }, 404);
const recordSet = (entries: { value: string[] }[], etag = "etag-1") => ({
  name: "_acme-challenge.www",
  type: "Microsoft.Network/dnsZones/TXT",
  etag,
  properties: { metadata: { owner: "dns" }, TTL: 120, TXTRecords: entries },
});
const puts = (calls: FetchCall[]) => calls.filter((c) => c.method === "PUT");

describe("azuredns", () => {
  it("creates the record set with If-None-Match: *", async () => {
    const calls = stubFetch(routes({ [TOKEN]: token, [`GET ${RECORD}`]: notFound, [`PUT ${RECORD}`]: () => jsonResponse({}, 201) }));

    await azuredns.create(values()).addTxtRecord(FQDN, VALUE);

    expect(Object.fromEntries(new URLSearchParams(calls[0]!.body))).toEqual({
      grant_type: "client_credentials",
      client_id: "client-1",
      client_secret: SECRET,
      scope: "https://management.azure.com/.default",
    });
    const put = calls[2]!;
    expect(put.url.href).toBe(`${RECORD}?api-version=2018-05-01`);
    expect([put.headers.get("authorization"), put.headers.get("if-none-match"), put.headers.get("if-match")]).toEqual([
      "Bearer arm.token",
      "*",
      null,
    ]);
    expect(put.json).toEqual({ properties: { TTL: 300, TXTRecords: [{ value: [VALUE] }] } });
  });

  it("merges into the existing set, preserving TTL, metadata and siblings", async () => {
    const calls = stubFetch(
      routes({ [TOKEN]: token, [`GET ${RECORD}`]: () => jsonResponse(recordSet([{ value: ["sibling"] }])), [`PUT ${RECORD}`]: () => jsonResponse({}) }),
    );

    await azuredns.create(values()).addTxtRecord(FQDN, VALUE);

    expect(puts(calls)[0]!.headers.get("if-match")).toBe("etag-1");
    expect(puts(calls)[0]!.json).toEqual({
      properties: { metadata: { owner: "dns" }, TTL: 120, TXTRecords: [{ value: ["sibling"] }, { value: [VALUE] }] },
    });
  });

  it("compares the concatenation of an entry's chunks and skips an existing value", async () => {
    const chunks = { value: [VALUE.slice(0, 5), VALUE.slice(5)] };
    let calls = stubFetch(routes({ [TOKEN]: token, [`GET ${RECORD}`]: () => jsonResponse(recordSet([chunks])) }));
    await azuredns.create(values()).addTxtRecord(FQDN, VALUE);
    expect(puts(calls)).toHaveLength(0);

    // A long value is sent as chunks, and is recognized when read back.
    const long = "x".repeat(300);
    clearTokenCache();
    calls = stubFetch(routes({ [TOKEN]: token, [`GET ${RECORD}`]: notFound, [`PUT ${RECORD}`]: () => jsonResponse({}, 201) }));
    await azuredns.create(values()).addTxtRecord(FQDN, long);
    expect((puts(calls)[0]!.json as { properties: { TXTRecords: { value: string[] }[] } }).properties.TXTRecords).toEqual([
      { value: [long.slice(0, 255), long.slice(255)] },
    ]);
  });

  it("removes only the matching value, and deletes the set with If-Match when it is the last one", async () => {
    let calls = stubFetch(
      routes({
        [TOKEN]: token,
        [`GET ${RECORD}`]: () => jsonResponse(recordSet([{ value: ["sibling"] }, { value: [VALUE] }])),
        [`PUT ${RECORD}`]: () => jsonResponse({}),
      }),
    );
    await azuredns.create(values()).removeTxtRecord(FQDN, VALUE);
    expect(puts(calls)[0]!.json).toEqual({ properties: { metadata: { owner: "dns" }, TTL: 120, TXTRecords: [{ value: ["sibling"] }] } });

    clearTokenCache();
    calls = stubFetch(
      routes({ [TOKEN]: token, [`GET ${RECORD}`]: () => jsonResponse(recordSet([{ value: [VALUE] }])), [`DELETE ${RECORD}`]: () => new Response(null, { status: 200 }) }),
    );
    await azuredns.create(values()).removeTxtRecord(FQDN, VALUE);
    const deletes = calls.filter((c) => c.method === "DELETE");
    expect(deletes.map((c) => c.headers.get("if-match"))).toEqual(["etag-1"]);
  });

  it("treats a missing set or a different value as nothing to remove", async () => {
    let calls = stubFetch(routes({ [TOKEN]: token, [`GET ${RECORD}`]: notFound }));
    await azuredns.create(values()).removeTxtRecord(FQDN, VALUE);
    expect(calls).toHaveLength(2);

    clearTokenCache();
    calls = stubFetch(routes({ [TOKEN]: token, [`GET ${RECORD}`]: () => jsonResponse(recordSet([{ value: ["sibling"] }])) }));
    await azuredns.create(values()).removeTxtRecord(FQDN, VALUE);
    expect(calls).toHaveLength(2);
  });

  it("retries from a fresh read after a 412", async () => {
    let reads = 0;
    let writes = 0;
    const calls = stubFetch(
      routes({
        [TOKEN]: token,
        [`GET ${RECORD}`]: () => jsonResponse(recordSet([{ value: ["sibling"] }], `etag-${++reads}`)),
        [`PUT ${RECORD}`]: () => (++writes === 1 ? jsonResponse({ error: { code: "PreconditionFailed", message: "etag mismatch" } }, 412) : jsonResponse({})),
      }),
    );

    await azuredns.create(values()).addTxtRecord(FQDN, VALUE);

    expect(puts(calls).map((c) => c.headers.get("if-match"))).toEqual(["etag-1", "etag-2"]);
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(2);
  });

  it("gives up after three conflicting attempts", async () => {
    const calls = stubFetch(
      routes({
        [TOKEN]: token,
        [`GET ${RECORD}`]: () => jsonResponse(recordSet([{ value: ["sibling"] }])),
        [`PUT ${RECORD}`]: () => jsonResponse({ error: { code: "PreconditionFailed", message: "etag mismatch" } }, 412),
      }),
    );

    await expect(azuredns.create(values()).addTxtRecord(FQDN, VALUE)).rejects.toThrow("Azure DNS API error: PreconditionFailed: etag mismatch");
    expect(puts(calls)).toHaveLength(3);
  });

  it("treats a 404 on delete as already removed", async () => {
    const calls = stubFetch(
      routes({ [TOKEN]: token, [`GET ${RECORD}`]: () => jsonResponse(recordSet([{ value: [VALUE] }])), [`DELETE ${RECORD}`]: () => jsonResponse({}, 404) }),
    );

    await expect(azuredns.create(values()).removeTxtRecord(FQDN, VALUE)).resolves.toBeUndefined();
    expect(calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
  });

  it("addresses the apex record set as @", async () => {
    const apex = `${RECORDS}/@`;
    const calls = stubFetch(routes({ [TOKEN]: token, [`GET ${apex}`]: notFound, [`PUT ${apex}`]: () => jsonResponse({}, 201) }));

    await azuredns.create(values()).addTxtRecord(ZONE, VALUE);

    expect(puts(calls)[0]!.url.pathname).toBe("/subscriptions/sub-1/resourceGroups/rg-1/providers/Microsoft.Network/dnsZones/example.com/TXT/@");
  });

  it("rejects names outside the zone before any request", async () => {
    const calls = stubFetch(() => {
      throw new Error("unexpected fetch");
    });
    const provider = azuredns.create(values());

    await expect(provider.addTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toThrow('is not in zone "example.com"');
    await expect(provider.removeTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reports upstream errors with the ARM message, from the API and from the token endpoint", async () => {
    stubFetch(
      routes({
        [TOKEN]: token,
        [`GET ${RECORD}`]: () => jsonResponse(recordSet([{ value: ["sibling"] }])),
        [`PUT ${RECORD}`]: () => jsonResponse({ error: { code: "BadRequest", message: `Invalid secret ${SECRET}` } }, 400),
      }),
    );

    await expect(azuredns.create(values()).addTxtRecord(FQDN, VALUE)).rejects.toThrow(
      "Azure DNS API error: BadRequest: Invalid secret s3cret-client",
    );

    // A refused token request is reported by the same upstream client.
    clearTokenCache();
    stubFetch(routes({ [TOKEN]: () => jsonResponse({ error: "invalid_client", error_description: `Invalid secret ${SECRET}` }, 401) }));
    await expect(azuredns.create(values()).addTxtRecord(FQDN, VALUE)).rejects.toThrow(
      "Azure DNS API error: invalid_client: Invalid secret s3cret-client",
    );
  });
});
