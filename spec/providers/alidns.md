# Alibaba Cloud DNS (`type: alidns`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/alidns.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; the domain (`DomainName`) and the ancestry zone |
| `access_key_id` | no | required |
| `access_key_secret` | yes | required |

- **Request signing:** `ACS3-HMAC-SHA256`, implemented by `signAcs3` in `src/providers/alidns.ts` on the shared [signing primitives](../dns-providers.md#shared-helpers-srcprovidersshared) and tested against `alibabacloud_openapi_util`. It signs `host`, `content-type` (when sent) and every `x-acs-*` header (`x-acs-date` in `YYYY-MM-DDTHH:mm:ssZ`, a random `x-acs-signature-nonce`, `x-acs-content-sha256`); action in `x-acs-action`, `x-acs-version: 2015-01-09`, endpoint `https://alidns.aliyuncs.com/`. Every call is `POST` with the RPC parameters in the URL query, which is written before signing; the signed URL and headers are sent unchanged. Session tokens are not supported.
- **Zone selection:** `zone_name` is the `DomainName`. `fqdn` must be in it (label boundary) before any request, otherwise `ProviderError`. The record name `RR` is the owner relative to the zone, with `@` for the zone apex.
- **read:** `DescribeDomainRecords` with `DomainName`, `RRKeyWord`, `TypeKeyWord=TXT`, `PageNumber` and `PageSize=100`, at most 20 pages (stop once `TotalCount` is covered). The keywords are not proof of equality: a record matches only when `RR` equals the relative name, `Type` is `TXT`, `Line` is `default` and `Value` decoded with `unquoteTxt` equals the value. Records on another line or with another value are ignored.
- **present:** no match → `AddDomainRecord` with `DomainName`, `RR`, `Type=TXT`, `Value` (literal, unquoted), `TTL=600` and `Line=default`. A match already exists → no write. The API code `DomainRecordDuplicate` counts as success.
- **cleanup:** `DeleteDomainRecord` by `RecordId` for each match only; never by name. No match → no write, so sibling values stay untouched.
- Errors carry JSON `Code`/`Message`, passed on as `Alibaba Cloud DNS API error: <code>: <message>`.
