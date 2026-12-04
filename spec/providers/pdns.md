# PowerDNS Authoritative (`type: pdns`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/pdns.ts`. Requires PowerDNS Authoritative 4.9.12+ or 5.0.2+, where the `EXTEND` and `PRUNE` change types exist.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone used for ancestry checks |
| `api_origin` | no | required; HTTPS base URL of the API |
| `api_key` | yes | required; sent as `X-API-Key` |
| `server_id` | no | optional; API server identifier, default `localhost` |
| `zone_id` | no | optional; API zone identifier, default `zone_name` with a trailing dot |

- **Zone selection:** use the configured `server_id` and `zone_id` directly. A trailing slash on `api_origin` is removed before building `{api_origin}/api/v1/servers/{server_id}/zones/{zone_id}`. The challenge owner must belong to `zone_name`; otherwise no request is made.
- **present:** read the TXT RRset with `GET ?rrset_name={owner}.&rrset_type=TXT`. If a record whose content equals the value after `unquoteTxt` already exists, do nothing. Otherwise `PATCH` one `EXTEND` change with `records: [{content: Q(value), disabled: false}]`. The existing RRset TTL is kept; new sets use `300`.
- **cleanup:** read the same RRset and `PATCH` one `PRUNE` change for each record whose content matches the value (normally one; a second stored form of the same value gets its own request). Other values, the TTL, and the rest of the RRset stay untouched. A missing value or RRset is success without a write.
- **Apex:** the API names are absolute with a final dot, so the apex owner is `{zone_name}.`.
- `EXTEND`/`PRUNE` take exactly one record per change, and a change that finds nothing to do is not an error; the adapter never replaces or deletes the whole RRset. `PATCH` success is `204`.
- A response counts as failed unless it is 2xx. PowerDNS `error`/`errors` details are passed on.
