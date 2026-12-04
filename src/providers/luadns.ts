import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { paginate } from "./shared/paginate";
import { ownerMatches, relativeName, sameTxt } from "./shared/records";

const API = "https://api.luadns.com/v1";
const TTL = 300;
const PAGE_SIZE = 100;

const recordSchema = z.object({ id: z.number(), name: z.string(), type: z.string(), content: z.string(), ttl: z.number() });

const api = upstream(
  "LuaDNS",
  z
    .object({ message: z.string(), error: z.string() })
    .partial()
    .transform(({ message, error }) => [message, error].filter(Boolean).join(": ")),
);

export const luadns = defineProvider({
  type: "luadns",
  label: "LuaDNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "zone_id", label: "Zone ID", secret: false },
    { name: "email", label: "Account Email", secret: false },
    { name: "api_key", label: "API Key", secret: true, hint: "enable API access and prefer a zone-restricted key" },
  ],
  create({ zone_name: zone, zone_id, email, api_key }) {
    const records = `${API}/zones/${encodeURIComponent(zone_id)}/records`;
    const headers = { Authorization: `Basic ${btoa(`${email}:${api_key}`)}` };

    /** TXT records owned by `fqdn`, read from the whole zone page by page. */
    const atOwner = (fqdn: string) => {
      relativeName(fqdn, zone);
      return paginate(1, async (page) => {
        const query = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
        const batch = await api.json(z.array(recordSchema), `${records}?${query}`, { headers });
        return { items: batch.filter((r) => r.type === "TXT" && ownerMatches(r.name, fqdn, zone)), next: batch.length < PAGE_SIZE ? undefined : page + 1 };
      });
    };

    return {
      async addTxtRecord(fqdn, value) {
        const owned = await atOwner(fqdn);
        if (owned.some((r) => sameTxt(r.content, value))) return;
        // A new value joins the existing TTL of the name, if any.
        await api.send(records, { method: "POST", headers, body: JSON.stringify({ name: `${fqdn}.`, type: "TXT", content: value, ttl: owned[0]?.ttl ?? TTL }) });
      },

      async removeTxtRecord(fqdn, value) {
        for (const r of (await atOwner(fqdn)).filter((r) => sameTxt(r.content, value))) {
          await api.send(`${records}/${r.id}`, { method: "DELETE", headers });
        }
      },
    };
  },
});
