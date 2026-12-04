import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { paginate } from "./shared/paginate";
import { ownerMatches, relativeName } from "./shared/records";

const API = "https://api.digitalocean.com/v2";
const TTL = 300;
const PAGE_SIZE = 200;

const recordSchema = z.object({ id: z.number(), type: z.string(), name: z.string(), data: z.string() });
const pageSchema = z.object({
  domain_records: z.array(recordSchema),
  links: z.object({ pages: z.object({ next: z.string().optional() }).optional() }).optional(),
});

const api = upstream("DigitalOcean", z.object({ message: z.string() }).transform((body) => body.message));

export const digitalocean = defineProvider({
  type: "digitalocean",
  label: "DigitalOcean",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "api_token", label: "Personal Access Token (domain:read, domain:create, domain:delete)", secret: true },
  ],
  create({ zone_name: zone, api_token }) {
    const records = `${API}/domains/${encodeURIComponent(zone)}/records`;
    const headers = { Authorization: `Bearer ${api_token}` };

    /** TXT records carrying `value` at `fqdn`; the `name` filter takes the absolute name, pages link to the next. */
    const find = (fqdn: string, value: string) =>
      paginate(`${records}?${new URLSearchParams({ type: "TXT", name: fqdn, per_page: String(PAGE_SIZE) })}`, async (url) => {
        const page = await api.json(pageSchema, url, { headers });
        const items = page.domain_records.filter((r) => r.type === "TXT" && ownerMatches(r.name, fqdn, zone) && r.data === value);
        return { items, next: page.links?.pages?.next };
      });

    return {
      async addTxtRecord(fqdn, value) {
        const name = relativeName(fqdn, zone);
        if ((await find(fqdn, value)).length > 0) return;
        await api.send(records, { method: "POST", headers, body: JSON.stringify({ type: "TXT", name, data: value, ttl: TTL }) });
      },

      async removeTxtRecord(fqdn, value) {
        relativeName(fqdn, zone);
        const matches = await find(fqdn, value);
        await Promise.all(matches.map((r) => api.send(`${records}/${r.id}`, { method: "DELETE", headers })));
      },
    };
  },
});
