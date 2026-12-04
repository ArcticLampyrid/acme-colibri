import { z } from "zod";
import { defineProvider } from "./define";
import { upstream, UpstreamError } from "./shared/http";
import { paginate } from "./shared/paginate";
import { ownerMatches, relativeName, sameTxt } from "./shared/records";

const API = "https://api.vercel.com";
const TTL = 300;
const PAGE_SIZE = 100;

/** Vercel can report a failure inside a 2xx body: a response with an `error` is an API error. */
const successSchema = z.object({ error: z.null().optional() });
/** The response to a mutation, which may be empty. */
const mutationSchema = z.union([z.literal(""), successSchema]);
const recordSchema = z.object({ id: z.string(), name: z.string(), type: z.string(), value: z.string() });
/** `pagination.next` is the `until` cursor of the next page. */
const pageSchema = successSchema.extend({
  records: z.array(recordSchema),
  pagination: z.object({ next: z.union([z.string(), z.number()]).nullish() }).nullish(),
});

const api = upstream("Vercel", z.object({ error: z.object({ message: z.string() }) }).transform((body) => body.error.message));

export const vercel = defineProvider({
  type: "vercel",
  label: "Vercel DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "api_token", label: "API Token", secret: true },
    { name: "team_id", label: "Team ID", secret: false, optional: true },
  ],
  create({ zone_name: zone, api_token, team_id: teamId }) {
    const domain = encodeURIComponent(zone);
    const headers = { Authorization: `Bearer ${api_token}` };
    /** An API URL with the query parameters that are set. Every request names the team, when one is configured. */
    const endpoint = (path: string, query: Record<string, string | undefined> = {}) => {
      const url = new URL(`${API}/${path}`);
      for (const [key, value] of Object.entries({ ...query, teamId })) if (value !== undefined) url.searchParams.set(key, value);
      return url;
    };

    /** TXT records carrying `value` at `fqdn`, read with the v5 API and its `until` cursor. */
    const find = (fqdn: string, value: string) => {
      relativeName(fqdn, zone);
      return paginate<z.infer<typeof recordSchema>, string | undefined>(undefined, async (until) => {
        const page = await api.json(pageSchema, endpoint(`v5/domains/${domain}/records`, { limit: String(PAGE_SIZE), until }), { headers });
        const items = page.records.filter((r) => r.type === "TXT" && ownerMatches(r.name, fqdn, zone) && sameTxt(r.value, value));
        const next = page.pagination?.next;
        return { items, next: next === undefined || next === null || next === "" ? undefined : String(next) };
      });
    };

    return {
      async addTxtRecord(fqdn, value) {
        if ((await find(fqdn, value)).length > 0) return;
        try {
          // Writes use the v2 API.
          const body = JSON.stringify({ name: relativeName(fqdn, zone, ""), type: "TXT", value, ttl: TTL });
          await api.json(mutationSchema, endpoint(`v2/domains/${domain}/records`), { method: "POST", headers, body });
        } catch (e) {
          // A conflict is success only once a read confirms the value.
          if (e instanceof UpstreamError && e.status === 409 && (await find(fqdn, value)).length > 0) return;
          throw e;
        }
      },

      async removeTxtRecord(fqdn, value) {
        const matches = await find(fqdn, value);
        await Promise.all(
          matches.map((r) => api.json(mutationSchema, endpoint(`v2/domains/${domain}/records/${encodeURIComponent(r.id)}`), { method: "DELETE", headers })),
        );
      },
    };
  },
});
