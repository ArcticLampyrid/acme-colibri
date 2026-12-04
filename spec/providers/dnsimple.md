# DNSimple (`type: dnsimple`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/dnsimple.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone, e.g. `example.com` |
| `account_id` | no | required; numeric account ID (no `/whoami` lookup) |
| `api_token` | yes | required; OAuth access token for that account |

- **Names:** the API stores the owner relative to the zone and uses an empty `name` at the apex. A listed record matches when its `name` equals the relative owner (empty at the apex) or the absolute name.
- **present:** list `GET /v2/{account_id}/zones/{zone_name}/records?type=TXT&name=<relative>&per_page=100&page=N`; create with `POST /v2/{account_id}/zones/{zone_name}/records` `{name: <relative>, type: "TXT", content: value, ttl: 300}` only when no listed record at that owner already carries `value`. `content` is sent as the literal TXT value; DNSimple serializes unquoted content, so a read may return it quoted and it is compared with `sameTxt` (literal, or decoded with `unquoteTxt`).
- **cleanup:** list the same way and `DELETE /records/{id}` for every record at the owner whose `content` carries `value` (same comparison). Records with other values are untouched; a missing value means no write.
- **Pagination:** read pages 1..`pagination.total_pages` from the response, up to 20 pages. The exact `name` filter is used, never `name_like`.
- Errors are non-2xx responses; the API `message` is passed on.
