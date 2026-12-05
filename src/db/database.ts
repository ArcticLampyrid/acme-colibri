import type { BatchItem, BatchResponse } from "drizzle-orm/batch";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import type * as schema from "./schema";

/**
 * The async Drizzle SQLite database the core depends on. Both drivers satisfy it structurally:
 * `drizzle-orm/d1` (Worker) and `drizzle-orm/libsql` (Docker). `batch` runs its statements as one
 * atomic transaction on both; it is the only multi-statement primitive. `transaction` is omitted because
 * D1 has no interactive transactions.
 */
export type Database = Omit<BaseSQLiteDatabase<"async", unknown, typeof schema>, "transaction"> & {
  batch<U extends BatchItem<"sqlite">, T extends Readonly<[U, ...U[]]>>(batch: T): Promise<BatchResponse<T>>;
};
