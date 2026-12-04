import { sha256Hex, toHex, utf8 } from "../../lib/crypto";

export { sha256Hex };

/**
 * Request-signing primitives shared by cloud DNS providers (Web Crypto only): digests, HMAC,
 * RFC 3986 canonicalization, and AWS SigV4 (Route 53, Lightsail). Vendor-specific schemes live with
 * the provider that uses them. A signer is a pure function of its input and `now`, and returns the
 * URL and headers to send:
 * - `url` carries the query in canonical form (sorted, RFC 3986), so the sent query is exactly the
 *   signed one. Put query parameters into `url` before signing; do not add any afterwards.
 * - `headers` are the input headers plus the date and `Authorization` headers. `Host` is signed but
 *   not returned: `fetch` sends it from the URL.
 * Send `body` unchanged. Temporary (STS) session tokens are not supported.
 */
export type SignableRequest = {
  method: string;
  url: string | URL;
  headers?: Record<string, string>;
  /** Request body as sent; omitted or `""` means no body. */
  body?: string;
  /** Signing time; default: now. */
  now?: Date;
};

export type SignedRequest = { url: string; headers: Record<string, string> };

export async function hmacSha256(key: string | Uint8Array<ArrayBuffer>, data: string): Promise<Uint8Array<ArrayBuffer>> {
  const raw = typeof key === "string" ? utf8(key) : key;
  const cryptoKey = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, utf8(data)));
}

export const hmacSha256Hex = async (key: string | Uint8Array<ArrayBuffer>, data: string): Promise<string> =>
  toHex(await hmacSha256(key, data));

/** RFC 3986 percent-encoding: everything except `A-Z a-z 0-9 - _ . ~`. */
export const uriEncode = (s: string): string =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** Code-unit order (all compared strings are ASCII after encoding / lowercasing). */
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Query parameters as RFC 3986-encoded `k=v` pairs, sorted by encoded key, then value. */
export const canonicalQuery = (url: URL): string =>
  Array.from(url.searchParams, ([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort(([ka, va], [kb, vb]) => compare(ka, kb) || compare(va, vb))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

/** `url` with its query in canonical form: send this URL, so the sent query is the signed one. */
export const canonicalUrl = (url: URL): string => {
  const query = canonicalQuery(url);
  return `${url.origin}${url.pathname}${query ? `?${query}` : ""}`;
};

/**
 * Headers with lowercased names and trimmed values (inner whitespace runs collapsed), sorted by name:
 * the `name:value\n` block and the `;`-joined names.
 */
export function canonicalHeaders(headers: Record<string, string>): { block: string; names: string } {
  const entries = Object.entries(headers)
    .map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, " ")] as const)
    .sort(([a], [b]) => compare(a, b));
  return { block: entries.map(([k, v]) => `${k}:${v}\n`).join(""), names: entries.map(([k]) => k).join(";") };
}

/** `2015-08-30T12:36:00Z` */
export const isoSeconds = (now: Date): string => now.toISOString().replace(/\.\d{3}Z$/, "Z");
/** `20150830T123600Z` */
export const basicDateTime = (now: Date): string => isoSeconds(now).replace(/[-:]/g, "");

// ---------- AWS Signature Version 4 ----------

export type SigV4Options = SignableRequest & {
  accessKeyId: string;
  secretAccessKey: string;
  /** Signing region, e.g. `us-east-1` for Route 53 and Lightsail DNS. */
  region: string;
  /** Signing service, e.g. `route53` or `lightsail`. */
  service: string;
};

/** AWS SigV4 (`AWS4-HMAC-SHA256`). Signs `host`, `x-amz-date` and every given header. */
export async function signSigV4(o: SigV4Options): Promise<SignedRequest> {
  const url = new URL(o.url);
  const amzDate = basicDateTime(o.now ?? new Date());
  const day = amzDate.slice(0, 8);
  const headers = { ...o.headers, "X-Amz-Date": amzDate };
  const { block, names } = canonicalHeaders({ ...headers, host: url.host });
  // Non-S3 services encode each path segment twice; `pathname` is already encoded once.
  const path = url.pathname.split("/").map(uriEncode).join("/");
  const canonicalRequest = [o.method.toUpperCase(), path, canonicalQuery(url), block, names, await sha256Hex(o.body ?? "")].join("\n");

  const scope = `${day}/${o.region}/${o.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonicalRequest)].join("\n");
  let key = await hmacSha256(`AWS4${o.secretAccessKey}`, day);
  for (const part of [o.region, o.service, "aws4_request"]) key = await hmacSha256(key, part);
  const signature = await hmacSha256Hex(key, stringToSign);

  return {
    url: canonicalUrl(url),
    headers: {
      ...headers,
      Authorization: `AWS4-HMAC-SHA256 Credential=${o.accessKeyId}/${scope}, SignedHeaders=${names}, Signature=${signature}`,
    },
  };
}
