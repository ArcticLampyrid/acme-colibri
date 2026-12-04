# GoDaddy Domains v3 (`type: godaddyv3`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/godaddyv3.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; the authoritative zone, normalized without a final dot |
| `personal_access_token` | yes | required; scoped PAT with DNS read/write, not a v1 `sso-key` |

- **Zone selection:** the zone comes from the request path `/v3/domains/zones/{zone_name}/dns-records`; no zone lookup is made. `relativeName(fqdn, zone_name)` runs before every request, so an out-of-zone owner fails with `ProviderError` and no upstream call. The apex is the relative owner `@`; records returned as `@`, `""` or the apex FQDN are recognized.
- **present:** `GET .../dns-records?type=TXT&name={n}&page={p}&pageSize=100&totalRequired=true` reads pages 1..`totalPages` (a top-level field the API adds on request and omits for an empty result), at most 20. If a TXT record at the owner already has the value (literal, or decoded with `unquoteTxt`), nothing is written. Otherwise `POST .../dns-records` with `{name, type: "TXT", data: value, ttl: 600}`. v3 is synchronous and assigns an opaque `recordId`; v1 name/type replacement is never used.
- **cleanup:** read the matching records (all pages first), then `DELETE .../dns-records/{recordId}` for every record whose `data` equals the value. Sibling TXT values are untouched; a missing value is a no-op.
- A `409` on add counts as success only when a re-read confirms the value; otherwise it is reported as an error.
- **Errors:** non-2xx responses throw `UpstreamError` with the API `message`.
