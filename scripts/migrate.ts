import { getDb } from "../src/lib/db.ts";

console.log("[migrate] Running LifeLongLearner database schema migrations...");
const db = getDb();
const tables = db
  .prepare(`SELECT name FROM sqlite_master WHERE type IN ('table', 'view') ORDER BY name`)
  .all() as Array<{ name: string }>;

console.log(`[migrate] Successfully migrated ${tables.length} tables/virtual-tables:`);
console.log(tables.map((t) => ` - ${t.name}`).join("\n"));
