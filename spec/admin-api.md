# Admin API

[Index](README.md) · Related: [admin-auth](admin-auth.md), [admin-ui](admin-ui.md), [data-model](data-model.md), [dns-providers](dns-providers.md), [security](security.md), [domain-rules](domain-rules.md), [architecture](architecture.md)

All under `/api/admin`, JSON, session required ([admin-auth](admin-auth.md)). Validation errors → `400 {"error": "path: message; …"}`.

## Provider types

`GET /provider-types` → `[{type, label, fields: [{name, label, secret, optional?, multiline?, format?, hint?}]}]`, sorted by `label`. Optional field properties are present only when set ([dns-providers](dns-providers.md#fields)).

## Zone providers

| Method & path | Body | Result |
| --- | --- | --- |
| `GET /zone-providers`, `GET /zone-providers/:id` | | `{id, type, config, createdAt, updatedAt}` — **no secrets, ever** |
| `POST /zone-providers` | `{id, type, config: {…non-secret}, secrets: {…secret}}` (strict: all required fields, optional fields may be left out, no other keys) | `201`; `409` if the id exists |
| `PATCH /zone-providers/:id` | `{config?, secrets?}` — any subset of fields; omitted ones keep their value, `null` clears an optional field | `200` |
| `DELETE /zone-providers/:id` | | `204`; `409` while referenced by an access point |

`type` cannot be changed after creation.

## Access points

| Method & path | Body | Result |
| --- | --- | --- |
| `GET /access-points`, `GET /access-points/:id` | | `{id, provides, createdAt, updatedAt}` — no key, no hash |
| `POST /access-points` | `{id, provides: {suffix: zoneProviderId}}` (≤ 100 entries) | `201 {accessPoint, key}` — plaintext key shown once |
| `PUT /access-points/:id` | `{provides}` — replaces the whole mapping | `200` |
| `POST /access-points/:id/rotate-key` | | `{accessPoint, key}` — new key shown once, old key stops working immediately |
| `DELETE /access-points/:id` | | `204` |

No API response ever contains an Access Key hash; only Access Point creation and key rotation return a plaintext Access Key (once).

Suffixes are normalized ([domain-rules](domain-rules.md)); unknown zone provider ids, invalid suffixes, or duplicates after normalization → `400`.
