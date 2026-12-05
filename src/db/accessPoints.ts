import { eq } from "drizzle-orm";
import type { Database } from "./database";
import { accessPointDomains, accessPoints } from "./schema";

export type AccessPointRow = typeof accessPoints.$inferSelect & {
  /** Normalized domain suffix -> zone provider id. */
  provides: Record<string, string>;
};

type DomainRow = typeof accessPointDomains.$inferSelect;

const assemble = (aps: (typeof accessPoints.$inferSelect)[], domains: DomainRow[]): AccessPointRow[] =>
  aps.map((ap) => ({
    ...ap,
    provides: Object.fromEntries(
      domains.filter((d) => d.accessPointId === ap.id).map((d) => [d.suffix, d.zoneProviderId]),
    ),
  }));

/** Both reads run in one batch, so they see one snapshot. */
export async function listAccessPoints(db: Database): Promise<AccessPointRow[]> {
  const [aps, domains] = await db.batch([
    db.select().from(accessPoints).orderBy(accessPoints.id),
    db.select().from(accessPointDomains).orderBy(accessPointDomains.accessPointId, accessPointDomains.suffix),
  ]);
  return assemble(aps, domains);
}

export async function getAccessPoint(db: Database, id: string): Promise<AccessPointRow | undefined> {
  const [aps, domains] = await db.batch([
    db.select().from(accessPoints).where(eq(accessPoints.id, id)),
    db.select().from(accessPointDomains).where(eq(accessPointDomains.accessPointId, id)).orderBy(accessPointDomains.suffix),
  ]);
  return assemble(aps, domains)[0];
}

/** One statement per row: D1 limits a statement to 100 bound parameters. */
const insertDomains = (db: Database, accessPointId: string, provides: Record<string, string>) =>
  Object.entries(provides).map(([suffix, zoneProviderId]) =>
    db.insert(accessPointDomains).values({ accessPointId, suffix, zoneProviderId }),
  );

/** Atomic (one batch). */
export async function insertAccessPoint(db: Database, { provides, ...accessPoint }: AccessPointRow): Promise<void> {
  await db.batch([db.insert(accessPoints).values(accessPoint), ...insertDomains(db, accessPoint.id, provides)]);
}

/** Replace the whole `provides` mapping atomically. */
export async function replaceProvides(
  db: Database,
  id: string,
  provides: Record<string, string>,
  updatedAt: string,
): Promise<void> {
  await db.batch([
    db.delete(accessPointDomains).where(eq(accessPointDomains.accessPointId, id)),
    ...insertDomains(db, id, provides),
    db.update(accessPoints).set({ updatedAt }).where(eq(accessPoints.id, id)),
  ]);
}

export async function setKeyHash(db: Database, id: string, keyHash: string, updatedAt: string): Promise<void> {
  await db.update(accessPoints).set({ keyHash, updatedAt }).where(eq(accessPoints.id, id));
}

export async function deleteAccessPoint(db: Database, id: string): Promise<void> {
  await db.delete(accessPoints).where(eq(accessPoints.id, id));
}
