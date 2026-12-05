import { index, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";

/*
 * Drizzle mirror of `migrations/*.sql`, shared by the D1 (Worker) and libSQL (Docker) drivers.
 * The SQL files are the source of truth for both runtimes; change them together (see spec/data-model.md).
 * Timestamps are ISO-8601 UTC strings.
 */

/** Upstream DNS credentials: non-secret `config` (JSON) + AES-GCM envelope of the secret fields. */
export const zoneProviders = sqliteTable("zone_providers", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  config: text("config", { mode: "json" }).$type<Record<string, string>>().notNull(),
  secretsEnc: text("secrets_enc").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** Access ID (`id`) + hex SHA-256 of the Access Key. */
export const accessPoints = sqliteTable("access_points", {
  id: text("id").primaryKey(),
  keyHash: text("key_hash").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** Allowed domain suffix -> zone provider mapping of an access point. */
export const accessPointDomains = sqliteTable(
  "access_point_domains",
  {
    accessPointId: text("access_point_id")
      .notNull()
      .references(() => accessPoints.id, { onDelete: "cascade" }),
    suffix: text("suffix").notNull(),
    zoneProviderId: text("zone_provider_id")
      .notNull()
      .references(() => zoneProviders.id, { onDelete: "restrict" }),
  },
  (t) => [primaryKey({ columns: [t.accessPointId, t.suffix] }), index("idx_access_point_domains_zone").on(t.zoneProviderId)],
);
