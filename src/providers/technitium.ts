import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { ownerMatches, relativeName, sameTxt } from "./shared/records";

const TTL = 300;

/** Technitium signals failure in a 2xx body (`status: "error"` / `"invalid-token"`): a response without this status is an API error. */
const successSchema = z.object({ status: z.literal("ok") });
const recordSchema = z.object({ name: z.string(), type: z.string(), rData: z.object({ text: z.string() }) });
const listSchema = successSchema.extend({ response: z.object({ records: z.array(recordSchema) }) });

const api = upstream("Technitium", z.object({ errorMessage: z.string() }).transform((body) => body.errorMessage));

export const technitium = defineProvider({
  type: "technitium",
  label: "Technitium DNS Server",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "api_origin", label: "API Origin", secret: false, format: "https_base_url", hint: "e.g. https://dns.example.com" },
    { name: "api_token", label: "API Token", secret: true },
  ],
  create({ zone_name: zone, api_origin, api_token }) {
    const endpoint = `${api_origin.replace(/\/+$/, "")}/api/zones/records`;
    const headers = { Authorization: `Bearer ${api_token}`, "Content-Type": "application/x-www-form-urlencoded" };
    const post = <T>(schema: z.ZodType<T>, action: "get" | "add" | "delete", fields: Record<string, string>) =>
      api.json(schema, `${endpoint}/${action}`, { method: "POST", headers, body: new URLSearchParams({ zone, type: "TXT", ...fields }) });

    /** Stored texts of the TXT records at `fqdn` that carry `value`. */
    const find = async (fqdn: string, value: string) => {
      relativeName(fqdn, zone);
      const { response } = await post(listSchema, "get", { domain: fqdn, listZone: "false" });
      return response.records
        .filter((r) => r.type === "TXT" && ownerMatches(r.name, fqdn, zone) && sameTxt(r.rData.text, value))
        .map((r) => r.rData.text);
    };

    return {
      async addTxtRecord(fqdn, value) {
        if ((await find(fqdn, value)).length > 0) return;
        await post(successSchema, "add", { domain: fqdn, text: value, ttl: String(TTL), overwrite: "false" });
      },

      async removeTxtRecord(fqdn, value) {
        // Delete by the stored text: a quoted stored form must be named exactly to be removed.
        for (const text of new Set(await find(fqdn, value))) await post(successSchema, "delete", { domain: fqdn, text });
      },
    };
  },
});
