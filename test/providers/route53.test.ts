import { afterEach, describe, expect, it, vi } from "vitest";
import { route53, xmlText, xmlTexts } from "../../src/providers/route53";
import { quoteTxt } from "../../src/providers/shared/records";
import { ProviderError } from "../../src/providers/types";
import { routes, stubFetch } from "../helpers";

afterEach(() => vi.restoreAllMocks());

const FQDN = "_acme-challenge.example.com";
const NAME = `${FQDN}.`;
const PATH = "https://route53.amazonaws.com/2013-04-01/hostedzone/Z123/rrset";
const LIST_QUERY = `?maxitems=300&name=${NAME}&type=TXT`;
const CHANGE_OK =
  '<?xml version="1.0"?><ChangeResourceRecordSetsResponse><ChangeInfo><Id>/change/C1</Id><Status>PENDING</Status></ChangeInfo></ChangeResourceRecordSetsResponse>';

const provider = (overrides: Record<string, string> = {}) =>
  route53.create({
    zone_name: "example.com",
    hosted_zone_id: "Z123",
    access_key_id: "AKIDEXAMPLE",
    secret_access_key: "sk-secret",
    ...overrides,
  });

const xmlResponse = (body: string, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/xml" } });

const recordSetXml = (values: string[], { ttl = 300, name = NAME, type = "TXT", extra = "" } = {}) =>
  `<ResourceRecordSet><Name>${name}</Name><Type>${type}</Type><TTL>${ttl}</TTL><ResourceRecords>` +
  values.map((v) => `<ResourceRecord><Value>${v}</Value></ResourceRecord>`).join("") +
  `</ResourceRecords>${extra}</ResourceRecordSet>`;

const listXml = (sets: string[], next?: { name: string; type: string }) =>
  '<?xml version="1.0"?><ListResourceRecordSetsResponse xmlns="https://route53.amazonaws.com/doc/2013-04-01/">' +
  `<ResourceRecordSets>${sets.join("")}</ResourceRecordSets><IsTruncated>${next ? "true" : "false"}</IsTruncated>` +
  (next ? `<NextRecordName>${next.name}</NextRecordName><NextRecordType>${next.type}</NextRecordType>` : "") +
  "</ListResourceRecordSetsResponse>";

type Change = { action: string; name: string; ttl: string; values: string[] };

/** Decode the `Changes` of a `ChangeResourceRecordSets` request body. */
const changes = (body: string): Change[] =>
  xmlTexts(body, "Change").map((block) => ({
    action: xmlText(block, "Action")!,
    name: xmlText(block, "Name")!,
    ttl: xmlText(block, "TTL")!,
    values: xmlTexts(block, "Value"),
  }));

it("xmlText reads element text across namespaces, attributes, entities and CDATA", () => {
  const xml = `<?xml version="1.0"?><r:Resp xmlns:r="urn:x"><r:Value a="1">&quot;a&amp;b&quot;</r:Value>
    <Value><![CDATA[<raw> &lt;]]></Value><Value>&#65;&#x42;</Value><Other>x</Other></r:Resp>`;
  expect(xmlTexts(xml, "Value")).toEqual(['"a&b"', "<raw> &lt;", "AB"]);
  expect(xmlText(xml, "Other")).toBe("x");
  expect(xmlText(xml, "Missing")).toBeUndefined();
});

describe("route53", () => {
  it("creates a signed TXT record set when none exists", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${PATH}`]: () => xmlResponse(listXml([])),
        [`POST ${PATH}`]: () => xmlResponse(CHANGE_OK),
      }),
    );
    await provider().addTxtRecord(FQDN, "v1");

    expect(calls.map((c) => c.method)).toEqual(["GET", "POST"]);
    const [list, create] = calls;
    expect(list!.url.origin + list!.url.pathname).toBe(PATH);
    expect(list!.url.search).toBe(LIST_QUERY);
    expect(list!.headers.get("authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/us-east-1\/route53\/aws4_request, SignedHeaders=host;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(list!.headers.get("x-amz-date")).toMatch(/^\d{8}T\d{6}Z$/);

    expect(create!.headers.get("content-type")).toBe("application/xml");
    expect(create!.headers.get("authorization")).toContain("SignedHeaders=content-type;host;x-amz-date");
    expect(changes(create!.body!)).toEqual([{ action: "CREATE", name: NAME, ttl: "300", values: [quoteTxt("v1")] }]);
  });

  it("merges a value transactionally, preserving sibling values and TTL", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${PATH}`]: () => xmlResponse(listXml([recordSetXml(['"other-1"', '"other 2"'], { ttl: 60 })])),
        [`POST ${PATH}`]: () => xmlResponse(CHANGE_OK),
      }),
    );
    await provider().addTxtRecord(FQDN, "v");

    expect(changes(calls[1]!.body!)).toEqual([
      { action: "DELETE", name: NAME, ttl: "60", values: ['"other-1"', '"other 2"'] },
      { action: "CREATE", name: NAME, ttl: "60", values: ['"other-1"', '"other 2"', quoteTxt("v")] },
    ]);
  });

  it("is idempotent and accepts a prefixed hosted zone id", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${PATH}`]: () => xmlResponse(listXml([recordSetXml([quoteTxt("v")])])),
        [`POST ${PATH}`]: () => xmlResponse(CHANGE_OK),
      }),
    );
    await provider({ hosted_zone_id: "/hostedzone/Z123" }).addTxtRecord(FQDN, "v");
    expect(calls).toHaveLength(1);
  });

  it("removes only the matching value", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${PATH}`]: () => xmlResponse(listXml([recordSetXml([quoteTxt("v"), '"sibling"'])])),
        [`POST ${PATH}`]: () => xmlResponse(CHANGE_OK),
      }),
    );
    await provider().removeTxtRecord(FQDN, "v");

    expect(changes(calls[1]!.body!)).toEqual([
      { action: "DELETE", name: NAME, ttl: "300", values: [quoteTxt("v"), '"sibling"'] },
      { action: "CREATE", name: NAME, ttl: "300", values: ['"sibling"'] },
    ]);
  });

  it("deletes the whole set when the last value goes away", async () => {
    const calls = stubFetch(
      routes({
        [`GET ${PATH}`]: () => xmlResponse(listXml([recordSetXml([quoteTxt("v")], { ttl: 120 })])),
        [`POST ${PATH}`]: () => xmlResponse(CHANGE_OK),
      }),
    );
    await provider().removeTxtRecord(FQDN, "v");
    expect(changes(calls[1]!.body!)).toEqual([{ action: "DELETE", name: NAME, ttl: "120", values: [quoteTxt("v")] }]);
  });

  it("does nothing when the record set or the value is absent", async () => {
    const absent = stubFetch(routes({ [`GET ${PATH}`]: () => xmlResponse(listXml([])) }));
    await provider().removeTxtRecord(FQDN, "v");
    expect(absent).toHaveLength(1);
    vi.restoreAllMocks();

    const sibling = stubFetch(routes({ [`GET ${PATH}`]: () => xmlResponse(listXml([recordSetXml(['"sibling"'])])) }));
    await provider().removeTxtRecord(FQDN, "v");
    expect(sibling).toHaveLength(1);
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

  it("refuses routing-policy record sets", async () => {
    const calls = stubFetch(
      routes({ [`GET ${PATH}`]: () => xmlResponse(listXml([recordSetXml(['"v"'], { extra: "<SetIdentifier>blue</SetIdentifier>" })])) }),
    );
    await expect(provider().removeTxtRecord(FQDN, "v")).rejects.toThrow(/uses routing policy \(SetIdentifier\)/);
    expect(calls).toHaveLength(1);
  });

  it("stops scanning once the listing passes the owner", async () => {
    const later = recordSetXml(['"v"'], { name: "_acme-challenge.sub.example.com." });
    const calls = stubFetch(
      routes({
        [`GET ${PATH}`]: () => xmlResponse(listXml([later], { name: "_other.example.com.", type: "TXT" })),
        [`POST ${PATH}`]: () => xmlResponse(CHANGE_OK),
      }),
    );
    await provider().addTxtRecord(FQDN, "v");
    expect(calls.map((c) => c.method)).toEqual(["GET", "POST"]);
    expect(changes(calls[1]!.body!)).toEqual([{ action: "CREATE", name: NAME, ttl: "300", values: [quoteTxt("v")] }]);
  });

  it("follows NextRecordName while the listing is truncated", async () => {
    let pages = 0;
    const calls = stubFetch(
      routes({
        [`GET ${PATH}`]: () => {
          pages += 1;
          // A truncated page that starts again at the requested owner.
          return xmlResponse(
            pages === 1 ? listXml([], { name: NAME, type: "TXT" }) : listXml([recordSetXml([quoteTxt("v")])]),
          );
        },
        [`POST ${PATH}`]: () => xmlResponse(CHANGE_OK),
      }),
    );
    await provider().removeTxtRecord(FQDN, "v");
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET", "POST"]);
    expect(calls[1]!.url.search).toBe(LIST_QUERY);
  });

  it("escapes TXT data in the XML body", async () => {
    const value = 'a&b<c>"d"';
    const calls = stubFetch(
      routes({
        [`GET ${PATH}`]: () => xmlResponse(listXml([])),
        [`POST ${PATH}`]: () => xmlResponse(CHANGE_OK),
      }),
    );
    await provider().addTxtRecord(FQDN, value);

    const body = calls[1]!.body!;
    expect(body).not.toContain("<c>");
    expect(body).toContain("&amp;");
    expect(xmlTexts(body, "Value")).toEqual([quoteTxt(value)]);
  });

  it("reports the XML error code and message", async () => {
    stubFetch(
      routes({
        [`GET ${PATH}`]: () => xmlResponse(listXml([])),
        [`POST ${PATH}`]: () =>
          xmlResponse(
            "<ErrorResponse><Error><Type>Sender</Type><Code>InvalidClientTokenId</Code>" +
              "<Message>The key sk-secret is not valid</Message></Error></ErrorResponse>",
            403,
          ),
      }),
    );
    await expect(provider().addTxtRecord(FQDN, "v")).rejects.toThrow(
      "Route 53 API error: InvalidClientTokenId: The key sk-secret is not valid",
    );
  });
});
