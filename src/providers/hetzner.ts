import { z } from "zod";
import { defineProvider } from "./define";
import { notFound, upstream } from "./shared/http";
import { quoteTxt, relativeName, unquoteTxt } from "./shared/records";
import { ProviderError } from "./types";

const API = "https://api.hetzner.cloud/v1";
/** TTL used when the RRset is created; an existing set keeps its TTL. */
const TTL = 300;
const POLL_INTERVAL_MS = 250;
const MAX_POLLS = 12;

const rrsetSchema = z.object({ rrset: z.object({ records: z.array(z.object({ value: z.string() })) }) });
/** A failed action (`status: "error"`) arrives inside a 2xx body: a response with another status is an API error. */
const actionSchema = z.object({ action: z.object({ id: z.number(), status: z.enum(["running", "success"]) }) });

const api = upstream(
  "Hetzner Cloud",
  z
    .object({
      error: z.object({ message: z.string() }),
      action: z.object({ error: z.object({ code: z.string(), message: z.string() }) }),
    })
    .partial()
    .transform(({ error, action }) => [error?.message, action?.error.code, action?.error.message].filter(Boolean).join(": ")),
);

export const hetzner = defineProvider({
  type: "hetzner",
  label: "Hetzner Cloud DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "api_token", label: "API Token (Cloud project, DNS read/write)", secret: true },
  ],
  create({ zone_name: zone, api_token }) {
    const headers = { Authorization: `Bearer ${api_token}` };
    // Normalized names are URL-safe as they are; the apex is addressed as `@`.
    const rrsetUrl = (fqdn: string) => `${API}/zones/${zone}/rrsets/${relativeName(fqdn, zone)}/TXT`;

    /** Stored values of the TXT RRset, or `undefined` when the name has none. */
    const read = async (fqdn: string) =>
      (await api.json(rrsetSchema, rrsetUrl(fqdn), { headers }).catch(notFound))?.rrset.records.map((r) => r.value);

    /** Start a per-value RRset action and poll it until it finishes; a failed action is an API error. */
    async function run(fqdn: string, action: "add_records" | "remove_records", payload: unknown): Promise<void> {
      let { action: state } = await api.json(actionSchema, `${rrsetUrl(fqdn)}/actions/${action}`, { method: "POST", headers, body: JSON.stringify(payload) });
      for (let poll = 0; state.status === "running"; poll++) {
        if (poll === MAX_POLLS) throw new ProviderError("Hetzner Cloud DNS action did not finish in time");
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
        ({ action: state } = await api.json(actionSchema, `${API}/actions/${state.id}`, { headers }));
      }
    }

    return {
      async addTxtRecord(fqdn, value) {
        const stored = await read(fqdn);
        if (stored?.some((v) => unquoteTxt(v) === value)) return;
        const records = [{ value: quoteTxt(value) }];
        // `ttl` only applies when the action creates the RRset.
        await run(fqdn, "add_records", stored ? { records } : { records, ttl: TTL });
      },

      async removeTxtRecord(fqdn, value) {
        // Remove the stored representation, so sibling values stay untouched.
        const matches = ((await read(fqdn)) ?? []).filter((v) => unquoteTxt(v) === value);
        if (matches.length > 0) await run(fqdn, "remove_records", { records: matches.map((v) => ({ value: v })) });
      },
    };
  },
});
