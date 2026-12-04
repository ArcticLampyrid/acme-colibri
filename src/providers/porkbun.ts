import { z } from "zod";
import { defineProvider } from "./define";
import { isRejection, upstream } from "./shared/http";
import { ownerMatches, relativeName, sameTxt } from "./shared/records";

const API = "https://api.porkbun.com/api/json/v3";
const TTL = "300";

/** Porkbun reports failures in the body as well as with a status code: a response without this status is an API error. */
const successSchema = z.object({ status: z.literal("SUCCESS") });
const recordSchema = z.object({ id: z.string(), name: z.string(), type: z.string(), content: z.string() });
const lookupSchema = successSchema.extend({ records: z.array(recordSchema) });

const api = upstream("Porkbun", z.object({ message: z.string() }).transform((body) => body.message));

export const porkbun = defineProvider({
  type: "porkbun",
  label: "Porkbun",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "api_key", label: "API Key", secret: true },
    { name: "secret_api_key", label: "Secret API Key", secret: true },
  ],
  create({ zone_name: zone, api_key, secret_api_key }) {
    const credentials = { apikey: api_key, secretapikey: secret_api_key };
    const domain = encodeURIComponent(zone);

    /** TXT records carrying `value` at `fqdn`, from the (unpaginated) by-name lookup; the apex has no name segment. */
    const find = async (fqdn: string, value: string) => {
      const name = relativeName(fqdn, zone, "");
      const lookup = `${API}/dns/retrieveByNameType/${domain}/TXT${name === "" ? "" : `/${encodeURIComponent(name)}`}`;
      const { records } = await api.json(lookupSchema, lookup, { method: "POST", body: JSON.stringify(credentials) });
      return records.filter((r) => r.type === "TXT" && ownerMatches(r.name, fqdn, zone) && sameTxt(r.content, value));
    };

    return {
      async addTxtRecord(fqdn, value) {
        if ((await find(fqdn, value)).length > 0) return;
        const name = relativeName(fqdn, zone, "");
        try {
          const body = JSON.stringify({ ...credentials, name, type: "TXT", content: value, ttl: TTL });
          await api.json(successSchema, `${API}/dns/create/${domain}`, { method: "POST", body });
        } catch (e) {
          // A refused create may be a duplicate: success only once a read confirms the value.
          if (isRejection(e) && (await find(fqdn, value)).length > 0) return;
          throw e;
        }
      },

      async removeTxtRecord(fqdn, value) {
        const matches = await find(fqdn, value);
        await Promise.all(
          matches.map((r) => api.json(successSchema, `${API}/dns/delete/${domain}/${encodeURIComponent(r.id)}`, { method: "POST", body: JSON.stringify(credentials) })),
        );
      },
    };
  },
});
