import { z } from "zod";
import { defineProvider } from "./define";
import { isRejection, upstream } from "./shared/http";
import { ownerMatches, relativeName, sameTxt } from "./shared/records";

const API = "https://api.bunny.net/dnszone";
const TTL = 300;
/** bunny.net's numeric record type for TXT. */
const TXT = 3;

const recordSchema = z.object({ Id: z.number(), Type: z.number(), Name: z.string(), Value: z.string() });
const zoneSchema = z.object({ Records: z.array(recordSchema) });

const api = upstream(
  "bunny.net",
  z
    .object({ Message: z.string(), message: z.string() })
    .partial()
    .transform(({ Message, message }) => [Message, message].filter(Boolean).join(": ")),
);

export const bunny = defineProvider({
  type: "bunny",
  label: "bunny.net DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "zone_id", label: "Zone ID", secret: false },
    { name: "api_key", label: "API Key", secret: true },
  ],
  create({ zone_name: zone, zone_id, api_key }) {
    const zoneUrl = `${API}/${encodeURIComponent(zone_id)}`;
    const headers = { AccessKey: api_key };

    /** TXT records carrying `value` at `fqdn`; the zone read returns every record. */
    const find = async (fqdn: string, value: string) => {
      relativeName(fqdn, zone);
      const { Records } = await api.json(zoneSchema, zoneUrl, { headers });
      return Records.filter((r) => r.Type === TXT && ownerMatches(r.Name, fqdn, zone) && sameTxt(r.Value, value));
    };

    return {
      async addTxtRecord(fqdn, value) {
        if ((await find(fqdn, value)).length > 0) return;
        try {
          // This PUT adds one record; it does not replace the TXT set.
          const body = JSON.stringify({ Type: TXT, Name: relativeName(fqdn, zone, ""), Value: value, Ttl: TTL });
          await api.send(`${zoneUrl}/records`, { method: "PUT", headers, body });
        } catch (e) {
          // A refused create may be a duplicate: success only once a read confirms the value.
          if (isRejection(e) && (await find(fqdn, value)).length > 0) return;
          throw e;
        }
      },

      async removeTxtRecord(fqdn, value) {
        const matches = await find(fqdn, value);
        await Promise.all(matches.map((r) => api.send(`${zoneUrl}/records/${r.Id}`, { method: "DELETE", headers })));
      },
    };
  },
});
