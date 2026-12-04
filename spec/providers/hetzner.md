# Hetzner Cloud DNS (`type: hetzner`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/hetzner.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone, normalized (ASCII, no final dot) |
| `api_token` | yes | required; Hetzner **Cloud** project token with DNS read/write |

- **API:** `https://api.hetzner.cloud/v1`, `Authorization: Bearer <token>`. The removed DNS Console API (`dns.hetzner.com`, `Auth-API-Token`) is never used. An out-of-zone access point fails with `ProviderError` before any request.
- **record name:** the owner relative to `zone_name`, `@` at the apex; the RRset URL is `/zones/{zone}/rrsets/{name}/TXT`.
- **present:** read the RRset (`404` means "absent"), keep it untouched when a record holds the value, otherwise `POST .../actions/add_records` with `{records: [{value: Q(v)}]}`. `ttl: 300` is sent only when the action creates the RRset; an existing set keeps its TTL.
- **cleanup:** read the RRset, then `POST .../actions/remove_records` with the stored representation of the matching records only. Siblings with other values stay in the set. An absent value or RRset is a no-op.
- **actions:** both writes return `{action: {id, status}}`; `status: "running"` is polled via `GET /actions/{id}` (250 ms interval, 12 attempts). `status: "error"` arrives inside a 2xx body and fails like any API error (`Hetzner Cloud API error: <code>: <message>`); an exhausted budget fails with `ProviderError`.
- A response counts as failed unless it is 2xx. Upstream error messages (`error.message`) are passed on.
