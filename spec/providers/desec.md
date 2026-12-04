# deSEC (`type: desec`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/desec.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone, normalized (ASCII, no final dot) |
| `api_token` | yes | required; needs read/write access to the zone's RRsets |

- **API:** `https://desec.io/api/v1/domains/{zone}/rrsets/`, header `Authorization: Token <token>` (**not** `Bearer`); both the RRset path and its trailing slash are kept. An out-of-zone access point fails with `ProviderError` before any request.
- **record name:** `GET {collection}{name}/TXT/` with the owner relative to `zone_name`; `@` in the URL and `""` in a creation payload mean the apex, `404` means "absent".
- **present:** `POST` to the collection with `{subname, type: "TXT", ttl: 3600, records: [Q(v)]}` when the set is missing, otherwise `PATCH` with the merged `records` array. `records` is always sent in zone-file presentation form (`Q(v)`).
- **cleanup:** `PATCH` with every value except the matching ones; an empty array deletes the RRset (`204`), otherwise the updated set is returned (`200`). An absent value or rrset is a no-op.
- **replace semantics:** `PATCH` replaces the whole value array, so the read is a prerequisite of every write and sibling values are sent back unchanged. deSEC has no conditional writes: two concurrent writes to the same name can lose one value ([concurrency](../dns-providers.md#concurrency)).
- A response counts as failed unless it is 2xx. deSEC `detail` messages are passed on.
