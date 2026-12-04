# Domeneshop (`type: domeneshop`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/domeneshop.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone used for ancestry checks |
| `domain_id` | no | required; Domeneshop domain identifier |
| `api_token` | yes | required; HTTP Basic user |
| `api_secret` | yes | required; HTTP Basic password |

- **Zone selection:** use `https://api.domeneshop.no/v0/domains/{domain_id}/dns` directly. The challenge owner must belong to `zone_name`; otherwise no request is made.
- **Authentication:** HTTP Basic `api_token:api_secret` on every request.
- **present:** `GET ?host={relative_owner}&type=TXT`. If a record with the same host and data already exists, do nothing. Otherwise `POST` `{host, type: "TXT", data: value, ttl}`, where `ttl` is the existing TXT TTL at that host or `300`. Domeneshop requires a TTL that is a multiple of 60. A successful create may return no JSON body.
- **cleanup:** `DELETE /{id}` for every record at the host whose data matches the value. Other TXT values are not touched; a missing value is success without a delete.
- **Names:** `host` is relative to the zone; the apex is `@`. The TXT value is sent literally as `data`.
- A response counts as failed unless it is 2xx. Domeneshop `message` and `error` details are passed on.
