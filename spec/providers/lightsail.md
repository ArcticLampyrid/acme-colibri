# Amazon Lightsail DNS (`type: lightsail`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/lightsail.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; the Lightsail DNS domain and the ancestry zone |
| `access_key_id` | no | required |
| `secret_access_key` | yes | required |

- **Request signing:** AWS SigV4, service `lightsail`, region `us-east-1`, endpoint `https://lightsail.us-east-1.amazonaws.com/`. Every call is `POST` with `Content-Type: application/x-amz-json-1.1`, `X-Amz-Target: Lightsail_20161128.{Action}` and a JSON body; the signed URL and headers are sent unchanged. Session tokens are not supported.
- **Zone selection:** `zone_name` is the Lightsail DNS domain. `fqdn` must be in it (label boundary) before any request, otherwise `ProviderError`.
- **read:** `GetDomain {domainName}` returns every `domain.domainEntries`. An entry matches when `type` is `TXT`, `name` equals the owner (case and trailing dot ignored) and `target` decoded with `unquoteTxt` equals the value. Lightsail does not paginate domain entries and has no TTL.
- **present:** no matching entry → `CreateDomainEntry {domainName, domainEntry: {name: "{fqdn}.", type: "TXT", target: quoteTxt(value)}}`. A matching entry already exists → no write. Other TXT entries are not touched.
- **cleanup:** `DeleteDomainEntry` once per matching entry, sending the `name`, `type` and `target` read from `GetDomain`. No match → no write.
- Both mutations return an `operation` inside a 2xx body; `status: "Failed"` or an `errorCode` is an error (`Amazon Lightsail API error: <code>: <detail>`). API error bodies use `message`.
