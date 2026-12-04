import { z } from "zod";
import { defineProvider } from "./define";
import { notFound, upstream } from "./shared/http";
import { quoteTxt, relativeName, unquoteTxt } from "./shared/records";

const API = "https://api.gandi.net/v5/livedns/domains";

const rrsetSchema = z.object({ rrset_values: z.array(z.string()) });

const api = upstream("Gandi LiveDNS", z.object({ message: z.string() }).transform((body) => body.message));

export const gandiv5 = defineProvider({
  type: "gandiv5",
  label: "Gandi LiveDNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "personal_access_token", label: "Personal Access Token (dns:domainverify + LiveDNS read/write)", secret: true },
  ],
  create({ zone_name: zone, personal_access_token }) {
    const headers = { Authorization: `Bearer ${personal_access_token}` };
    // Normalized names are URL-safe as they are; the apex is addressed as `@`.
    const domainUrl = `${API}/${zone}`;
    const name = (fqdn: string) => relativeName(fqdn, zone);

    /** Stored values of the TXT RRset (empty when there is none). */
    const read = async (fqdn: string) =>
      (await api.json(rrsetSchema, `${domainUrl}/records/${name(fqdn)}/TXT`, { headers }).catch(notFound))?.rrset_values ?? [];

    return {
      async addTxtRecord(fqdn, value) {
        if ((await read(fqdn)).some((v) => unquoteTxt(v) === value)) return;
        // The verification endpoint adds one value and never replaces the RRset.
        await api.send(`${domainUrl}/verification/${name(fqdn)}/TXT`, { method: "POST", headers, body: JSON.stringify({ rrset_values: [quoteTxt(value)] }) });
      },

      async removeTxtRecord(fqdn, value) {
        // Remove the stored representation; 200 while other values remain, 204 when the RRset disappears.
        const matches = (await read(fqdn)).filter((v) => unquoteTxt(v) === value);
        if (matches.length === 0) return;
        await api.send(`${domainUrl}/records/${name(fqdn)}/TXT`, { method: "PATCH", headers, body: JSON.stringify({ remove_rrset_values: matches }) });
      },
    };
  },
});
