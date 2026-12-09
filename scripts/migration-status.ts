import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getMigrationStatus, MIGRATIONS } from "../src/lib/migrations.ts";

// Deliberately do not import/getDb: status must not migrate, create directories,
// create a missing database, or change journal mode.
const dataDir = process.env.DATA_DIR || path.join(process.cwd(), "data");
const filename = process.env.DB_PATH || path.join(dataDir, "lifelonglearner.sqlite");
try {
  if (!fs.existsSync(filename)) {
    console.log(JSON.stringify({ databaseExists: false, currentVersion: null, applied: [], pending: MIGRATIONS.map(({ version }) => version) }, null, 2));
  } else {
    const db = new DatabaseSync(filename, { readOnly: true });
    try {
      console.log(JSON.stringify({ databaseExists: true, ...getMigrationStatus(db) }, null, 2));
    } finally {
      db.close();
    }
  }
} catch (error) {
  console.error(`[schema status] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
