import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { paginate } from "./shared/paginate";
import { ownerMatches, quoteTxt, relativeName, unquoteTxt } from "./shared/records";

const API = "https://api.vultr.com/v2";
const TTL = 300;
const PAGE_SIZE = 100;

const recordSchema = z.object({ id: z.string(), type: z.string(), name: z.string(), data: z.string() });
const pageSchema = z.object({
  records: z.array(recordSchema),
  meta: z.object({ links: z.object({ next: z.string().optional() }).optional() }).optional(),
});

const api = upstream(
  "Vultr",
  z
    .object({ error: z.string(), message: z.string() })
    .partial()
    .transform(({ error, message }) => [error, message].filter(Boolean).join(": ")),
);

export const vultr = defineProvider({
  type: "vultr",
  label: "Vultr",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "api_key", label: "API Key", secret: true },
  ],
  create({ zone_name: zone, api_key }) {
    const records = `${API}/domains/${encodeURIComponent(zone)}/records`;
    const headers = { Authorization: `Bearer ${api_key}` };

    /** TXT records carrying `value` at `fqdn`; Vultr stores TXT data quoted and pages by cursor. */
    const find = (fqdn: string, value: string) =>
      paginate<z.infer<typeof recordSchema>, string | undefined>(undefined, async (cursor) => {
        const query = new URLSearchParams({ per_page: String(PAGE_SIZE), ...(cursor !== undefined && { cursor }) });
        const page = await api.json(pageSchema, `${records}?${query}`, { headers });
        const items = page.records.filter((r) => r.type === "TXT" && ownerMatches(r.name, fqdn, zone) && unquoteTxt(r.data) === value);
        return { items, next: page.meta?.links?.next || undefined };
      });

    return {
      async addTxtRecord(fqdn, value) {
        const name = relativeName(fqdn, zone);
        if ((await find(fqdn, value)).length > 0) return;
        await api.send(records, { method: "POST", headers, body: JSON.stringify({ name, type: "TXT", data: quoteTxt(value), ttl: TTL, priority: 0 }) });
      },

      async removeTxtRecord(fqdn, value) {
        relativeName(fqdn, zone);
        const matches = await find(fqdn, value);
        await Promise.all(matches.map((r) => api.send(`${records}/${encodeURIComponent(r.id)}`, { method: "DELETE", headers })));
      },
    };
  },
});
