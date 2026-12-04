# Tencent Cloud DNSPod (`type: tencentcloud`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/tencentcloud.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; the DNSPod domain (`Domain`) and the ancestry zone |
| `secret_id` | no | required |
| `secret_key` | yes | required |

- **Request signing:** `TC3-HMAC-SHA256`, implemented by `signTc3` in `src/providers/tencentcloud.ts` on the shared [signing primitives](../dns-providers.md#shared-helpers-srcprovidersshared) and tested against the `tencentcloud-sdk-python` key derivation. It signs `content-type`, `host` and `x-tc-action` (value lowercased) with the date of `X-TC-Timestamp`; service `dnspod`, `X-TC-Version: 2021-03-23`, endpoint `https://dnspod.tencentcloudapi.com/`. Every call is `POST` with a JSON body that is signed verbatim and sent unchanged, together with the signed `Content-Type: application/json; charset=utf-8` and the other `X-TC-*` headers. Session tokens and regions are not used.
- **Zone selection:** `zone_name` is the `Domain`. `fqdn` must be in it (label boundary) before any request, otherwise `ProviderError`. The record name is the owner relative to the zone, with `@` for the zone apex.
- **read:** `DescribeRecordList` with `Domain`, `Subdomain` (lowercase `d`), `RecordType=TXT`, `RecordLine=默认`, `Offset` and `Limit=100`, at most 20 pages (stop once `RecordCountInfo.TotalCount` is covered). Numeric `RecordId`s are kept exactly as returned. A record matches only when `Type` is `TXT`, `Line` is `默认` and `Value` decoded with `unquoteTxt` equals the value.
- **present:** no match → `CreateRecord` with `Domain`, `SubDomain` (capital `D`), `RecordType=TXT`, `RecordLine=默认`, the literal `Value` and `TTL=600`. A match already exists → no write.
- **cleanup:** `DeleteRecord` with `Domain` and the matching `RecordId` only; never by name. No match → no write, so sibling values stay untouched.
- DNSPod reports errors inside a 200 response. In a `DescribeRecordList` response, `Response.Error.Code = ResourceNotFound.NoDataOfRecord` means "no records" and is treated as an empty list; every other `Response.Error` fails with `Tencent Cloud DNSPod API error: <code>: <message>` (also on HTTP 200).
