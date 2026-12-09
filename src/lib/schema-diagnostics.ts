import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { getDatabasePath } from "./db.ts";
import { getMigrationStatus, MIGRATIONS, SchemaUpgradeError, type Migration } from "./migrations.ts";
import type {
  AppliedMigrationEntry,
  SchemaDiagnosticsReport,
  SchemaUpgradeReasonCode,
  StartupSchemaDiagnostics,
} from "../types/diagnostics.ts";

const PATH_PATTERN = /(?:[A-Za-z]:\\[^\s'"]+|\/(?:Users|home|var|tmp|private|opt|etc|Volumes)\/[^\s'"]+)/g;

export function sanitizeDiagnosticError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || "");
  const cleaned = raw.replace(PATH_PATTERN, "[redacted-path]").trim();
  return cleaned || "Database schema check failed.";
}

export function guidanceForReason(reasonCode: SchemaUpgradeReasonCode): string[] {
  switch (reasonCode) {
    case "up_to_date":
      return [];
    case "pending_migrations":
      return [
        "Export a workspace backup from Settings before applying database upgrades.",
        "Restart the application or run npm run db:migrate to apply pending upgrades transactionally.",
        "Run npm run db:status locally for a read-only check without modifying the database.",
      ];
    case "database_missing":
      return [
        "No database file exists at the configured location yet.",
        "Load the workspace to initialize a new database with the current baseline schema.",
      ];
    case "unsupported_future_version":
      return [
        "Open this database with the newer version of Local Learners Club that created it; downgrades are blocked to protect saved data.",
        "If you intentionally need to run this older app version, restore a compatible workspace backup into a fresh database.",
        "Run npm run db:status locally to inspect recorded versions without modifying the file.",
      ];
    case "history_gap":
      return [
        "The schema_migrations ledger is missing an earlier required version.",
        "Restore a valid database backup before retrying; do not delete ledger rows manually.",
        "Run npm run db:status locally to inspect the recorded schema history read-only.",
      ];
    case "incompatible_baseline":
      return [
        "Existing tables do not match the expected baseline schema columns, so no baseline changes were applied.",
        "Restore a supported backup or add an explicit legacy upgrade migration before retrying.",
        "Existing user data was left untouched without dropping or rewriting tables.",
      ];
    case "invalid_ledger":
      return [
        "The schema_migrations ledger has an invalid structure or invalid entries.",
        "Restore a valid database backup or inspect the database locally with npm run db:status.",
      ];
    case "invalid_migration_definitions":
      return [
        "The application's migration definitions are out of order or duplicated.",
        "Fix the migration registry before restarting the application.",
      ];
    case "migration_failed":
      return [
        "The pending upgrade rolled back inside its transaction; earlier committed data remains intact.",
        "Check disk space, file permissions, or the failing migration change before retrying.",
        "Run npm run db:status locally to verify the last committed schema version.",
      ];
    case "unreadable_database":
      return [
        "Check database file permissions, disk space, and whether the file is a valid SQLite database.",
        "Restore a supported workspace backup if the database file was corrupted or truncated.",
      ];
  }
}

function readAppliedSafely(db: DatabaseSync): AppliedMigrationEntry[] {
  try {
    const ledger = db.prepare("SELECT type FROM sqlite_master WHERE name = 'schema_migrations'").get();
    if (!ledger || ledger.type !== "table") return [];
    return db
      .prepare("SELECT version, applied_at FROM schema_migrations ORDER BY version")
      .all()
      .map((row) => ({
        version: String(row.version ?? ""),
        applied_at: String(row.applied_at ?? ""),
      }));
  } catch {
    return [];
  }
}

function inspectDatabaseSafely(
  db: DatabaseSync,
  migrations: readonly Migration[] = MIGRATIONS
): SchemaDiagnosticsReport {
  const checkedAt = new Date().toISOString();
  const availableVersions = migrations.map(({ version }) => version);
  const latestAppVersion = availableVersions.at(-1) ?? null;

  try {
    const status = getMigrationStatus(db, migrations);
    if (status.pending.length === 0) {
      return {
        status: "ok",
        reasonCode: "up_to_date",
        databaseExists: true,
        readOnly: true,
        currentVersion: status.currentVersion,
        latestAppVersion,
        availableVersions,
        applied: status.applied,
        pending: [],
        summary: status.currentVersion
          ? `Database schema is up to date (${status.currentVersion}).`
          : "Database schema is up to date.",
        error: null,
        guidance: [],
        checkedAt,
      };
    }

    return {
      status: "pending",
      reasonCode: "pending_migrations",
      databaseExists: true,
      readOnly: true,
      currentVersion: status.currentVersion,
      latestAppVersion,
      availableVersions,
      applied: status.applied,
      pending: status.pending,
      summary: `${status.pending.length} pending database ${status.pending.length === 1 ? "upgrade" : "upgrades"} (${status.pending.join(", ")}).`,
      error: null,
      guidance: guidanceForReason("pending_migrations"),
      checkedAt,
    };
  } catch (error) {
    const reasonCode: SchemaUpgradeReasonCode =
      error instanceof SchemaUpgradeError ? error.reasonCode : "unreadable_database";
    const applied = reasonCode === "invalid_ledger" ? [] : readAppliedSafely(db);
    const currentVersion =
      applied.at(-1)?.version ?? (error instanceof SchemaUpgradeError ? error.version : null);

    return {
      status: "error",
      reasonCode,
      databaseExists: true,
      readOnly: true,
      currentVersion,
      latestAppVersion,
      availableVersions,
      applied,
      pending: [],
      summary: summaryForReason(reasonCode),
      error: sanitizeDiagnosticError(error),
      guidance: guidanceForReason(reasonCode),
      checkedAt,
    };
  }
}

function summaryForReason(reasonCode: SchemaUpgradeReasonCode): string {
  switch (reasonCode) {
    case "unsupported_future_version":
      return "Database was created by a newer schema version than this app supports.";
    case "history_gap":
      return "Database migration history has a missing intermediate version.";
    case "incompatible_baseline":
      return "Existing database tables are incompatible with the current baseline schema.";
    case "invalid_ledger":
      return "Database migration ledger is invalid.";
    case "invalid_migration_definitions":
      return "Application migration registry is invalid.";
    case "migration_failed":
      return "A database upgrade failed and rolled back cleanly.";
    case "unreadable_database":
      return "The workspace database could not be opened or read cleanly.";
    case "pending_migrations":
      return "Pending database upgrades have not been applied yet.";
    case "database_missing":
      return "Database file has not been initialized yet.";
    case "up_to_date":
      return "Database schema is up to date.";
  }
}

export function readSchemaDiagnostics(options?: {
  db?: DatabaseSync;
  dbPath?: string;
  migrations?: readonly Migration[];
}): SchemaDiagnosticsReport {
  const migrations = options?.migrations ?? MIGRATIONS;
  const availableVersions = migrations.map(({ version }) => version);
  const latestAppVersion = availableVersions.at(-1) ?? null;
  const checkedAt = new Date().toISOString();

  if (options?.db) {
    return inspectDatabaseSafely(options.db, migrations);
  }

  const filename = options?.dbPath || getDatabasePath();
  if (!fs.existsSync(filename)) {
    return {
      status: "missing",
      reasonCode: "database_missing",
      databaseExists: false,
      readOnly: true,
      currentVersion: null,
      latestAppVersion,
      availableVersions,
      applied: [],
      pending: availableVersions,
      summary: summaryForReason("database_missing"),
      error: null,
      guidance: guidanceForReason("database_missing"),
      checkedAt,
    };
  }

  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(filename, { readOnly: true });
    return inspectDatabaseSafely(db, migrations);
  } catch (error) {
    return {
      status: "error",
      reasonCode: "unreadable_database",
      databaseExists: true,
      readOnly: true,
      currentVersion: null,
      latestAppVersion,
      availableVersions,
      applied: [],
      pending: [],
      summary: summaryForReason("unreadable_database"),
      error: sanitizeDiagnosticError(error),
      guidance: guidanceForReason("unreadable_database"),
      checkedAt,
    };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }
}

export function diagnoseUpgradeFailure(
  error: unknown,
  options?: { dbPath?: string; migrations?: readonly Migration[] }
): StartupSchemaDiagnostics {
  const report = readSchemaDiagnostics(options);
  const reasonCode: SchemaUpgradeReasonCode =
    error instanceof SchemaUpgradeError
      ? error.reasonCode
      : report.status === "error"
      ? report.reasonCode
      : "unreadable_database";

  return {
    status: "error",
    reasonCode,
    databaseExists: report.databaseExists,
    readOnly: true,
    currentVersion: report.currentVersion,
    latestAppVersion: report.latestAppVersion,
    summary: summaryForReason(reasonCode),
    error: sanitizeDiagnosticError(error),
    guidance: guidanceForReason(reasonCode),
    checkedAt: report.checkedAt,
  };
}
