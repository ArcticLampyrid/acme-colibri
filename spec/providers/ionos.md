# IONOS Hosting DNS (`type: ionos`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/ionos.ts`. This is the Hosting DNS API, not the separate IONOS Cloud DNS API.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; the authoritative zone, normalized without a final dot |
| `zone_id` | no | required; IONOS zone identifier used in every request path |
| `api_key` | yes | required; the whole `prefix.secret` key, sent as `X-API-Key` |

- **Zone selection:** `zone_id` selects the zone; `zone_name` is used only for the ancestry check. `relativeName(fqdn, zone_name)` runs before every request, so an out-of-zone owner fails with `ProviderError` without an upstream call. Record names are fully qualified, so the apex is `zone_name` itself.
- **present:** `GET /zones/{zone_id}?recordName={fqdn}&recordType=TXT` returns the zone with its matching `records`. If an enabled TXT record already has the value (a read may return quoted `content`; decode it with `unquoteTxt`), nothing is written. Otherwise `POST /zones/{zone_id}/records` with a JSON **array** `[{name: fqdn, type: "TXT", content: value, ttl: 300, disabled: false}]`.
- **cleanup:** `DELETE /zones/{zone_id}/records/{id}` for every record whose `content` equals the value; sibling values stay and a missing value is a no-op. The zone is never replaced, so unrelated records and managed services are not touched.
- A matching record with `disabled: true` does not answer DNS queries, so it does not satisfy an add.
- A `409` on create counts as success only when a re-read confirms the value; any other failure fails at once ([failure handling](../dns-providers.md#failure-handling-fail-fast-no-retries)).
- **Errors:** non-2xx responses throw `UpstreamError` with the API `message`.
