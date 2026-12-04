import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { paginate } from "./shared/paginate";
import { ownerMatches, relativeName, sameTxt } from "./shared/records";

const API = "https://api.dnsimple.com/v2";
const TTL = 300;
const PAGE_SIZE = 100;

const recordSchema = z.object({ id: z.number(), type: z.string(), name: z.string(), content: z.string() });
const pageSchema = z.object({ data: z.array(recordSchema), pagination: z.object({ total_pages: z.number() }) });

const api = upstream("DNSimple", z.object({ message: z.string() }).transform((body) => body.message));

export const dnsimple = defineProvider({
  type: "dnsimple",
  label: "DNSimple",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "account_id", label: "Account ID", secret: false, hint: "Numeric account ID (not the account e-mail)" },
    { name: "api_token", label: "OAuth Access Token", secret: true },
  ],
  create({ zone_name: zone, account_id, api_token }) {
    const records = `${API}/${encodeURIComponent(account_id)}/zones/${encodeURIComponent(zone)}/records`;
    const headers = { Authorization: `Bearer ${api_token}` };

    /**
     * TXT records carrying `value` at the relative `name` (empty at the apex). DNSimple serializes
     * unquoted content, so a value may be read back in quoted form.
     */
    const find = (fqdn: string, name: string, value: string) =>
      paginate(1, async (page) => {
        const query = new URLSearchParams({ type: "TXT", name, per_page: String(PAGE_SIZE), page: String(page) });
        const body = await api.json(pageSchema, `${records}?${query}`, { headers });
        const items = body.data.filter((r) => r.type === "TXT" && ownerMatches(r.name, fqdn, zone) && sameTxt(r.content, value));
        return { items, next: page < body.pagination.total_pages ? page + 1 : undefined };
      });

    return {
      async addTxtRecord(fqdn, value) {
        const name = relativeName(fqdn, zone, "");
        if ((await find(fqdn, name, value)).length > 0) return;
        await api.send(records, { method: "POST", headers, body: JSON.stringify({ name, type: "TXT", content: value, ttl: TTL }) });
      },

      async removeTxtRecord(fqdn, value) {
        const matches = await find(fqdn, relativeName(fqdn, zone, ""), value);
        await Promise.all(matches.map((r) => api.send(`${records}/${r.id}`, { method: "DELETE", headers })));
      },
    };
  },
});
