import { z } from "zod";
import { defineProvider } from "./define";
import { upstream, UpstreamError } from "./shared/http";
import { paginate } from "./shared/paginate";
import { relativeName, unquoteTxt } from "./shared/records";
import { canonicalHeaders, canonicalQuery, canonicalUrl, hmacSha256Hex, isoSeconds, sha256Hex, type SignableRequest, type SignedRequest } from "./shared/signing";

const ENDPOINT = "https://alidns.aliyuncs.com/";
const VERSION = "2015-01-09";
const TTL = 600;
const LINE = "default";
const PAGE_SIZE = 100;
/** Alibaba Cloud DNS error code for "this record already exists". */
const DUPLICATE = "DomainRecordDuplicate";

const recordSchema = z.object({ RecordId: z.string(), RR: z.string(), Type: z.string(), Value: z.string(), Line: z.string() });
const pageSchema = z.object({ TotalCount: z.number(), DomainRecords: z.object({ Record: z.array(recordSchema) }) });
const errorSchema = z.object({ Code: z.string(), Message: z.string() }).partial();

const api = upstream(
  "Alibaba Cloud DNS",
  errorSchema.transform(({ Code, Message }) => [Code, Message].filter(Boolean).join(": ")),
);

// Alibaba Cloud V3 signature (ACS3-HMAC-SHA256), used only by this provider.

export type Acs3Options = SignableRequest & {
  accessKeyId: string;
  accessKeySecret: string;
  /** API operation, sent as `x-acs-action`, e.g. `DescribeDomainRecords`. */
  action: string;
  /** API version, sent as `x-acs-version`, e.g. `2015-01-09` for Alibaba Cloud DNS. */
  version: string;
  /** `x-acs-signature-nonce`; default: a random UUID. Must be unique per request. */
  nonce?: string;
};

/** Alibaba Cloud V3 signature. Signs `host`, `content-type` (when given) and every `x-acs-*` header. */
export async function signAcs3(o: Acs3Options): Promise<SignedRequest> {
  const url = new URL(o.url);
  const payloadHash = await sha256Hex(o.body ?? "");
  const headers = {
    ...o.headers,
    "x-acs-action": o.action,
    "x-acs-version": o.version,
    "x-acs-date": isoSeconds(o.now ?? new Date()),
    "x-acs-signature-nonce": o.nonce ?? crypto.randomUUID(),
    "x-acs-content-sha256": payloadHash,
  };
  const signed = Object.fromEntries(
    Object.entries({ ...headers, host: url.host }).filter(([k]) => /^(host|content-type|x-acs-.*)$/i.test(k)),
  );
  const { block, names } = canonicalHeaders(signed);
  const canonicalRequest = [o.method.toUpperCase(), url.pathname, canonicalQuery(url), block, names, payloadHash].join("\n");
  const signature = await hmacSha256Hex(o.accessKeySecret, `ACS3-HMAC-SHA256\n${await sha256Hex(canonicalRequest)}`);

  return {
    url: canonicalUrl(url),
    headers: { ...headers, Authorization: `ACS3-HMAC-SHA256 Credential=${o.accessKeyId},SignedHeaders=${names},Signature=${signature}` },
  };
}

export const alidns = defineProvider({
  type: "alidns",
  label: "Alibaba Cloud DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "access_key_id", label: "Access Key ID", secret: false },
    { name: "access_key_secret", label: "Access Key Secret", secret: true },
  ],
  create({ zone_name: zone, access_key_id, access_key_secret }) {
    /** RPC call: every operation parameter is part of the signed query. */
    async function rpc<T>(schema: z.ZodType<T>, action: string, params: Record<string, string>): Promise<T> {
      const url = `${ENDPOINT}?${new URLSearchParams(params)}`;
      const signed = await signAcs3({ method: "POST", url, action, version: VERSION, accessKeyId: access_key_id, accessKeySecret: access_key_secret });
      return api.json(schema, signed.url, { method: "POST", headers: signed.headers });
    }

    /** Default-line TXT records at `name` carrying `value`; `RRKeyWord` is fuzzy, so the owner is checked again. */
    const find = (name: string, value: string) =>
      paginate(1, async (page) => {
        const params = { DomainName: zone, RRKeyWord: name, TypeKeyWord: "TXT", PageNumber: String(page), PageSize: String(PAGE_SIZE) };
        const { DomainRecords, TotalCount } = await rpc(pageSchema, "DescribeDomainRecords", params);
        const items = DomainRecords.Record.filter((r) => r.RR === name && r.Type === "TXT" && r.Line === LINE && unquoteTxt(r.Value) === value);
        return { items, next: page * PAGE_SIZE < TotalCount ? page + 1 : undefined };
      });

    return {
      async addTxtRecord(fqdn, value) {
        const name = relativeName(fqdn, zone);
        if ((await find(name, value)).length > 0) return;
        try {
          await rpc(z.unknown(), "AddDomainRecord", { DomainName: zone, RR: name, Type: "TXT", Value: value, TTL: String(TTL), Line: LINE });
        } catch (e) {
          // A concurrent identical write is success: the wanted state exists.
          if (e instanceof UpstreamError && errorSchema.safeParse(e.body).data?.Code === DUPLICATE) return;
          throw e;
        }
      },

      async removeTxtRecord(fqdn, value) {
        for (const record of await find(relativeName(fqdn, zone), value)) await rpc(z.unknown(), "DeleteDomainRecord", { RecordId: record.RecordId });
      },
    };
  },
});
