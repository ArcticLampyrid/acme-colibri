import { z } from "zod";
import { defineProvider } from "./define";
import { upstream, UpstreamError } from "./shared/http";
import { paginate } from "./shared/paginate";
import { ownerMatches, relativeName, sameTxt } from "./shared/records";

const API = "https://api.godaddy.com/v3";
const TTL = 600;
const PAGE_SIZE = 100;

const recordSchema = z.object({ recordId: z.string(), name: z.string(), type: z.string(), data: z.string() });
/** `totalPages` is reported on request (`totalRequired`) and absent from an empty result. */
const pageSchema = z.object({ items: z.array(recordSchema), totalPages: z.number().optional() });

const api = upstream("GoDaddy", z.object({ message: z.string() }).transform((body) => body.message));

export const godaddyv3 = defineProvider({
  type: "godaddyv3",
  label: "GoDaddy Domains v3",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "personal_access_token", label: "Personal Access Token", secret: true },
  ],
  create({ zone_name: zone, personal_access_token }) {
    const records = `${API}/domains/zones/${encodeURIComponent(zone)}/dns-records`;
    const headers = { Authorization: `Bearer ${personal_access_token}` };

    /** TXT records carrying `value` (stored literally, possibly read back quoted) at `fqdn`. */
    const find = (fqdn: string, value: string) =>
      paginate(1, async (page) => {
        const query = new URLSearchParams({ type: "TXT", name: relativeName(fqdn, zone), page: String(page), pageSize: String(PAGE_SIZE), totalRequired: "true" });
        const body = await api.json(pageSchema, `${records}?${query}`, { headers });
        const items = body.items.filter((r) => r.type === "TXT" && ownerMatches(r.name, fqdn, zone) && sameTxt(r.data, value));
        return { items, next: page < (body.totalPages ?? 0) ? page + 1 : undefined };
      });

    return {
      async addTxtRecord(fqdn, value) {
        if ((await find(fqdn, value)).length > 0) return;
        try {
          await api.send(records, { method: "POST", headers, body: JSON.stringify({ name: relativeName(fqdn, zone), type: "TXT", data: value, ttl: TTL }) });
        } catch (e) {
          // A conflict is success only once a read confirms the value.
          if (e instanceof UpstreamError && e.status === 409 && (await find(fqdn, value)).length > 0) return;
          throw e;
        }
      },

      async removeTxtRecord(fqdn, value) {
        const matches = await find(fqdn, value);
        await Promise.all(matches.map((r) => api.send(`${records}/${encodeURIComponent(r.recordId)}`, { method: "DELETE", headers })));
      },
    };
  },
});
