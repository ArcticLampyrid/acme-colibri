import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { base64urlDecode, base64urlEncode, utf8 } from "../../src/lib/crypto";
import { gcloud } from "../../src/providers/gcloud";
import { clearTokenCache } from "../../src/providers/shared/oauth";
import { ProviderError } from "../../src/providers/types";
import { jsonResponse, routes, stubFetch } from "../helpers";

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const BASE = "https://dns.googleapis.com/dns/v1/projects/proj-1/managedZones/zone-1";
const ZONE = "example.com";
const FQDN = "_acme-challenge.www.example.com";
const OWNER = `${FQDN}.`;
const VALUE = "token-value";
const CHANGES = `POST ${BASE}/changes`;
const RRSET = `GET ${BASE}/rrsets/${OWNER}/TXT`;

let pem: string;
let publicKey: CryptoKey;

beforeEach(async () => {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  publicKey = pair.publicKey;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
  const base64 = base64urlEncode(der).replaceAll("-", "+").replaceAll("_", "/");
  pem = `-----BEGIN PRIVATE KEY-----\n${base64.padEnd(Math.ceil(base64.length / 4) * 4, "=").match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----\n`;
});

afterEach(() => {
  vi.restoreAllMocks();
  clearTokenCache();
});

const values = () => ({
  zone_name: ZONE,
  project_id: "proj-1",
  managed_zone: "zone-1",
  client_email: "dns@proj-1.iam.gserviceaccount.com",
  private_key_pem: pem,
});

const token = () => jsonResponse({ access_token: "ya29.token", expires_in: 3600 });
const notFound = () => jsonResponse({ error: { code: 404, message: "notFound" } }, 404);
const change = () => jsonResponse({ id: "1", status: "pending", kind: "dns#change" });
const rrset = (rrdatas: string[], ttl = 300) => ({ name: OWNER, type: "TXT", ttl, rrdatas });

describe("gcloud", () => {
  it("creates the TXT set with an access token from a signed JWT", async () => {
    const calls = stubFetch(routes({ [`POST ${GOOGLE_TOKEN_URL}`]: token, [RRSET]: notFound, [CHANGES]: change }));

    await gcloud.create(values()).addTxtRecord(FQDN, VALUE);

    expect(calls.map((c) => `${c.method} ${c.url.href}`)).toEqual([`POST ${GOOGLE_TOKEN_URL}`, RRSET, CHANGES]);

    const form = new URLSearchParams(calls[0]!.body);
    expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const [header, claims, signature] = form.get("assertion")!.split(".") as [string, string, string];
    expect(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, base64urlDecode(signature), utf8(`${header}.${claims}`))).toBe(true);
    const decode = (part: string) => JSON.parse(new TextDecoder().decode(base64urlDecode(part)));
    expect(decode(header)).toEqual({ alg: "RS256", typ: "JWT" });
    expect(decode(claims)).toMatchObject({
      iss: "dns@proj-1.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/ndev.clouddns.readwrite",
      aud: GOOGLE_TOKEN_URL,
    });

    expect(calls[2]!.headers.get("authorization")).toBe("Bearer ya29.token");
    expect(calls[2]!.json).toEqual({ additions: [rrset([`"${VALUE}"`])] });
  });

  it("merges into the existing set, preserving its TTL and wire form", async () => {
    const calls = stubFetch(routes({ [`POST ${GOOGLE_TOKEN_URL}`]: token, [RRSET]: () => jsonResponse(rrset(['"sibling"'], 60)), [CHANGES]: change }));

    await gcloud.create(values()).addTxtRecord(FQDN, VALUE);

    expect(calls[2]!.json).toEqual({
      deletions: [rrset(['"sibling"'], 60)],
      additions: [rrset(['"sibling"', `"${VALUE}"`], 60)],
    });
  });

  it("does nothing when the value is already present", async () => {
    const calls = stubFetch(routes({ [`POST ${GOOGLE_TOKEN_URL}`]: token, [RRSET]: () => jsonResponse(rrset([`"${VALUE}"`])) }));

    await gcloud.create(values()).addTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(2);
  });

  it("removes only the matching value, and the whole set when it is the last one", async () => {
    let calls = stubFetch(
      routes({ [`POST ${GOOGLE_TOKEN_URL}`]: token, [RRSET]: () => jsonResponse(rrset([`"${VALUE}"`, '"sibling"'])), [CHANGES]: change }),
    );
    await gcloud.create(values()).removeTxtRecord(FQDN, VALUE);
    expect(calls[2]!.json).toEqual({
      deletions: [rrset([`"${VALUE}"`, '"sibling"'])],
      additions: [rrset(['"sibling"'])],
    });

    clearTokenCache();
    calls = stubFetch(routes({ [`POST ${GOOGLE_TOKEN_URL}`]: token, [RRSET]: () => jsonResponse(rrset([`"${VALUE}"`])), [CHANGES]: change }));
    await gcloud.create(values()).removeTxtRecord(FQDN, VALUE);
    expect(calls[2]!.json).toEqual({ deletions: [rrset([`"${VALUE}"`])] });
  });

  it("treats a missing set or a different value as nothing to remove", async () => {
    let calls = stubFetch(routes({ [`POST ${GOOGLE_TOKEN_URL}`]: token, [RRSET]: notFound }));
    await gcloud.create(values()).removeTxtRecord(FQDN, VALUE);

    clearTokenCache();
    calls = stubFetch(routes({ [`POST ${GOOGLE_TOKEN_URL}`]: token, [RRSET]: () => jsonResponse(rrset(['"sibling"'])) }));
    await gcloud.create(values()).removeTxtRecord(FQDN, VALUE);

    expect(calls).toHaveLength(2);
  });

  it("reuses one cached access token across operations", async () => {
    let rrdatas: string[] | undefined;
    const calls = stubFetch(
      routes({
        [`POST ${GOOGLE_TOKEN_URL}`]: token,
        [RRSET]: () => (rrdatas === undefined ? notFound() : jsonResponse(rrset(rrdatas))),
        [CHANGES]: (call) => {
          rrdatas = (call.json as { additions?: { rrdatas: string[] }[] }).additions?.[0]?.rrdatas ?? [];
          return change();
        },
      }),
    );
    const provider = gcloud.create(values());

    await provider.addTxtRecord(FQDN, VALUE);
    await provider.removeTxtRecord(FQDN, VALUE);

    expect(calls.filter((c) => c.url.href === GOOGLE_TOKEN_URL)).toHaveLength(1);
    expect(calls.at(-1)!.json).toEqual({ deletions: [rrset([`"${VALUE}"`])] });
  });

  it("refuses to touch a set with a routing policy", async () => {
    stubFetch(routes({ [`POST ${GOOGLE_TOKEN_URL}`]: token, [RRSET]: () => jsonResponse({ ...rrset([`"${VALUE}"`]), routingPolicy: { wrr: [] } }) }));
    const provider = gcloud.create(values());

    await expect(provider.addTxtRecord(FQDN, VALUE)).rejects.toThrow(ProviderError);
    await expect(provider.addTxtRecord(FQDN, VALUE)).rejects.toThrow(/uses a routing policy/);
    await expect(provider.removeTxtRecord(FQDN, VALUE)).rejects.toThrow(/uses a routing policy/);
  });

  it("rejects names outside the zone before any request", async () => {
    const calls = stubFetch(() => {
      throw new Error("unexpected fetch");
    });
    const provider = gcloud.create(values());

    await expect(provider.addTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toThrow('is not in zone "example.com"');
    await expect(provider.removeTxtRecord("_acme-challenge.example.org", VALUE)).rejects.toThrow(ProviderError);
    expect(calls).toHaveLength(0);
  });

  it("reports upstream errors with the API message", async () => {
    stubFetch(routes({ [`POST ${GOOGLE_TOKEN_URL}`]: token, [RRSET]: () => jsonResponse({ error: { code: 403, message: "The caller does not have permission" } }, 403) }));

    await expect(gcloud.create(values()).addTxtRecord(FQDN, VALUE)).rejects.toThrow(
      "Google Cloud DNS API error: The caller does not have permission",
    );
  });

  it("creates without reading the key and fails lazily on a malformed one", async () => {
    const calls = stubFetch(() => {
      throw new Error("unexpected fetch");
    });
    const provider = gcloud.create({ ...values(), private_key_pem: "sample" });

    const error = await provider.addTxtRecord(FQDN, VALUE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).toMatch(/^Google service account private key is invalid/);
    expect(calls).toHaveLength(0);
  });
});

it("caches the access token across instances and accepts a key with literal \\n escapes", async () => {
  const calls = stubFetch(routes({ [`POST ${GOOGLE_TOKEN_URL}`]: token, [RRSET]: notFound, [CHANGES]: change }));
  // As copied from the service account JSON file.
  const escaped = { ...values(), private_key_pem: pem.replaceAll("\n", "\\n") };

  await gcloud.create(escaped).addTxtRecord(FQDN, VALUE);
  await gcloud.create(escaped).addTxtRecord(FQDN, VALUE);

  const grants = calls.filter((c) => c.url.href === GOOGLE_TOKEN_URL);
  expect(grants).toHaveLength(1);
  const claims = JSON.parse(new TextDecoder().decode(base64urlDecode(new URLSearchParams(grants[0]!.body).get("assertion")!.split(".")[1]!)));
  expect(claims.exp - claims.iat).toBe(3600);
});

it("rejects a malformed key lazily, without leaking it", async () => {
  const calls = stubFetch(() => jsonResponse({}));
  const secretish = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC";
  for (const private_key_pem of [`-----BEGIN PRIVATE KEY-----\n${secretish}\n-----END PRIVATE KEY-----`, secretish, "-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----"]) {
    const provider = gcloud.create({ ...values(), private_key_pem });
    const error = await provider.addTxtRecord(FQDN, VALUE).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect((error as Error).message).toMatch(/^Google service account private key is invalid/);
    expect((error as Error).message).not.toContain(secretish);
  }
  expect(calls).toHaveLength(0);
});
