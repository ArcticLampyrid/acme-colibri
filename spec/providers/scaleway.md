# Scaleway DNS (`type: scaleway`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/scaleway.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone, normalized (ASCII, no final dot) |
| `secret_key` | yes | required; sent as `X-Auth-Token`, no access-key ID is needed |

- **API:** `https://api.scaleway.com/domain/v2beta1/dns-zones/{zone}/records` (`v2beta1` is the current DNS API). An out-of-zone access point fails with `ProviderError` before any request.
- **record name:** the owner relative to `zone_name`; the Scaleway apex is the **empty string** (query filter and change payloads alike).
- **read:** `GET ?name={n}&type=TXT&page_size=100&page=N`, page by page, at most 20 pages. The filters are not proof of equality: an empty `name` (the apex) does not filter, so a record counts only when its `name` and `type` equal the owner and `TXT`.
- **present:** skip when a listed record already holds the value, otherwise `PATCH` with `changes: [{add: {records: [{name, type: "TXT", data: Q(v), ttl: 300}]}}]`.
- **cleanup:** `PATCH` with one `{delete: {id_fields: {name, type: "TXT", data}}}` change per matching stored value. `data` is mandatory: it deletes one value, never the whole set. An absent value is a no-op.
- Every `PATCH` sends `return_all_records: false` and `disallow_new_zone_creation: true`, so a missing zone cannot be created implicitly; the response body is ignored.
- A response counts as failed unless it is 2xx. Scaleway `message` errors are passed on.
