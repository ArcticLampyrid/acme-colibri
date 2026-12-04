# OVHcloud DNS (`type: ovh`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/ovh.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; zone served by OVHcloud; also the suffix the owner must belong to |
| `api_region` | no | required; `"eu"` or `"ca"` (hint in the form) |
| `client_id` | no | required; service account client ID |
| `client_secret` | yes | required; service account client secret |

- **Region:** `api_region` selects both hosts: `eu` → token `https://www.ovh.com/auth/oauth2/token`, API `https://api.eu.ovhcloud.com/v1`; `ca` → token `https://ca.ovh.com/auth/oauth2/token`, API `https://api.ca.ovhcloud.com/v1`. It is validated in the operations, not in `create`, so an unsupported value fails the first request with `OVHcloud API region must be "eu" or "ca"`.
- **Authentication:** OAuth 2.0 service-account `client_credentials` with scope `all` ([oauth](../dns-providers.md#shared-helpers-srcprovidersshared)); no OVH `$1$` SHA-1 signing is used. The token is cached per credential until 60 s before expiry.
- **Base:** `/domain/zone/{zone_name}/record`, with `relativeName(fqdn, zone_name, "")`: records below the apex use the relative name, the apex uses the empty `subDomain`. Owners outside the zone are rejected before any request.
- **Listing:** `GET /record?fieldType=TXT&subDomain={n}` returns record ids; each record is read back and only `fieldType: "TXT"` entries at that `subDomain` are used. The id list is a single response (the endpoint does not paginate).
- **present:** `POST /record {fieldType: "TXT", subDomain, target: value, ttl: 300}` when no record at that name already holds the literal `target`; an existing value is not written again.
- **cleanup:** `DELETE /record/{id}` for every record whose `target` equals the value exactly (`target` is the literal TXT content, so quotes are not stripped); other values are untouched and a missing value is a no-op.
- **Refresh:** `POST /domain/zone/{zone_name}/refresh` ends every present and every cleanup, including those that needed no write. A failed refresh is reported as an error even though the write may have succeeded; the caller's retry then finds the record already in the wanted state and still refreshes, so the zone is rebuilt.
- Failures use the API message (`message`).
