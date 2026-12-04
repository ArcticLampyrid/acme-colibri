import { z } from "zod";
import { defineProvider } from "./define";
import { upstream } from "./shared/http";
import { paginate } from "./shared/paginate";
import { quoteTxt, relativeName, unquoteTxt } from "./shared/records";

const API = "https://api.scaleway.com/domain/v2beta1/dns-zones";
const TTL = 300;
const PAGE_SIZE = 100;

/** A record of the zone; `name` is relative, with an empty string for the apex. */
const recordSchema = z.object({ name: z.string(), type: z.string(), data: z.string() });
const pageSchema = z.object({ records: z.array(recordSchema) });

const api = upstream("Scaleway", z.object({ message: z.string() }).transform((body) => body.message));

export const scaleway = defineProvider({
  type: "scaleway",
  label: "Scaleway DNS",
  fields: [
    { name: "zone_name", label: "Zone Name", secret: false, format: "domain" },
    { name: "secret_key", label: "Secret Key (DNS read/write)", secret: true },
  ],
  create({ zone_name: zone, secret_key }) {
    const recordsUrl = `${API}/${encodeURIComponent(zone)}/records`;
    const headers = { "X-Auth-Token": secret_key };
    /** Change records where they are; never create the zone, and skip the full record list in the response. */
    const patch = (changes: unknown[]) =>
      api.send(recordsUrl, { method: "PATCH", headers, body: JSON.stringify({ changes, return_all_records: false, disallow_new_zone_creation: true }) });

    /**
     * Stored data of the TXT records at the relative `name` that carry `value`. The owner is checked
     * again: the empty apex name is no filter, so the apex listing holds every TXT record of the zone.
     */
    const find = (name: string, value: string) =>
      paginate(1, async (page) => {
        const query = new URLSearchParams({ name, type: "TXT", page: String(page), page_size: String(PAGE_SIZE) });
        const { records } = await api.json(pageSchema, `${recordsUrl}?${query}`, { headers });
        const items = records.filter((r) => r.type === "TXT" && r.name === name && unquoteTxt(r.data) === value).map((r) => r.data);
        return { items, next: records.length < PAGE_SIZE ? undefined : page + 1 };
      });

    return {
      async addTxtRecord(fqdn, value) {
        const name = relativeName(fqdn, zone, "");
        if ((await find(name, value)).length > 0) return;
        await patch([{ add: { records: [{ name, type: "TXT", data: quoteTxt(value), ttl: TTL }] } }]);
      },

      async removeTxtRecord(fqdn, value) {
        const name = relativeName(fqdn, zone, "");
        // `data` is required: each change deletes only one matching value, never the whole set.
        const data = [...new Set(await find(name, value))];
        if (data.length > 0) await patch(data.map((d) => ({ delete: { id_fields: { name, type: "TXT", data: d } } })));
      },
    };
  },
});
