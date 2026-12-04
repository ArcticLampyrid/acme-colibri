# Cloudflare (`type: cloudflare`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/cloudflare.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_id` | no | required; Cloudflare Zone ID for all TXT operations |
| `api_token` | yes | required; needs `DNS:Edit` on the configured zone |

- **Zone selection:** use the configured `zone_id` directly for both present and cleanup; no zone discovery or `Zone:Read` permission is needed. Access point suffixes must belong to that zone; Cloudflare rejects invalid zone/name combinations. Use separate provider entries for different zones.
- **present:** `POST /zones/{id}/dns_records` `{type: TXT, name, content: value, ttl: 120}`; Cloudflare codes 81057/81058 (already exists) count as success.
- **cleanup:** list TXT records at the name, delete those whose content (after `unquoteTxt`) equals the value; records with other values are untouched.
- A response counts as failed unless it is 2xx with `success: true`. Cloudflare API error messages (`errors[].message`) are passed on.
