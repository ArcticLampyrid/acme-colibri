import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { ownerMatches, relativeName } from "./shared/records";

const API = "https://api.netlify.com/api/v1";
const TTL = 300;

const recordSchema = z.object({ id: z.string(), hostname: z.string(), type: z.string(), value: z.string(), managed: z.boolean().optional() });

const api = upstream("Netlify", z.object({ message: z.string() }).transform((body) => body.message));

export const netlify = defineProvider({
  type: "netlify",
  label: "Netlify DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "zone_id", label: "DNS Zone ID", secret: false, hint: "Netlify DNS zone ID (not the domain name)" },
    { name: "api_token", label: "Personal Access Token", secret: true },
  ],
  create({ zone_name: zone, zone_id, api_token }) {
    const records = `${API}/dns_zones/${encodeURIComponent(zone_id)}/dns_records`;
    const headers = { Authorization: `Bearer ${api_token}` };

    /** TXT records carrying `value` at `fqdn`; one response holds the zone, managed (`NETLIFY`) records excluded. */
    const find = async (fqdn: string, value: string) => {
      relativeName(fqdn, zone);
      const all = await api.json(z.array(recordSchema), records, { headers });
      return all.filter((r) => r.type === "TXT" && !r.managed && ownerMatches(r.hostname, fqdn, zone) && r.value === value);
    };

    return {
      async addTxtRecord(fqdn, value) {
        if ((await find(fqdn, value)).length > 0) return;
        await api.send(records, { method: "POST", headers, body: JSON.stringify({ hostname: fqdn, type: "TXT", value, ttl: TTL }) });
      },

      async removeTxtRecord(fqdn, value) {
        const matches = await find(fqdn, value);
        await Promise.all(matches.map((r) => api.send(`${records}/${encodeURIComponent(r.id)}`, { method: "DELETE", headers })));
      },
    };
  },
});
