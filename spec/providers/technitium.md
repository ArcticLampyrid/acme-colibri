# Technitium DNS Server (`type: technitium`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/technitium.ts`. Targets Technitium DNS Server v15 or later.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone used for ancestry checks |
| `api_origin` | no | required; HTTPS base URL of the server |
| `api_token` | yes | required; sent as a Bearer token |

- **Zone selection:** `api_origin` is used as configured (a trailing slash is removed) and must be an HTTPS origin reachable from the Worker. The challenge owner must belong to `zone_name`; otherwise no request is made.
- **Authentication:** `Authorization: Bearer {api_token}` on every request. The API is form-encoded; do not put the token in the query or form.
- **present:** `POST {api_origin}/api/zones/records/get` with `domain={owner}`, `zone={zone_name}`, `type=TXT`, `listZone=false`. If a record with the same owner and TXT text (literal, or quoted presentation format compared with `unquoteTxt`) exists, do nothing. Otherwise `POST …/add` with `domain`, `zone`, `type=TXT`, `text={value}`, `ttl=300`, `overwrite=false`.
- **cleanup:** read the same records and `POST …/delete` with `domain`, `zone`, `type=TXT` and `text` set to each distinct stored text that matches (a quoted stored form is named exactly, so it is really removed). Values that do not match stay in place; a missing value is success without a delete.
- **Apex:** use the fully qualified owner (`{zone_name}`) as `domain`.
- **Status envelope:** a response is successful only when its JSON body has `status: "ok"`. HTTP 200 bodies with `status` `"error"` or `"invalid-token"` are failures and use `errorMessage` as detail.
