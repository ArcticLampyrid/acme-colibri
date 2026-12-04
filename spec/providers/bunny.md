# bunny.net DNS (`type: bunny`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/bunny.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; the authoritative zone, normalized without a final dot |
| `zone_id` | no | required; bunny.net DNS zone identifier used in every request path |
| `api_key` | yes | required; preferably a zone-scoped key, sent as `AccessKey` |

- **Zone selection:** `GET /dnszone/{zone_id}` returns the zone with its complete `Records` list (no pagination). `relativeName(fqdn, zone_name, "")` runs before every request, so an out-of-zone owner fails with `ProviderError` without an upstream call. The apex record name is `""`.
- **present:** if a record with numeric `Type: 3` (TXT) at the owner already has the `Value` (literal, or decoded with `unquoteTxt`), nothing is written; matching only by name and type is not enough. Otherwise `PUT /dnszone/{zone_id}/records` with `{Type: 3, Name, Value, Ttl: 300}`. This PUT adds one record; it does not replace the TXT set, and a successful response is `201` with the new record's `Id`.
- **cleanup:** `DELETE /dnszone/{zone_id}/records/{Id}` for every record whose `Value` equals the value; sibling values stay and a missing value is a no-op.
- A refused add (`isRejection`: a `4xx` other than `429`) counts as success only when a re-read confirms the value; a service failure fails at once ([failure handling](../dns-providers.md#failure-handling-fail-fast-no-retries)).
- **Errors:** non-2xx responses throw `UpstreamError` with the API `Message`.
