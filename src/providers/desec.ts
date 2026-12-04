import { z } from "zod";
import { defineProvider } from "./define";
import { notFound, upstream } from "./shared/http";
import { relativeName } from "./shared/records";
import { presentationFormat, rrsetProvider } from "./shared/rrset";

const API = "https://desec.io/api/v1/domains";
/** deSEC raises the TTL to the domain minimum, so a plain default is enough. */
const TTL = 3600;

const rrsetSchema = z.object({ records: z.array(z.string()) });

const api = upstream("deSEC", z.object({ detail: z.string() }).transform((body) => body.detail));

export const desec = defineProvider({
  type: "desec",
  label: "deSEC",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "api_token", label: "API Token", secret: true },
  ],
  create({ zone_name: zone, api_token }) {
    // deSEC expects `Token`, not `Bearer`.
    const headers = { Authorization: `Token ${api_token}` };
    // Normalized names are URL-safe as they are; the apex is addressed as `@`.
    const collectionUrl = `${API}/${zone}/rrsets/`;
    const rrsetUrl = (fqdn: string) => `${collectionUrl}${relativeName(fqdn, zone)}/TXT/`;

    // The set is its `records` array; `PATCH` replaces the whole array, and an empty one deletes the set.
    return rrsetProvider<readonly string[], string>({
      codec: presentationFormat,
      read: async (fqdn) => (await api.json(rrsetSchema, rrsetUrl(fqdn), { headers }).catch(notFound))?.records,
      values: (records) => records,
      async write(fqdn, change) {
        if (change.kind === "create") {
          // `subname` is empty at the apex, where the URL uses `@`.
          const subname = relativeName(fqdn, zone, "");
          await api.send(collectionUrl, { method: "POST", headers, body: JSON.stringify({ subname, type: "TXT", ttl: TTL, records: change.values }) });
        } else {
          await api.send(rrsetUrl(fqdn), { method: "PATCH", headers, body: JSON.stringify({ records: change.kind === "replace" ? change.values : [] }) });
        }
      },
    });
  },
});
