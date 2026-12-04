import { z } from "zod";
import { defineProvider } from "./define";
import { notFound, upstream, UpstreamError } from "./shared/http";
import { createClientCredentialsTokenProvider } from "./shared/oauth";
import { relativeName } from "./shared/records";
import { rrsetProvider, type TxtCodec } from "./shared/rrset";

const ARM = "https://management.azure.com";
const API_VERSION = "2018-05-01";
const SCOPE = "https://management.azure.com/.default";
/** TTL of a new record set; an existing set keeps its own TTL. */
const TTL = 300;

/** One TXT record; `value` holds its character-strings, which concatenate to one record. */
const txtEntrySchema = z.object({ value: z.array(z.string()) });
type TxtEntry = z.infer<typeof txtEntrySchema>;

const recordSetSchema = z.object({
  etag: z.string(),
  properties: z.object({
    TTL: z.number(),
    TXTRecords: z.array(txtEntrySchema).optional(),
    metadata: z.record(z.string(), z.string()).optional(),
  }),
});
type RecordSet = z.infer<typeof recordSetSchema>;

const api = upstream(
  "Azure DNS",
  z
    .object({ error: z.object({ code: z.string(), message: z.string() }).partial() })
    .transform(({ error }) => [error.code, error.message].filter(Boolean).join(": ")),
);

/** Values longer than 255 characters are split into character-strings that join back to the value. */
const txtEntry: TxtCodec<TxtEntry> = {
  encode: (value) => ({ value: value.match(/[\s\S]{1,255}/g) ?? [""] }),
  decode: (entry) => entry.value.join(""),
};

export const azuredns = defineProvider({
  type: "azuredns",
  label: "Microsoft Azure Public DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "tenant_id", label: "Directory (Tenant) ID", secret: false },
    { name: "client_id", label: "Application (Client) ID", secret: false },
    { name: "client_secret", label: "Client Secret", secret: true },
    { name: "subscription_id", label: "Subscription ID", secret: false },
    { name: "resource_group", label: "Resource Group", secret: false },
  ],
  create({ zone_name: zone, tenant_id, client_id, client_secret, subscription_id, resource_group }) {
    const token = createClientCredentialsTokenProvider({
      name: "Azure DNS",
      tokenUrl: `https://login.microsoftonline.com/${encodeURIComponent(tenant_id)}/oauth2/v2.0/token`,
      clientId: client_id,
      clientSecret: client_secret,
      scope: SCOPE,
    });
    const zoneUrl =
      `${ARM}/subscriptions/${encodeURIComponent(subscription_id)}/resourceGroups/${encodeURIComponent(resource_group)}` +
      `/providers/Microsoft.Network/dnsZones/${zone}`;
    // Normalized names are URL-safe as they are; the apex record set is addressed as `@`.
    const recordUrl = (fqdn: string) => `${zoneUrl}/TXT/${relativeName(fqdn, zone)}?api-version=${API_VERSION}`;
    const auth = async () => ({ Authorization: `Bearer ${await token()}` });
    /** Writable properties: the set's metadata and TTL are kept, the TXT records replaced. */
    const put = async (fqdn: string, condition: Record<string, string>, set: RecordSet | undefined, TXTRecords: readonly TxtEntry[]) => {
      const properties = { ...(set?.properties.metadata && { metadata: set.properties.metadata }), TTL: set?.properties.TTL ?? TTL, TXTRecords };
      await api.send(recordUrl(fqdn), { method: "PUT", headers: { ...(await auth()), ...condition }, body: JSON.stringify({ properties }) });
    };

    // Writes are conditional on the set as read (ETag); a lost race (`412`) re-reads and recomputes.
    return rrsetProvider<RecordSet, TxtEntry>({
      codec: txtEntry,
      read: async (fqdn) => api.json(recordSetSchema, recordUrl(fqdn), { headers: await auth() }).catch(notFound),
      values: (set) => set.properties.TXTRecords ?? [],
      async write(fqdn, step) {
        switch (step.kind) {
          case "create":
            return put(fqdn, { "If-None-Match": "*" }, undefined, step.values);
          case "replace":
            return put(fqdn, { "If-Match": step.set.etag }, step.set, step.values);
          case "delete":
            // Already gone (`404`) is the wanted state.
            await api.send(recordUrl(fqdn), { method: "DELETE", headers: { ...(await auth()), "If-Match": step.set.etag } }).catch(notFound);
        }
      },
      isConflict: (e) => e instanceof UpstreamError && e.status === 412,
    });
  },
});
