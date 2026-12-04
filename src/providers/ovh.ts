import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { createClientCredentialsTokenProvider, type TokenProvider } from "./shared/oauth";
import { relativeName } from "./shared/records";
import { ProviderError } from "./types";

/** TTL of a new record; existing records keep theirs. */
const TTL = 300;

/** OVHcloud API regions supported by this adapter: `api_region` selects the token and API hosts. */
const REGIONS: Record<string, { tokenUrl: string; api: string }> = {
  eu: { tokenUrl: "https://www.ovh.com/auth/oauth2/token", api: "https://api.eu.ovhcloud.com/v1" },
  ca: { tokenUrl: "https://ca.ovh.com/auth/oauth2/token", api: "https://api.ca.ovhcloud.com/v1" },
};

/** The fields of a `/domain/zone/{zone}/record` entry this adapter reads. */
const recordSchema = z.object({ id: z.number(), fieldType: z.string(), subDomain: z.string(), target: z.string() });

const api = upstream("OVHcloud", z.object({ message: z.string() }).transform((body) => body.message));

export const ovh = defineProvider({
  type: "ovh",
  label: "OVHcloud DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "api_region", label: "API Region", secret: false, hint: '"eu" or "ca"' },
    { name: "client_id", label: "Client ID", secret: false },
    { name: "client_secret", label: "Client Secret", secret: true },
  ],
  create({ zone_name: zone, api_region, client_id, client_secret }) {
    let token: TokenProvider | undefined;

    /** The region is checked on first use, so `create` never throws. */
    const region = () => {
      const found = Object.hasOwn(REGIONS, api_region) ? REGIONS[api_region] : undefined;
      if (!found) throw new ProviderError('OVHcloud API region must be "eu" or "ca"');
      return found;
    };
    const auth = async () => {
      token ??= createClientCredentialsTokenProvider({ name: "OVHcloud", tokenUrl: region().tokenUrl, clientId: client_id, clientSecret: client_secret, scope: "all" });
      return { Authorization: `Bearer ${await token()}` };
    };
    const zoneUrl = () => `${region().api}/domain/zone/${encodeURIComponent(zone)}`;

    /** TXT records at the relative `subDomain` (empty at the apex) whose literal `target` is `value`. */
    async function find(subDomain: string, value: string) {
      const headers = await auth();
      // The listing returns ids only, so each record is read back.
      const ids = await api.json(z.array(z.number()), `${zoneUrl()}/record?${new URLSearchParams({ fieldType: "TXT", subDomain })}`, { headers });
      const records = await Promise.all(ids.map((id) => api.json(recordSchema, `${zoneUrl()}/record/${id}`, { headers })));
      return records.filter((r) => r.fieldType === "TXT" && r.subDomain === subDomain && r.target === value);
    }

    /**
     * Rebuild the zone file; without it a written record is not served. It ends every operation, also
     * when no write was needed, so a retry repairs a refresh that failed after a successful write.
     */
    const refresh = async () => api.send(`${zoneUrl()}/refresh`, { method: "POST", headers: await auth() });

    return {
      async addTxtRecord(fqdn, value) {
        const subDomain = relativeName(fqdn, zone, "");
        if ((await find(subDomain, value)).length === 0) {
          await api.send(`${zoneUrl()}/record`, { method: "POST", headers: await auth(), body: JSON.stringify({ fieldType: "TXT", subDomain, target: value, ttl: TTL }) });
        }
        await refresh();
      },

      async removeTxtRecord(fqdn, value) {
        const subDomain = relativeName(fqdn, zone, "");
        const headers = await auth();
        for (const record of await find(subDomain, value)) {
          await api.send(`${zoneUrl()}/record/${record.id}`, { method: "DELETE", headers });
        }
        await refresh();
      },
    };
  },
});
