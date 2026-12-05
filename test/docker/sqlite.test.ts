import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqliteDatabase } from "../../src/adapters/db-sqlite";
import type { Database } from "../../src/db/database";
import { deleteAccessPoint, getAccessPoint, insertAccessPoint } from "../../src/db/accessPoints";
import { deleteZoneProvider, getZoneProvider, insertZoneProvider } from "../../src/db/zoneProviders";

const NOW = "2026-01-01T00:00:00.000Z";
const zone = { id: "z1", type: "cloudflare", config: { zone_id: "a" }, secretsEnc: "v1.x.y", createdAt: NOW, updatedAt: NOW };
const accessPoint = (provides: Record<string, string>) => ({ id: "ap1", keyHash: "0".repeat(64), provides, createdAt: NOW, updatedAt: NOW });

let dir: string;
const closers: (() => void)[] = [];
/** Open the test's database file; every client is closed after the test, even when an assertion fails. */
const open = async (): Promise<Database> => {
  const { db, close } = await openSqliteDatabase(join(dir, "db.sqlite"), "migrations");
  closers.push(close);
  return db;
};
const migrations = (db: Database) => db.all(sql`SELECT * FROM __drizzle_migrations ORDER BY id`);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "colibri-"));
});

afterEach(() => {
  closers.splice(0).forEach((close) => close());
  rmSync(dir, { recursive: true, force: true });
});

describe("SQLite database", () => {
  it("applies migrations once and keeps data across reopen", async () => {
    const first = await open();
    const applied = await migrations(first);
    await insertZoneProvider(first, zone);
    closers.pop()!();

    const second = await open();
    expect(await migrations(second)).toEqual(applied);
    expect(await second.get(sql`PRAGMA journal_mode`)).toEqual({ journal_mode: "wal" });
    expect(await second.get(sql`PRAGMA synchronous`)).toEqual({ synchronous: 1 }); // NORMAL
    expect(await getZoneProvider(second, "z1")).toEqual(zone);
  });

  it("enforces foreign keys and rolls back a failing batch", async () => {
    const db = await open();
    // The second statement of the batch violates the zone provider foreign key: the first must roll back.
    await expect(insertAccessPoint(db, accessPoint({ "main.com": "missing" }))).rejects.toThrow();
    expect(await getAccessPoint(db, "ap1")).toBeUndefined();

    await insertZoneProvider(db, zone);
    await insertAccessPoint(db, accessPoint({ "main.com": "z1" }));
    await expect(deleteZoneProvider(db, "z1")).rejects.toThrow(); // ON DELETE RESTRICT
    await deleteAccessPoint(db, "ap1"); // ON DELETE CASCADE removes the domain row, so the zone provider is free
    await deleteZoneProvider(db, "z1");
  });
});
