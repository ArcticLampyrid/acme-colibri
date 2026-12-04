import { z } from "zod";
import { defineProvider } from "./define";
import { upstream, UpstreamError } from "./shared/http";
import { ownerMatches, relativeName, sameTxt } from "./shared/records";

const API = "https://api.hosting.ionos.com/dns/v1";
const TTL = 300;

const recordSchema = z.object({ id: z.string(), name: z.string(), type: z.string(), content: z.string(), disabled: z.boolean().optional() });
const zoneSchema = z.object({ records: z.array(recordSchema) });

const api = upstream(
  "IONOS",
  z
    .object({ message: z.string(), errorMessage: z.string() })
    .partial()
    .transform(({ message, errorMessage }) => [message, errorMessage].filter(Boolean).join(": ")),
);

export const ionos = defineProvider({
  type: "ionos",
  label: "IONOS Hosting DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "zone_id", label: "Zone ID", secret: false },
    { name: "api_key", label: "API Key (prefix.secret)", secret: true },
  ],
  create({ zone_name: zone, zone_id, api_key }) {
    const zoneUrl = `${API}/zones/${encodeURIComponent(zone_id)}`;
    const headers = { "X-API-Key": api_key };

    /** TXT records carrying `value` at `fqdn`; the exact name filter needs one request. */
    const find = async (fqdn: string, value: string) => {
      relativeName(fqdn, zone);
      const query = new URLSearchParams({ recordName: fqdn, recordType: "TXT" });
      const { records } = await api.json(zoneSchema, `${zoneUrl}?${query}`, { headers });
      return records.filter((r) => r.type === "TXT" && ownerMatches(r.name, fqdn, zone) && sameTxt(r.content, value));
    };
    /** A disabled record does not answer queries, so it does not satisfy a present. */
    const served = async (fqdn: string, value: string) => (await find(fqdn, value)).some((r) => r.disabled !== true);

    return {
      async addTxtRecord(fqdn, value) {
        if (await served(fqdn, value)) return;
        try {
          const body = JSON.stringify([{ name: fqdn, type: "TXT", content: value, ttl: TTL, disabled: false }]);
          await api.send(`${zoneUrl}/records`, { method: "POST", headers, body });
        } catch (e) {
          // A conflict is success only once a read confirms the value.
          if (e instanceof UpstreamError && e.status === 409 && (await served(fqdn, value))) return;
          throw e;
        }
      },

      async removeTxtRecord(fqdn, value) {
        const matches = await find(fqdn, value);
        await Promise.all(matches.map((r) => api.send(`${zoneUrl}/records/${encodeURIComponent(r.id)}`, { method: "DELETE", headers })));
      },
    };
  },
});
