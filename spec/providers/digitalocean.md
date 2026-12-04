# DigitalOcean (`type: digitalocean`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/digitalocean.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone, e.g. `example.com` |
| `api_token` | yes | required; DigitalOcean personal access token with `domain:read` (list), `domain:create` (present) and `domain:delete` (cleanup) |

- **Names:** the API stores the owner relative to the zone and uses `@` at the apex. The `name` query filter requires the fully qualified name. A returned record matches when its `name` equals the relative owner (`@` at the apex) or the absolute name.
- **present:** list `GET /v2/domains/{zone_name}/records?type=TXT&name={fqdn}&per_page=200`; create with `POST /v2/domains/{zone_name}/records` `{type: "TXT", name: <relative>, data: value, ttl: 300}` only when no listed record at that owner already carries `value`. `data` is the literal TXT value (no quotes).
- **cleanup:** list the same way and `DELETE /records/{id}` for every record at the owner whose `data` equals `value`. Records with other values are untouched; a missing value means no write.
- **Pagination:** follow `links.pages.next` (absolute URL) up to 20 pages.
- Errors are non-2xx responses; the API `message` is passed on.
