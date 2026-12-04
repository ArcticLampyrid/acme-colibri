# Gandi LiveDNS (`type: gandiv5`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/gandiv5.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone, normalized (ASCII, no final dot) |
| `personal_access_token` | yes | required; needs `dns:domainverify` **and** LiveDNS read/write on the zone (an add-only token cannot clean up) |

- **API:** `https://api.gandi.net/v5/livedns/domains/{zone}`, `Authorization: Bearer <pat>`. The deprecated `Apikey` scheme and XML-RPC v3 are not used. An out-of-zone access point fails with `ProviderError` before any request.
- **record name:** the owner relative to `zone_name`, `@` at the apex; rrsets are read from `/records/{name}/TXT` (`404` means "absent").
- **present:** skip when a value already holds the digest, otherwise `POST /verification/{name}/TXT` with `{rrset_values: [Q(v)]}`. The verification endpoint adds one value and never replaces the set.
- **cleanup:** `PATCH /records/{name}/TXT` with `{remove_rrset_values: [storedValue]}` for the matching values only, so siblings stay. `200` returns the remaining set, `204` means the set disappeared; both are success. An absent value or rrset is a no-op.
- A response counts as failed unless it is 2xx. Gandi `message` errors are passed on.
