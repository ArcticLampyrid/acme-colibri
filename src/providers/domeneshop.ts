import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { ownerMatches, relativeName, sameTxt } from "./shared/records";

const API = "https://api.domeneshop.no/v0";
const TTL = 300;

const recordSchema = z.object({ id: z.number(), host: z.string(), type: z.string(), data: z.string(), ttl: z.number() });

const api = upstream(
  "Domeneshop",
  z
    .object({ message: z.string(), error: z.string() })
    .partial()
    .transform(({ message, error }) => [message, error].filter(Boolean).join(": ")),
);

export const domeneshop = defineProvider({
  type: "domeneshop",
  label: "Domeneshop",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "domain_id", label: "Domain ID", secret: false },
    { name: "api_token", label: "API Token", secret: true },
    { name: "api_secret", label: "API Secret", secret: true },
  ],
  create({ zone_name: zone, domain_id, api_token, api_secret }) {
    const records = `${API}/domains/${encodeURIComponent(domain_id)}/dns`;
    const headers = { Authorization: `Basic ${btoa(`${api_token}:${api_secret}`)}` };

    /** TXT records owned by `fqdn`; Domeneshop names the apex `@`. */
    const atOwner = async (fqdn: string) => {
      const query = new URLSearchParams({ host: relativeName(fqdn, zone, "@"), type: "TXT" });
      const all = await api.json(z.array(recordSchema), `${records}?${query}`, { headers });
      return all.filter((r) => r.type === "TXT" && ownerMatches(r.host, fqdn, zone));
    };

    return {
      async addTxtRecord(fqdn, value) {
        const owned = await atOwner(fqdn);
        if (owned.some((r) => sameTxt(r.data, value))) return;
        // A new value joins the existing TTL of the name; Domeneshop requires a multiple of 60 seconds.
        const ttl = owned.map((r) => r.ttl).find((t) => t > 0 && t % 60 === 0) ?? TTL;
        await api.send(records, { method: "POST", headers, body: JSON.stringify({ host: relativeName(fqdn, zone, "@"), type: "TXT", data: value, ttl }) });
      },

      async removeTxtRecord(fqdn, value) {
        for (const r of (await atOwner(fqdn)).filter((r) => sameTxt(r.data, value))) {
          await api.send(`${records}/${r.id}`, { method: "DELETE", headers });
        }
      },
    };
  },
});
