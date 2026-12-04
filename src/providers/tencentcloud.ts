import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { paginate } from "./shared/paginate";
import { relativeName, unquoteTxt } from "./shared/records";
import { canonicalHeaders, canonicalQuery, canonicalUrl, hmacSha256, hmacSha256Hex, sha256Hex, type SignableRequest, type SignedRequest } from "./shared/signing";

const ENDPOINT = "https://dnspod.tencentcloudapi.com/";
const SERVICE = "dnspod";
const VERSION = "2021-03-23";
const TTL = 600;
/** DNSPod's default resolution line. */
const LINE = "默认";
const PAGE_SIZE = 100;
/** `DescribeRecordList` reports an empty result as this error code, not as an empty list. */
const NO_RECORDS = "ResourceNotFound.NoDataOfRecord";

/** DNSPod reports errors inside a 200 response, as `Response.Error`: a `Response` with an `Error` is an API error. */
const successSchema = z.object({ Error: z.never().optional() });
const recordSchema = z.object({ RecordId: z.number(), Type: z.string(), Value: z.string(), Line: z.string() });
const pageSchema = successSchema.extend({
  RecordList: z.array(recordSchema).optional(),
  RecordCountInfo: z.object({ TotalCount: z.number() }).optional(),
});
/** The one error that is a result: a page without records. */
const noRecordsSchema = z.object({ Error: z.object({ Code: z.literal(NO_RECORDS) }) }).transform((): z.infer<typeof pageSchema> => ({}));

const api = upstream(
  "Tencent Cloud DNSPod",
  z
    .object({ Response: z.object({ Error: z.object({ Code: z.string(), Message: z.string() }).partial() }) })
    .transform(({ Response: { Error } }) => [Error.Code, Error.Message].filter(Boolean).join(": ")),
);

// Tencent Cloud API 3.0 signature (TC3-HMAC-SHA256), used only by this provider.

export type Tc3Options = SignableRequest & {
  secretId: string;
  secretKey: string;
  /** Service name in the credential scope, e.g. `dnspod`. */
  service: string;
  /** API operation, sent as `X-TC-Action`, e.g. `DescribeRecordList`. */
  action: string;
  /** API version, sent as `X-TC-Version`, e.g. `2021-03-23` for DNSPod. */
  version: string;
  /** Sent as `X-TC-Region` when set. */
  region?: string;
};

const TC3_CONTENT_TYPE = "application/json; charset=utf-8";

/**
 * Tencent Cloud API 3.0 signature. Signs `content-type`, `host` and `x-tc-action` (value lowercased).
 * `Content-Type` defaults to JSON.
 */
export async function signTc3(o: Tc3Options): Promise<SignedRequest> {
  const url = new URL(o.url);
  const timestamp = Math.floor((o.now ?? new Date()).getTime() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const givenType = Object.entries(o.headers ?? {}).find(([k]) => k.toLowerCase() === "content-type")?.[1];
  const contentType = givenType ?? TC3_CONTENT_TYPE;
  const headers = {
    ...(givenType === undefined ? { "Content-Type": contentType } : {}),
    ...o.headers,
    "X-TC-Action": o.action,
    "X-TC-Version": o.version,
    "X-TC-Timestamp": String(timestamp),
    ...(o.region === undefined ? {} : { "X-TC-Region": o.region }),
  };
  const { block, names } = canonicalHeaders({ "content-type": contentType, host: url.host, "x-tc-action": o.action.toLowerCase() });
  const canonicalRequest = [o.method.toUpperCase(), url.pathname, canonicalQuery(url), block, names, await sha256Hex(o.body ?? "")].join("\n");

  const scope = `${date}/${o.service}/tc3_request`;
  const stringToSign = ["TC3-HMAC-SHA256", String(timestamp), scope, await sha256Hex(canonicalRequest)].join("\n");
  let key = await hmacSha256(`TC3${o.secretKey}`, date);
  for (const part of [o.service, "tc3_request"]) key = await hmacSha256(key, part);
  const signature = await hmacSha256Hex(key, stringToSign);

  return {
    url: canonicalUrl(url),
    headers: { ...headers, Authorization: `TC3-HMAC-SHA256 Credential=${o.secretId}/${scope}, SignedHeaders=${names}, Signature=${signature}` },
  };
}

export const tencentcloud = defineProvider({
  type: "tencentcloud",
  label: "Tencent Cloud DNSPod",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "secret_id", label: "Secret ID", secret: false },
    { name: "secret_key", label: "Secret Key", secret: true },
  ],
  create({ zone_name: zone, secret_id, secret_key }) {
    /** Call one action with a JSON body; returns `Response`. */
    async function call<T>(schema: z.ZodType<T>, action: string, payload: unknown): Promise<T> {
      const body = JSON.stringify(payload);
      const signed = await signTc3({ method: "POST", url: ENDPOINT, body, service: SERVICE, action, version: VERSION, secretId: secret_id, secretKey: secret_key });
      return (await api.json(z.object({ Response: schema }), signed.url, { method: "POST", headers: signed.headers, body })).Response;
    }

    /** Default-line TXT records at the relative `name` carrying `value`. */
    const find = (name: string, value: string) =>
      paginate(0, async (offset) => {
        // `Subdomain` here, but `SubDomain` on CreateRecord.
        const payload = { Domain: zone, Subdomain: name, RecordType: "TXT", RecordLine: LINE, Offset: offset, Limit: PAGE_SIZE };
        const { RecordList = [], RecordCountInfo } = await call(z.union([pageSchema, noRecordsSchema]), "DescribeRecordList", payload);
        const items = RecordList.filter((r) => r.Type === "TXT" && r.Line === LINE && unquoteTxt(r.Value) === value);
        const next = offset + PAGE_SIZE;
        return { items, next: next < (RecordCountInfo?.TotalCount ?? 0) ? next : undefined };
      });

    return {
      async addTxtRecord(fqdn, value) {
        const name = relativeName(fqdn, zone);
        if ((await find(name, value)).length > 0) return;
        await call(successSchema, "CreateRecord", { Domain: zone, SubDomain: name, RecordType: "TXT", RecordLine: LINE, Value: value, TTL });
      },

      async removeTxtRecord(fqdn, value) {
        for (const record of await find(relativeName(fqdn, zone), value)) await call(successSchema, "DeleteRecord", { Domain: zone, RecordId: record.RecordId });
      },
    };
  },
});
