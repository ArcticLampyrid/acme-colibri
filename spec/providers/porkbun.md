# Porkbun (`type: porkbun`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/porkbun.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; the authoritative zone, normalized without a final dot |
| `api_key` | yes | required; per-domain API access must be enabled |
| `secret_api_key` | yes | required |

- **Zone selection:** the zone is the path segment `/dns/{operation}/{zone_name}`; no zone discovery. `relativeName(fqdn, zone_name, "")` runs before every request, so an out-of-zone owner fails with `ProviderError` without an upstream call. At the apex the relative owner and the create `name` are `""` (the retrieve path ends at `/TXT`).
- **present:** `POST /dns/retrieveByNameType/{zone}/TXT/{n}` with the JSON credentials `{apikey, secretapikey}`; the by-name lookup is not paginated. If a record's `content` equals the value (literal, or decoded with `unquoteTxt`), nothing is written. Otherwise `POST /dns/create/{zone}` with the credentials plus `{name, type: "TXT", content: value, ttl: "300"}` (the TTL is a string, as the API expects).
- **cleanup:** `POST /dns/delete/{zone}/{id}` with the credentials for every record whose `content` equals the value; sibling values stay and a missing value is a no-op. Delete-by-name/type is never used.
- A response is successful only when the JSON body has `status: "SUCCESS"`; an `ERROR` body is a failure even with HTTP 200. A refused add (`isRejection`: an `ERROR` body or a `4xx` other than `429`) counts as success only when a re-read confirms the value; a service failure fails at once ([failure handling](../dns-providers.md#failure-handling-fail-fast-no-retries)).
- **Errors:** the API `message` is passed on.
