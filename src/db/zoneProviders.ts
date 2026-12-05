import { eq } from "drizzle-orm";
import type { Database } from "./database";
import { accessPointDomains, zoneProviders } from "./schema";

export type ZoneProviderRow = typeof zoneProviders.$inferSelect;

export const listZoneProviders = async (db: Database): Promise<ZoneProviderRow[]> =>
  db.select().from(zoneProviders).orderBy(zoneProviders.id);

export const getZoneProvider = async (db: Database, id: string): Promise<ZoneProviderRow | undefined> =>
  db.select().from(zoneProviders).where(eq(zoneProviders.id, id)).get();

export async function insertZoneProvider(db: Database, row: ZoneProviderRow): Promise<void> {
  await db.insert(zoneProviders).values(row);
}

export async function updateZoneProvider(
  db: Database,
  { id, config, secretsEnc, updatedAt }: Pick<ZoneProviderRow, "id" | "config" | "secretsEnc" | "updatedAt">,
): Promise<void> {
  await db.update(zoneProviders).set({ config, secretsEnc, updatedAt }).where(eq(zoneProviders.id, id));
}

export async function deleteZoneProvider(db: Database, id: string): Promise<void> {
  await db.delete(zoneProviders).where(eq(zoneProviders.id, id));
}

/** Ids of the access points whose `provides` mapping references this zone provider. */
export async function accessPointsUsingZoneProvider(db: Database, id: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ id: accessPointDomains.accessPointId })
    .from(accessPointDomains)
    .where(eq(accessPointDomains.zoneProviderId, id))
    .orderBy(accessPointDomains.accessPointId);
  return rows.map((r) => r.id);
}
