# Data model

[Index](README.md) · Related: [security](security.md), [domain-rules](domain-rules.md), [dns-providers](dns-providers.md), [admin-api](admin-api.md), [acmeproxy-protocol](acmeproxy-protocol.md)

Schema: `migrations/*.sql` (SQLite, foreign keys enforced), mirrored for typed queries by the Drizzle schema `src/db/schema.ts`. Timestamps are ISO-8601 UTC strings. Update this document when the schema changes.

## Storage and migrations

Both deployments ([architecture](architecture.md)) use the same SQL and the same `migrations/` directory:

| | Worker | Docker |
| --- | --- | --- |
| Database | D1 | SQLite file `DB_PATH` via libSQL (`PRAGMA journal_mode = WAL`, `synchronous = NORMAL`, `busy_timeout = 5000`, `foreign_keys = ON`; one connection) |
| Applies migrations | `wrangler d1 migrations apply` (all `*.sql` files sorted by name; tracked in `d1_migrations`) | at startup, Drizzle migrator (entries of `meta/_journal.json`, statements split at `--> statement-breakpoint`; tracked in `__drizzle_migrations`) |

Multi-statement writes use `db.batch([...])`, which is one atomic transaction on both drivers; there are no interactive transactions (D1 does not support them). One statement per `access_point_domains` row keeps each statement below D1's limit of 100 bound parameters.

Schema change: edit `src/db/schema.ts`, then `pnpm db:generate` (`drizzle-kit generate`, `drizzle.config.ts`) writes a timestamp-prefixed SQL file (sorts after `0001_init.sql`) plus the journal entry and snapshot in `migrations/meta/`. Never edit an applied migration (comment-only changes, such as statement breakpoints, are safe for both trackers).

- Review each generated file for D1. Changes SQLite cannot `ALTER` make Drizzle rebuild the table (`PRAGMA foreign_keys=OFF`, create `__new_<table>`, copy, drop, rename). D1 keeps foreign keys enforced during migrations and ignores that PRAGMA, while the libSQL migrator turns them off, so the same file can behave differently: on D1, dropping `access_points` cascades and deletes every `access_point_domains` row, and dropping a referenced `zone_providers` fails (`RESTRICT`). `PRAGMA defer_foreign_keys` does not prevent the cascade. A rebuild of a parent table must therefore be written by hand to preserve the child rows (e.g. copy `access_point_domains` to a temporary table, rebuild, restore). Before release, migrate a populated D1 database (`pnpm db:migrate:local`) and a populated Docker database, and check that every `access_point_domains` row is still present and unchanged on both.
- Legacy nullability: `0001_init.sql` declares `id TEXT PRIMARY KEY` without `NOT NULL`, which SQLite allows to hold `NULL`. The Drizzle schema and snapshot declare these keys `NOT NULL`. The application never writes `NULL` ids (ids are validated), so the difference is invisible; a later Drizzle rebuild of these tables would add the `NOT NULL` constraint in the database.

## Ids

Zone Provider IDs and Access IDs are user-defined, immutable, and match `^[a-z0-9][a-z0-9_-]{0,63}$` (safe in HTTP Basic auth and URLs).

## Zone Provider (`zone_providers`)

A named set of upstream credentials: `id`, `type` (e.g. `cloudflare`), `config` (JSON of the **non-secret** fields), `secrets_enc` (AES-GCM envelope of the **secret** fields, see [security](security.md)). Which fields exist and which are secret is defined by the provider ([dns-providers](dns-providers.md)); unset optional fields are absent from both JSON objects.

Example: `cf-zone-main` = cloudflare, config `{zone_id}`, secrets `{api_token}`.

## Access Point (`access_points` + `access_point_domains`)

`id` is the **Access ID**; `key_hash` is the hex SHA-256 of the Access Key. `provides` is a mapping *domain suffix → Zone Provider ID* (one row per suffix, PK `(access_point_id, suffix)`).

Example: `ap1` provides `{"main.com": "cf-zone-main", "abc.side.com": "cf-zone-side"}`.

- Suffixes are stored normalized ([domain-rules](domain-rules.md)); two suffixes normalizing to the same value are rejected.
- Deleting an access point cascades to its domain rows.
- A zone provider referenced by any access point cannot be deleted (`ON DELETE RESTRICT`; the API answers `409` listing the access points).
- Replacing `provides` and creating an access point are single atomic batches.
