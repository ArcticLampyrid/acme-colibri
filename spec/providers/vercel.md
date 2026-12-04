# Vercel DNS (`type: vercel`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/vercel.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; the authoritative zone, normalized without a final dot |
| `api_token` | yes | required; Bearer token with DNS read/write |
| `team_id` | no | optional; appended as `teamId` to every request |

- **Zone selection:** the zone is the path segment `/v{version}/domains/{zone_name}/records`; no zone discovery. `relativeName(fqdn, zone_name, "")` runs before every request, so an out-of-zone owner fails with `ProviderError` without an upstream call. The apex record name is `""`.
- **present:** the read API is v5, `GET /v5/domains/{zone_name}/records?limit=100`; `pagination.next` is passed back as `until` for at most 20 pages. If a TXT record at the owner already has the value (literal, or decoded with `unquoteTxt`), nothing is written. Otherwise the write API is v2, `POST /v2/domains/{zone_name}/records` with `{name, type: "TXT", value, ttl: 300}`.
- **cleanup:** `DELETE /v2/domains/{zone_name}/records/{id}` for every matching record listed by the v5 read; sibling values stay and a missing value is a no-op.
- When `team_id` is set, `teamId` is sent on every list, create and delete request.
- A `409` on add counts as success only when a re-read confirms the value; a 2xx body containing an `error` object is a failure.
- **Errors:** the nested `error.message` is passed on.
