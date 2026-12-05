import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import type { Database } from "../db/database";
import * as schema from "../db/schema";

/**
 * Docker database: Drizzle over a local SQLite file through libSQL. Opens (creating if needed) the file at
 * `path`, applies the pending migrations of `migrationsFolder` (`meta/_journal.json`; applied ones are
 * tracked in `__drizzle_migrations`), and returns the database with its `close`.
 */
export async function openSqliteDatabase(path: string, migrationsFolder: string): Promise<{ db: Database; close: () => void }> {
  // One connection: PRAGMAs are per connection, and SQLite has a single writer anyway.
  const client = createClient({ url: pathToFileURL(resolve(path)).href, concurrency: 1 });
  for (const pragma of ["journal_mode = WAL", "synchronous = NORMAL", "busy_timeout = 5000", "foreign_keys = ON"]) {
    await client.execute(`PRAGMA ${pragma}`);
  }
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  return { db, close: () => client.close() };
}
