# Amazon Route 53 (`type: route53`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/route53.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; the authoritative zone, used for the ancestry check |
| `hosted_zone_id` | no | required; hosted zone ID, an optional `/hostedzone/` prefix is ignored |
| `access_key_id` | no | required |
| `secret_access_key` | yes | required |

- **Request signing:** AWS SigV4, service `route53`, region `us-east-1`, endpoint `https://route53.amazonaws.com/2013-04-01`. The listing query is written into the URL before signing; the signed URL and headers are sent unchanged ([dns-providers](../dns-providers.md)). Session tokens are not supported.
- **Zone selection:** `hosted_zone_id` addresses the zone. `zone_name` only proves that `fqdn` is in the configured zone (label boundary) before any request; a record outside it fails with `ProviderError`.
- **read:** `GET /hostedzone/{id}/rrset?name={fqdn}.&type=TXT&maxitems=300`. This is an **ordered start position**, not an exact lookup, so only record sets whose `Name` normalizes to the owner (case, trailing dot) and whose `Type` is `TXT` are used. Scanning stops at the first owner past the target (reversed-label order) and follows `NextRecordName`/`NextRecordType` while `IsTruncated` (at most 20 pages). A set with `SetIdentifier`, `AliasTarget` or any other routing-policy element (weight, region, geo, failover, multi-value, CIDR, traffic policy) has no single value list and is rejected with `ProviderError`.
- **present:** no set → `CREATE` with TTL 300 and the value as a quoted character-string. Existing set without the value → one `ChangeBatch` that `DELETE`s the exact old set (old TTL and every raw value as returned) and `CREATE`s the union. The value is already present → no write.
- **cleanup:** one `ChangeBatch` with `DELETE` of the exact old set and `CREATE` of the remaining values; the last value removed → `DELETE` only. Absent set or value → no write. Sibling values keep their original wire representation and TTL.
- **XML:** Route 53 is the only XML upstream, so the adapter carries its own reader: Workers have no `DOMParser`, and the flat responses are read with patterns (`xmlText` / `xmlTexts`: any namespace prefix, entities and CDATA decoded). The request body is built as strings with element text (owner names, TXT values) escaped.
- Error responses carry XML `Code`/`Message`, passed on as `Route 53 API error: <code>: <message>`.
