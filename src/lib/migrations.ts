import { DatabaseSync } from "node:sqlite";
import { BASELINE_SCHEMA_SQL } from "./baseline-schema.ts";
import type { SchemaUpgradeReasonCode } from "../types/diagnostics.ts";

export class SchemaUpgradeError extends Error {
  readonly reasonCode: SchemaUpgradeReasonCode;
  readonly version: string | null;

  constructor(
    reasonCode: SchemaUpgradeReasonCode,
    message: string,
    options?: { version?: string | null; cause?: unknown }
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "SchemaUpgradeError";
    this.reasonCode = reasonCode;
    this.version = options?.version ?? null;
  }
}

export type Migration = Readonly<{
  version: string;
  up: (db: DatabaseSync) => void;
}>;

type Column = { name: string; type: string; notnull: number; pk: number };
const quoteIdentifier = (name: string) => `"${name.replaceAll('"', '""')}"`;

function baseline(db: DatabaseSync): void {
  // Inspect the frozen schema using SQLite itself, rather than parsing SQL.
  // Missing tables can be created safely. Existing incompatible columns require
  // an explicit migration; never guess values for a populated legacy table.
  const reference = new DatabaseSync(":memory:");
  try {
    reference.exec(BASELINE_SCHEMA_SQL);
    const tables = reference.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[];
    for (const { name } of tables) {
      const existing = db.prepare("SELECT type FROM sqlite_master WHERE name = ?").get(name);
      if (!existing) continue;
      if (existing.type !== "table") {
        throw new SchemaUpgradeError("incompatible_baseline", `Baseline requires table ${name}.`, {
          version: "0001_baseline",
        });
      }
      const expected = reference.prepare(`PRAGMA table_info(${quoteIdentifier(name)})`).all() as Column[];
      const actual = db.prepare(`PRAGMA table_info(${quoteIdentifier(name)})`).all() as Column[];
      for (const column of expected) {
        const found = actual.find((item) => item.name === column.name);
        if (!found || found.type.toUpperCase() !== column.type.toUpperCase() || found.pk !== column.pk || found.notnull !== column.notnull) {
          throw new SchemaUpgradeError(
            "incompatible_baseline",
            `Baseline incompatible column ${name}.${column.name}; restore a supported backup or add an explicit legacy upgrade. No baseline changes were applied.`,
            { version: "0001_baseline" }
          );
        }
      }
    }
    db.exec(BASELINE_SCHEMA_SQL);
  } finally {
    reference.close();
  }
}

// Append only, in ascending order. Never rename/reorder/remove a delivered ID or
// edit its up function. Product columns belong in a new migration, not baseline.
export const MIGRATIONS: readonly Migration[] = Object.freeze([
  Object.freeze({ version: "0001_baseline", up: baseline }),
  Object.freeze({
    version: "0002_workspace_request_receipts",
    up: (db: DatabaseSync) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS workspace_request_receipts (
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
          request_id TEXT NOT NULL,
          action TEXT NOT NULL,
          response_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (user_id, workspace_id, request_id)
        );
        CREATE INDEX IF NOT EXISTS idx_workspace_request_receipts_created_at
          ON workspace_request_receipts (user_id, workspace_id, created_at DESC);
      `);
    },
  }),
  Object.freeze({
    version: "0003_workspace_appearance",
    up: (db: DatabaseSync) => {
      db.exec(`
        ALTER TABLE workspaces ADD COLUMN theme TEXT NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'light'));
        ALTER TABLE workspaces ADD COLUMN sidebar_collapsed INTEGER NOT NULL DEFAULT 0 CHECK (sidebar_collapsed IN (0, 1));
      `);
    },
  }),
  Object.freeze({
    version: "0004_task_revisions",
    up: (db: DatabaseSync) => {
      db.exec("ALTER TABLE tasks ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1)");
    },
  }),
  Object.freeze({
    version: "0005_desktop_file_links",
    up: (db: DatabaseSync) => {
      db.exec("ALTER TABLE sources ADD COLUMN local_file_path TEXT");
    },
  }),
  Object.freeze({
    version: "0006_source_reading_progress",
    up: (db: DatabaseSync) => {
      db.exec(
        "ALTER TABLE sources ADD COLUMN last_read_page INTEGER NOT NULL DEFAULT 1 CHECK (last_read_page >= 1)"
      );
    },
  }),
  Object.freeze({
    version: "0007_note_properties",
    up: (db: DatabaseSync) => {
      db.exec(`
        ALTER TABLE pages ADD COLUMN status TEXT NOT NULL DEFAULT 'in_progress';
        ALTER TABLE pages ADD COLUMN category TEXT NOT NULL DEFAULT 'Study';
        ALTER TABLE pages ADD COLUMN note_date TEXT;
      `);
    },
  }),
  Object.freeze({
    version: "0008_user_accounts_and_auth",
    up: (db: DatabaseSync) => {
      db.exec(`
        ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member'));
        ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled'));
        ALTER TABLE users ADD COLUMN last_login_at TEXT;

        UPDATE users
        SET role = 'admin'
        WHERE id = (SELECT id FROM users ORDER BY created_at ASC LIMIT 1)
          AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin');

        CREATE TABLE IF NOT EXISTS auth_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          allow_signup INTEGER NOT NULL DEFAULT 1 CHECK (allow_signup IN (0, 1)),
          require_invite_code INTEGER NOT NULL DEFAULT 0 CHECK (require_invite_code IN (0, 1)),
          allow_desktop_for_admins INTEGER NOT NULL DEFAULT 1 CHECK (allow_desktop_for_admins IN (0, 1)),
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS auth_invite_codes (
          id TEXT PRIMARY KEY,
          code TEXT UNIQUE NOT NULL,
          label TEXT NOT NULL DEFAULT '',
          role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
          max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses >= 1),
          used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
          expires_at TEXT,
          created_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          revoked_at TEXT,
          created_at TEXT NOT NULL
        );

        ALTER TABLE sessions ADD COLUMN user_agent TEXT;
        ALTER TABLE sessions ADD COLUMN last_seen_at TEXT;

        CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));
        CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions (user_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions (expires_at);
        CREATE INDEX IF NOT EXISTS idx_auth_invite_codes_code ON auth_invite_codes (code);
      `);
    },
  }),
]);

function validateDefinitions(migrations: readonly Migration[]): void {
  let previous = "";
  for (const { version } of migrations) {
    if (!/^\d{4}_[a-z0-9_]+$/.test(version) || version <= previous) {
      throw new SchemaUpgradeError(
        "invalid_migration_definitions",
        "Migration IDs must be unique, ordered NNNN_name values.",
        { version }
      );
    }
    previous = version;
  }
}

export function getMigrationStatus(db: DatabaseSync, migrations: readonly Migration[] = MIGRATIONS) {
  validateDefinitions(migrations);
  const ledger = db.prepare("SELECT type FROM sqlite_master WHERE name = 'schema_migrations'").get();
  if (ledger && ledger.type !== "table") {
    throw new SchemaUpgradeError("invalid_ledger", "Invalid schema_migrations ledger; expected a table.");
  }
  let applied: { version: string; applied_at: string }[] = [];
  if (ledger) {
    // SQLite's permissive typing can admit malformed or duplicate history in a
    // legacy/tampered ledger. Reject it before any upgrade writes or UI output.
    const columns = db.prepare('PRAGMA table_info("schema_migrations")').all() as Column[];
    if (!columns.some((c) => c.name === "version" && c.type.toUpperCase() === "TEXT" && c.pk === 1)
      || !columns.some((c) => c.name === "applied_at" && c.type.toUpperCase() === "TEXT" && c.notnull === 1)) {
      throw new SchemaUpgradeError("invalid_ledger", "Invalid migration ledger columns; restore a valid database backup.");
    }
    const rows = db.prepare("SELECT version, applied_at FROM schema_migrations ORDER BY version").all();
    const seen = new Set<string>();
    for (const row of rows) {
      if (typeof row.version !== "string" || !/^\d{4}_[a-z0-9_]+$/.test(row.version)
        || seen.has(row.version) || typeof row.applied_at !== "string"
        || !Number.isFinite(Date.parse(row.applied_at))) {
        throw new SchemaUpgradeError("invalid_ledger", "Invalid migration ledger entries; restore a valid database backup.");
      }
      seen.add(row.version);
      applied.push({ version: row.version, applied_at: row.applied_at });
    }
  }
  for (let index = 0; index < applied.length; index++) {
    const { version } = applied[index];
    if (!migrations.some((migration) => migration.version === version)) {
      throw new SchemaUpgradeError(
        "unsupported_future_version",
        `Unsupported database schema version ${version}. Use the application version that created it or a newer compatible version; downgrades are not supported.`,
        { version }
      );
    }
    if (version !== migrations[index]?.version) {
      throw new SchemaUpgradeError(
        "history_gap",
        `Migration history has a gap before ${version}; restore a valid backup.`,
        { version }
      );
    }
  }
  return {
    currentVersion: applied.at(-1)?.version ?? null,
    applied,
    pending: migrations.slice(applied.length).map(({ version }) => version),
  };
}

export function runMigrations(db: DatabaseSync, migrations: readonly Migration[] = MIGRATIONS): void {
  // Never take ownership of (or roll back) a caller's transaction.
  if (db.isTransaction) {
    throw new SchemaUpgradeError("migration_failed", "Database upgrades require a connection without an active transaction. No migration changes were applied.");
  }
  // Check before any writes, including creation of the ledger.
  getMigrationStatus(db, migrations);
  for (const migration of migrations) {
    try {
      db.exec("BEGIN IMMEDIATE");
      // Recheck under the write lock so another process cannot apply it twice.
      const status = getMigrationStatus(db, migrations);
      if (status.pending.includes(migration.version)) {
        db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
        migration.up(db);
        db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)")
          .run(migration.version, new Date().toISOString());
      }
      db.exec("COMMIT");
    } catch (error) {
      const hadTransaction = db.isTransaction;
      if (hadTransaction) db.exec("ROLLBACK");
      const reasonCode = error instanceof SchemaUpgradeError ? error.reasonCode : "migration_failed";
      const version = error instanceof SchemaUpgradeError && error.version ? error.version : migration.version;
      throw new SchemaUpgradeError(
        reasonCode,
        `Database upgrade ${migration.version} failed; ${hadTransaction ? "this migration was rolled back" : "no migration changes were applied"}. ${error instanceof Error ? error.message : String(error)}`,
        { version, cause: error }
      );
    }
  }
}
