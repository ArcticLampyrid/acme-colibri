import { afterEach, describe, expect, it, vi } from "vitest";
import { scaleway } from "../../src/providers/scaleway";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const TOKEN = "scw-secret-key";
const ZONE = "example.com";
const RECORDS = `https://api.scaleway.com/domain/v2beta1/dns-zones/${ZONE}/records`;
const provider = () => scaleway.create({ zone_name: ZONE, secret_key: TOKEN });
const page = (records: { name: string; type: string; data: string }[]) => jsonResponse({ total_count: records.length, records });

const failure = async (run: Promise<void>): Promise<ProviderError> => {
  try {
    await run;
  } catch (e) {
    if (e instanceof ProviderError) return e;
    throw e;
  }
  throw new Error("expected the call to fail");
};

describe("scaleway", () => {
  it("adds a TXT record to a name without one", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS}`]: () => page([]),
        [`PATCH ${RECORDS}`]: () => jsonResponse({ records: [] }),
      }),
    );

    await provider().addTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls.map((c) => c.method)).toEqual(["GET", "PATCH"]);
    const [list, update] = calls;
    expect(Object.fromEntries(list!.url.searchParams)).toEqual({
      name: "_acme-challenge",
      type: "TXT",
      page: "1",
      page_size: "100",
    });
    expect(update!.json).toEqual({
      changes: [{ add: { records: [{ name: "_acme-challenge", type: "TXT", data: '"value-1"', ttl: 300 }] } }],
      return_all_records: false,
      disallow_new_zone_creation: true,
    });
    for (const call of calls) expect(call.headers.get("x-auth-token")).toBe(TOKEN);
  });

  it("reads every page and does nothing when the value is already there", async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({
      name: "_acme-challenge",
      type: "TXT",
      data: `"other-${i}"`,
    }));
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS}`]: (call) =>
          call.url.searchParams.get("page") === "1"
            ? page(full)
            : page([{ name: "_acme-challenge", type: "TXT", data: '"value-1"' }]),
      }),
    );

    await provider().addTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls.map((c) => c.url.searchParams.get("page"))).toEqual(["1", "2"]);
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("deletes only the matching value", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS}`]: () =>
          page([
            { name: "_acme-challenge", type: "TXT", data: '"sibling"' },
            { name: "_acme-challenge", type: "TXT", data: '"value-1"' },
          ]),
        [`PATCH ${RECORDS}`]: () => jsonResponse({ records: [] }),
      }),
    );

    await provider().removeTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls[1]!.json).toEqual({
      changes: [{ delete: { id_fields: { name: "_acme-challenge", type: "TXT", data: '"value-1"' } } }],
      return_all_records: false,
      disallow_new_zone_creation: true,
    });
  });

  it("does nothing when the value is absent", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${RECORDS}`]: () => page([{ name: "_acme-challenge", type: "TXT", data: '"sibling"' }]),
      }),
    );

    await provider().removeTxtRecord("_acme-challenge.example.com", "value-1");

    expect(calls).toHaveLength(1);
  });

  it("uses the empty record name for the zone apex, where the listing is not filtered by name", async () => {
    const calls = stubFetch(
      routes({
        // The same value at another owner is not the apex record.
        [`GET ${RECORDS}`]: () => page([{ name: "_acme-challenge", type: "TXT", data: '"value-1"' }]),
        [`PATCH ${RECORDS}`]: () => jsonResponse({ records: [] }),
      }),
    );

    await provider().addTxtRecord(ZONE, "value-1");
    await provider().removeTxtRecord(ZONE, "value-1");

    expect(calls[0]!.url.searchParams.get("name")).toBe("");
    expect(calls[1]!.json).toMatchObject({ changes: [{ add: { records: [{ name: "", type: "TXT" }] } }] });
    expect(calls.map((c) => c.method)).toEqual(["GET", "PATCH", "GET"]);
  });

  it("rejects a name outside the zone without calling the API", async () => {
    const calls = stubFetch(() => jsonResponse({}));
    const p = provider();
    await expect(p.addTxtRecord("_acme-challenge.example.org", "v")).rejects.toThrow(ProviderError);
    await expect(p.removeTxtRecord("_acme-challenge.example.org", "v")).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reports the message of an error body", async () => {
    stubFetch(() => jsonResponse({ message: "denied for this key", type: "permissions_denied" }, 403));

    const error = await failure(provider().addTxtRecord("_acme-challenge.example.com", "value-1"));

    expect(error.message).toBe("Scaleway API error: denied for this key");
  });
});
