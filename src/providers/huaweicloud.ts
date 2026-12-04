import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { paginate } from "./shared/paginate";
import { relativeName } from "./shared/records";
import { presentationFormat, rrsetProvider } from "./shared/rrset";
import { ProviderError } from "./types";
import { basicDateTime, canonicalHeaders, canonicalQuery, canonicalUrl, hmacSha256Hex, sha256Hex, uriEncode, type SignableRequest, type SignedRequest } from "./shared/signing";

/** TTL of a new record set; an existing set keeps its own TTL. */
const TTL = 300;
const PAGE_SIZE = 500;
/** The unweighted line every record set of this adapter lives in. */
const LINE = "default_view";

/** The fields of a v2.1 record set this adapter reads or writes. */
const recordSetSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.string(),
  line: z.string().optional(),
  ttl: z.number(),
  records: z.array(z.string()),
});
type RecordSet = z.infer<typeof recordSetSchema>;
const pageSchema = z.object({ recordsets: z.array(recordSetSchema) });

const api = upstream("Huawei Cloud DNS", z.object({ error_msg: z.string() }).transform((body) => body.error_msg));

// Huawei Cloud AK/SK signature (SDK-HMAC-SHA256), used only by this provider.

export type HuaweiSdkOptions = SignableRequest & {
  accessKeyId: string;
  secretAccessKey: string;
};

/**
 * Huawei Cloud AK/SK signature (`SDK-HMAC-SHA256`). Signs `host`, `x-sdk-date` and every given header
 * (e.g. `Content-Type`, `X-Project-Id`). The canonical URI encodes each decoded path segment and always
 * ends with `/`; the sent path is unchanged. For JSON or empty bodies only.
 */
export async function signHuaweiSdk(o: HuaweiSdkOptions): Promise<SignedRequest> {
  const url = new URL(o.url);
  const sdkDate = basicDateTime(o.now ?? new Date());
  const headers = { ...o.headers, "X-Sdk-Date": sdkDate };
  const { block, names } = canonicalHeaders({ ...headers, host: url.host });
  const segments = url.pathname.split("/").map((s) => uriEncode(decodeURIComponent(s))).join("/");
  const path = segments.endsWith("/") ? segments : `${segments}/`;
  const canonicalRequest = [o.method.toUpperCase(), path, canonicalQuery(url), block, names, await sha256Hex(o.body ?? "")].join("\n");
  const stringToSign = ["SDK-HMAC-SHA256", sdkDate, await sha256Hex(canonicalRequest)].join("\n");
  const signature = await hmacSha256Hex(o.secretAccessKey, stringToSign);

  return {
    url: canonicalUrl(url),
    headers: { ...headers, Authorization: `SDK-HMAC-SHA256 Access=${o.accessKeyId}, SignedHeaders=${names}, Signature=${signature}` },
  };
}

export const huaweicloud = defineProvider({
  type: "huaweicloud",
  label: "Huawei Cloud DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "region", label: "Region", secret: false },
    { name: "project_id", label: "Project ID", secret: false },
    { name: "zone_id", label: "Zone ID", secret: false },
    { name: "access_key_id", label: "Access Key ID", secret: false },
    { name: "secret_access_key", label: "Secret Access Key", secret: true },
  ],
  create({ zone_name: zone, region, project_id, zone_id, access_key_id, secret_access_key }) {
    const recordsetsUrl = `https://dns.${region}.myhuaweicloud.com/v2.1/zones/${encodeURIComponent(zone_id)}/recordsets`;

    /** Sign (query included) and send one request; the body sent is exactly the body signed. */
    async function call<T>(schema: z.ZodType<T>, method: string, url: string, payload?: unknown): Promise<T> {
      const body = payload === undefined ? undefined : JSON.stringify(payload);
      const headers = { "X-Project-Id": project_id, ...(body !== undefined && { "Content-Type": "application/json" }) };
      const signed = await signHuaweiSdk({ method, url, headers, body, accessKeyId: access_key_id, secretAccessKey: secret_access_key });
      return api.json(schema, signed.url, { method, headers: signed.headers, body });
    }

    return rrsetProvider<RecordSet, string>({
      codec: presentationFormat,
      /**
       * The default-line TXT set of `fqdn`. Public sets report `weight: 1` by default, so the weight
       * proves nothing; several sets for one name and line are a weighted configuration, refused here.
       */
      async read(fqdn) {
        relativeName(fqdn, zone);
        const name = `${fqdn}.`;
        const sets = await paginate(0, async (offset) => {
          const query = new URLSearchParams({ name, type: "TXT", limit: String(PAGE_SIZE), offset: String(offset) });
          const { recordsets } = await call(pageSchema, "GET", `${recordsetsUrl}?${query}`);
          const items = recordsets.filter((set) => set.type === "TXT" && set.name === name && (set.line ?? LINE) === LINE);
          return { items, next: recordsets.length < PAGE_SIZE ? undefined : offset + PAGE_SIZE };
        });
        if (sets.length > 1) throw new ProviderError(`Huawei Cloud DNS has ${sets.length} weighted TXT record sets for "${name}"; refusing to modify them`);
        return sets[0];
      },
      values: (set) => set.records,
      async write(fqdn, step) {
        switch (step.kind) {
          case "create":
            await call(z.unknown(), "POST", recordsetsUrl, { name: `${fqdn}.`, type: "TXT", line: LINE, ttl: TTL, records: step.values });
            return;
          case "replace": {
            // A v2.1 update requires `name` and `type`, although neither can change.
            const { id, name, type, ttl } = step.set;
            await call(z.unknown(), "PUT", `${recordsetsUrl}/${encodeURIComponent(id)}`, { name, type, ttl, records: step.values });
            return;
          }
          case "delete":
            await call(z.unknown(), "DELETE", `${recordsetsUrl}/${encodeURIComponent(step.set.id)}`);
        }
      },
    });
  },
});
