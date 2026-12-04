# Vultr (`type: vultr`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/vultr.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone, e.g. `example.com` |
| `api_key` | yes | required; Vultr API key with DNS access |

- **Names:** the API stores the owner relative to the zone and uses `@` at the apex. A listed record matches through the shared `ownerMatches`: the relative owner, the absolute name, or `""` / `@` at the apex.
- **present:** list `GET /v2/domains/{zone_name}/records?per_page=100`; create with `POST /v2/domains/{zone_name}/records` `{name: <relative>, type: "TXT", data: <quoted value>, ttl: 300, priority: 0}` only when no listed record at that owner already carries `value`. Like lego, `data` is DNS presentation format (`quoteTxt`), and recorded data is compared after `unquoteTxt`.
- **cleanup:** list the same way and `DELETE /records/{id}` for every record at the owner whose unquoted `data` equals `value`. Records with other values are untouched; a missing value means no write.
- **Pagination:** follow the `meta.links.next` cursor as the `cursor` query parameter, up to 20 pages.
- Errors are non-2xx responses; the `error` message is passed on.
