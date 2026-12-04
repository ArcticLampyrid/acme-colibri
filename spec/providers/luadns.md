# LuaDNS (`type: luadns`)

[Index](../README.md) · Back to [dns-providers](../dns-providers.md)

Implemented in `src/providers/luadns.ts`.

| Field | Secret | Notes |
| --- | --- | --- |
| `zone_name` | no | required; authoritative zone used for ancestry checks |
| `zone_id` | no | required; LuaDNS zone identifier |
| `email` | no | required; account email for HTTP Basic authentication |
| `api_key` | yes | required; API access must be enabled; a zone-restricted key is preferred |

- **Zone selection:** use `https://api.luadns.com/v1/zones/{zone_id}/records` directly. The challenge owner must belong to `zone_name`; otherwise no request is made.
- **Authentication:** HTTP Basic `email:api_key` and `Accept: application/json` on every request.
- **present:** read all record pages (below) and search for the same owner and TXT content. If present, do nothing. Otherwise `POST` `{name: {owner}., type: "TXT", content: value, ttl}`, where `ttl` is the existing TXT RRset TTL at that owner or `300`.
- **cleanup:** collect the IDs of records at the owner whose TXT content matches the value, then `DELETE /records/{id}` for each. Values that do not match, including other TXT values at the same owner, are not touched. A missing value is success without a delete.
- **Names:** LuaDNS uses absolute owners with a final dot; the apex is `{zone_name}.`. The TXT value is sent literally as `content` (no DNS quotes).
- **Pagination:** request `page=1,2,…` with `limit=100`; stop at an empty or short page, bounded to 20 pages. IDs are collected before any delete.
- A response counts as failed unless it is 2xx. LuaDNS `message` and `error` details are passed on.
