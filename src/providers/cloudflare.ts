import { z } from "zod";
import { defineProvider } from "./define";
import { upstream, UpstreamError } from "./shared/http";
import { unquoteTxt } from "./shared/records";

const API = "https://api.cloudflare.com/client/v4";
const TTL = 120;
/** Cloudflare error codes meaning "this exact record already exists". */
const ALREADY_EXISTS = new Set([81057, 81058]);

/** Every response is an envelope; one without `success: true` is an API error, also when it is 2xx. */
const successSchema = z.object({ success: z.literal(true) });
const listSchema = successSchema.extend({ result: z.array(z.object({ id: z.string(), content: z.string() })) });
const errorSchema = z.object({ errors: z.array(z.object({ code: z.number(), message: z.string() })) });

const api = upstream(
  "Cloudflare",
  errorSchema.transform(({ errors }) => errors.map((error) => error.message).join("; ")),
);

export const cloudflare = defineProvider({
  type: "cloudflare",
  label: "Cloudflare",
  fields: [
    { name: "zone_id", label: "Zone ID", secret: false },
    { name: "api_token", label: "API Token (DNS:Edit)", secret: true },
  ],
  create({ zone_id, api_token }) {
    const records = `${API}/zones/${encodeURIComponent(zone_id)}/dns_records`;
    const headers = { Authorization: `Bearer ${api_token}` };

    return {
      async addTxtRecord(fqdn, value) {
        try {
          await api.json(successSchema, records, { method: "POST", headers, body: JSON.stringify({ type: "TXT", name: fqdn, content: value, ttl: TTL }) });
        } catch (e) {
          const errors = e instanceof UpstreamError ? (errorSchema.safeParse(e.body).data?.errors ?? []) : [];
          if (errors.some((error) => ALREADY_EXISTS.has(error.code))) return;
          throw e;
        }
      },

      async removeTxtRecord(fqdn, value) {
        const query = new URLSearchParams({ type: "TXT", name: fqdn, per_page: "100" });
        const { result } = await api.json(listSchema, `${records}?${query}`, { headers });
        const matches = result.filter((record) => unquoteTxt(record.content) === value);
        await Promise.all(matches.map((record) => api.json(successSchema, `${records}/${encodeURIComponent(record.id)}`, { method: "DELETE", headers })));
      },
    };
  },
});
