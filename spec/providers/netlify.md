# Netlify DNS (`type: netlify`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/netlify.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone, e.g. `example.com` |
| `zone_id` | no | required; Netlify DNS zone ID (not the domain name) |
| `api_token` | yes | required; Netlify personal access token with DNS access |

- **Names:** a record is identified by the full `hostname`, so the configured `zone_name` is used only for the ancestry check; at the apex the hostname is the zone name.
- **present:** list `GET /api/v1/dns_zones/{zone_id}/dns_records` (one array for the whole zone); create with `POST /api/v1/dns_zones/{zone_id}/dns_records` `{hostname: <fqdn>, type: "TXT", value: value, ttl: 300}` only when no ordinary TXT record has that hostname and `value`. `value` is the literal TXT value.
- **cleanup:** list the same way and `DELETE /dns_records/{id}` for every matching TXT record whose `value` equals `value`. Records with other values are untouched; a missing value means no write.
- Only `type: "TXT"` records that are not `managed` are considered; Netlify's own `NETLIFY` records are never read or deleted.
- Errors are non-2xx responses; the API `message` is passed on.
