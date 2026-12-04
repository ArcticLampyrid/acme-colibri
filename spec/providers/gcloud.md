# Google Cloud DNS (`type: gcloud`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/gcloud.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; domain the challenge owner must belong to (ancestry check only) |
| `project_id` | no | required; project that owns the managed zone |
| `managed_zone` | no | required; resource name or ID of the managed zone, not its DNS suffix |
| `client_email` | no | required; service account used as the JWT `iss` |
| `private_key_pem` | yes | required; PKCS#8 PEM (`BEGIN PRIVATE KEY`), multiline; literal `\n` escapes are accepted |

- **Authentication:** a service account RS256 JWT (`iss`, `scope` `ndev.clouddns.readwrite`, `aud`, `iat`, `exp` + 1 h) is exchanged at the fixed `https://oauth2.googleapis.com/token` with the `jwt-bearer` grant; a key file's `token_uri` is never used, so the assertion cannot be sent elsewhere. The grant lives in `src/providers/gcloud.ts`; tokens are cached per credential until 60 s before expiry by the shared `cachedTokenProvider` ([oauth](../dns-providers.md#shared-helpers-srcprovidersshared)). The PEM is imported with Web Crypto on the first token request, so `create` never parses it: a malformed key fails the first operation with `Google service account private key is invalid`, never `create`.
- **Ancestry:** `relativeName(fqdn, zone_name)` rejects owners outside the zone before any request. The DNS suffix comes from `managed_zone`, so `zone_name` is not sent upstream.
- **Base:** `https://dns.googleapis.com/dns/v1/projects/{project_id}/managedZones/{managed_zone}`; owner names are absolute (final dot).
- **present:** `GET /rrsets/{F}/TXT` (`404` = absent). A set with a `routingPolicy` is rejected (ambiguous). The set is read, the value is added as `quoteTxt(value)`, and `POST /changes` sends `deletions` = the exact old set (`name`, `type`, `ttl`, every `rrdatas` entry) when it exists, plus `additions` = `{name: F, type: "TXT", ttl, rrdatas}`. One change atomically replaces the set, so sibling values and the existing TTL are kept. Empty `deletions`/`additions` are omitted.
- **cleanup:** read the set, drop only the entries whose `unquoteTxt` equals the value, and send the same change pair; when no value remains, `additions` is omitted and the set is deleted. A missing set, or no matching value, is a no-op.
- Idempotent: a value that is already present is not written again.
- Failures use the Google API message (`error.message`).
