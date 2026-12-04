# Microsoft Azure Public DNS (`type: azuredns`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/azuredns.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; public DNS zone; also the suffix the owner must belong to |
| `tenant_id` | no | required; directory (tenant) ID |
| `client_id` | no | required; application (client) ID |
| `client_secret` | yes | required; application secret |
| `subscription_id` | no | required; subscription containing the zone |
| `resource_group` | no | required; resource group of the zone |

- **Authentication:** OAuth 2.0 `client_credentials` at `https://login.microsoftonline.com/{tenant_id}/oauth2/v2.0/token` with scope `https://management.azure.com/.default` ([oauth](../dns-providers.md#shared-helpers-srcprovidersshared)); the token is cached per credential until 60 s before expiry.
- **Record URL:** `https://management.azure.com/subscriptions/{subscription_id}/resourceGroups/{resource_group}/providers/Microsoft.Network/dnsZones/{zone_name}/TXT/{relativeName}?api-version=2018-05-01`, with `relativeName(fqdn, zone_name)` and `@` for the apex. Owners outside the zone are rejected before any request. ARM Public DNS only (not Private DNS, not the legacy `azure` provider).
- **Record set:** `properties.TTL` and `properties.TXTRecords`; each entry `{value: [...]}` is one TXT record whose character-strings concatenate. Values longer than 255 characters are written as several strings of at most 255 and compared after joining, so the same content is recognized on the next read. `metadata` and an existing TTL are written back unchanged; a new set uses TTL 300.
- **present:** `GET` the set (`404` = absent), then `PUT` the merged set — a new value is appended, a value already present is not written.
- **cleanup:** `GET`, remove only the entries equal to the value, `PUT` the remainder, or `DELETE` the set when it becomes empty. A missing set or missing value is a no-op.
- **Concurrency:** writes are conditional — `If-None-Match: *` when creating, `If-Match: <etag>` when replacing or deleting. A `412` re-reads the set and recomputes, at most 3 attempts (`rrsetProvider` with `isConflict`); a silent overwrite never happens. This optimistic-concurrency retry is the only retry in the providers: service, rate-limit and network failures fail at once ([failure handling](../dns-providers.md#failure-handling-fail-fast-no-retries)). A `404` on delete means the set is already gone, which is success.
- Failures use the ARM message (`error.code: error.message`).
