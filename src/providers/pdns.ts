import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { quoteTxt, relativeName, unquoteTxt } from "./shared/records";

const TTL = 300;

const recordSchema = z.object({ content: z.string(), disabled: z.boolean() });
type PdnsRecord = z.infer<typeof recordSchema>;
const zoneSchema = z.object({
  rrsets: z.array(z.object({ name: z.string(), type: z.string(), ttl: z.number(), records: z.array(recordSchema) })),
});

const api = upstream(
  "PowerDNS",
  z
    .object({ error: z.string(), errors: z.array(z.string()) })
    .partial()
    .transform(({ error, errors }) => [error, errors?.join("; ")].filter(Boolean).join(": ")),
);

export const pdns = defineProvider({
  type: "pdns",
  label: "PowerDNS Authoritative",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "api_origin", label: "API Origin", secret: false, format: "https_base_url", hint: "e.g. https://dns.example.com" },
    { name: "api_key", label: "API Key", secret: true },
    { name: "server_id", label: "Server ID", secret: false, optional: true, hint: "default: localhost" },
    { name: "zone_id", label: "Zone ID", secret: false, optional: true, hint: "default: zone name with a trailing dot" },
  ],
  create({ zone_name: zone, api_origin, api_key, server_id = "localhost", zone_id = `${zone}.` }) {
    const zoneUrl = `${api_origin.replace(/\/+$/, "")}/api/v1/servers/${encodeURIComponent(server_id)}/zones/${encodeURIComponent(zone_id)}`;
    const headers = { "X-API-Key": api_key };

    /** The TXT RRset at the absolute owner `name`, if any. */
    const read = async (name: string) => {
      const query = new URLSearchParams({ rrset_name: name, rrset_type: "TXT" });
      const { rrsets } = await api.json(zoneSchema, `${zoneUrl}?${query}`, { headers });
      return rrsets.find((rrset) => rrset.type === "TXT" && rrset.name.toLowerCase() === name);
    };
    /** `EXTEND` adds and `PRUNE` removes one record, never touching siblings; the API takes exactly one per change. */
    const patch = (name: string, ttl: number, changetype: "EXTEND" | "PRUNE", record: PdnsRecord) =>
      api.send(zoneUrl, { method: "PATCH", headers, body: JSON.stringify({ rrsets: [{ name, type: "TXT", ttl, changetype, records: [record] }] }) });

    return {
      async addTxtRecord(fqdn, value) {
        relativeName(fqdn, zone);
        const rrset = await read(`${fqdn}.`);
        if (rrset?.records.some((r) => unquoteTxt(r.content) === value)) return;
        await patch(`${fqdn}.`, rrset?.ttl ?? TTL, "EXTEND", { content: quoteTxt(value), disabled: false });
      },

      async removeTxtRecord(fqdn, value) {
        relativeName(fqdn, zone);
        const rrset = await read(`${fqdn}.`);
        if (!rrset) return;
        // Each stored form of the value is pruned on its own.
        for (const record of rrset.records.filter((r) => unquoteTxt(r.content) === value)) await patch(`${fqdn}.`, rrset.ttl, "PRUNE", record);
      },
    };
  },
});
