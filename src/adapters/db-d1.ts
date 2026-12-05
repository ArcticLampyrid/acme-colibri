import { drizzle } from "drizzle-orm/d1";
import type { Database } from "../db/database";
import * as schema from "../db/schema";

/** Worker database: Drizzle over the D1 binding. Migrations are applied by `wrangler d1 migrations apply`. */
export const d1Database = (d1: D1Database): Database => drizzle(d1, { schema });
