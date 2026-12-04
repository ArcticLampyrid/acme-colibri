# Huawei Cloud DNS (`type: huaweicloud`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/huaweicloud.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; suffix the owner must belong to |
| `region` | no | required; regional endpoint, e.g. `cn-north-4` |
| `project_id` | no | required; sent as `X-Project-Id` |
| `zone_id` | no | required; public zone ID |
| `access_key_id` | no | required; AK of the request signature |
| `secret_access_key` | yes | required; SK of the request signature |

- **Endpoint:** `https://dns.{region}.myhuaweicloud.com/v2.1/zones/{zone_id}/recordsets`. `region` is used as configured, with no check of its form; `zone_id` is URL-encoded.
- **Signing:** `SDK-HMAC-SHA256`, implemented by `signHuaweiSdk` in `src/providers/huaweicloud.ts` on the shared [signing primitives](../dns-providers.md#shared-helpers-srcprovidersshared) and tested against `huaweicloudsdkcore`. It signs `host`, `X-Sdk-Date` (`YYYYMMDDTHHMMSSZ`) and every sent header (`X-Project-Id`, the content type) over the RFC 3986 query; the canonical URI encodes each path segment and always ends with `/`, while the sent path is unchanged. Query parameters are put into the URL before signing and the returned `url`/`headers` are sent as they are; the JSON body is signed as the exact string that is sent.
- **Ancestry:** `relativeName(fqdn, zone_name)` rejects owners outside the zone before any request. Record names are absolute (final dot).
- **Listing:** `GET ?name={F}&type=TXT&limit=500&offset={n}`, read within a bound of 20 pages. Only sets with the exact name, `type: "TXT"` and line `default_view` (the default when absent) are considered; other-line and other-type sets are never touched. Public record sets report `weight: 1` by default, so `weight` is not a marker of weighted resolution; instead, more than one such set for the name is a weighted configuration, and both operations refuse it with an error before any write.
- **present:** when no such set exists, `POST {name, type: "TXT", line: "default_view", ttl: 300, records: [quoteTxt(value)]}`; otherwise `PUT /{id}` with `{name, type, ttl, records}`: the merged `records`, the existing TTL, and the set's own `name` and `type`, which a v2.1 update requires. A value already present is not written. `202`/`PENDING_*` responses count as accepted. The `PUT` is unconditional: two concurrent writes to the same name can lose one value ([concurrency](../dns-providers.md#concurrency)).
- **cleanup:** read the set, then the same `PUT /{id}` without the value, or `DELETE /{id}` when no value remains. Sets with other values are untouched; a missing value is a no-op.
- Each change is signed and sent on its own; ids are collected from one read before any write.
- Failures use the API message (`error_msg`).
