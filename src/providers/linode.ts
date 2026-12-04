import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { paginate } from "./shared/paginate";
import { ownerMatches, relativeName } from "./shared/records";

const API = "https://api.linode.com/v4";
const TTL = 300;
const PAGE_SIZE = 500;

const recordSchema = z.object({ id: z.number(), type: z.string(), name: z.string(), target: z.string() });
const pageSchema = z.object({ data: z.array(recordSchema), pages: z.number() });

const api = upstream(
  "Linode",
  z.object({ errors: z.array(z.object({ reason: z.string() })) }).transform(({ errors }) => errors.map((error) => error.reason).join("; ")),
);

export const linode = defineProvider({
  type: "linode",
  label: "Akamai Cloud / Linode DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "domain_id", label: "Domain ID", secret: false, hint: "Numeric ID of the domain in the Linode API" },
    { name: "api_token", label: "API Token (domains:read_write)", secret: true },
  ],
  create({ zone_name: zone, domain_id, api_token }) {
    const records = `${API}/domains/${encodeURIComponent(domain_id)}/records`;
    const auth = { Authorization: `Bearer ${api_token}` };

    /** TXT records of the domain carrying `value` at `fqdn` (Linode lists apex records with an empty name). */
    const find = (fqdn: string, value: string) =>
      paginate(1, async (page) => {
        const query = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE) });
        const body = await api.json(pageSchema, `${records}?${query}`, { headers: { ...auth, "X-Filter": JSON.stringify({ type: "TXT" }) } });
        const items = body.data.filter((r) => r.type === "TXT" && ownerMatches(r.name, fqdn, zone) && r.target === value);
        return { items, next: page < body.pages ? page + 1 : undefined };
      });

    return {
      async addTxtRecord(fqdn, value) {
        // At the apex the record is named by the domain itself; Linode rejects an empty name.
        const name = relativeName(fqdn, zone, zone);
        if ((await find(fqdn, value)).length > 0) return;
        await api.send(records, { method: "POST", headers: auth, body: JSON.stringify({ type: "TXT", name, target: value, ttl_sec: TTL }) });
      },

      async removeTxtRecord(fqdn, value) {
        relativeName(fqdn, zone);
        const matches = await find(fqdn, value);
        await Promise.all(matches.map((r) => api.send(`${records}/${r.id}`, { method: "DELETE", headers: auth })));
      },
    };
  },
});
