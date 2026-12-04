# Akamai Cloud / Linode DNS (`type: linode`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/linode.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone, e.g. `example.com` |
| `domain_id` | no | required; numeric ID of that domain in the Linode API |
| `api_token` | yes | required; token with `domains:read_write` |

- **Names:** records are created with the owner relative to the zone; at the apex the zone name itself is used because the API rejects an empty `name`. A listed record matches through the shared `ownerMatches`: the relative owner, the absolute name, or `""` / `@` at the apex (Linode lists apex records with an empty `name`).
- **present:** list `GET /v4/domains/{domain_id}/records?page=N&page_size=500` with `X-Filter: {"type":"TXT"}`; create with `POST /v4/domains/{domain_id}/records` `{type: "TXT", name: <relative>, target: value, ttl_sec: 300}` only when no listed record at that owner already carries `value`. `target` is the literal TXT value (no quotes).
- **cleanup:** list the same way and `DELETE /records/{id}` for every record at the owner whose `target` equals `value`. Records with other values are untouched; a missing value means no write.
- **Pagination:** request pages 1..`pages` from the response, up to 20 pages.
- Errors are non-2xx responses; `errors[].reason` is passed on.
