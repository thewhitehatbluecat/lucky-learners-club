export type SchemaDiagnosticsStatus = "ok" | "pending" | "error" | "missing";

export type SchemaUpgradeReasonCode =
  | "up_to_date"
  | "pending_migrations"
  | "database_missing"
  | "unsupported_future_version"
  | "history_gap"
  | "incompatible_baseline"
  | "invalid_ledger"
  | "invalid_migration_definitions"
  | "migration_failed"
  | "unreadable_database";

export interface AppliedMigrationEntry {
  version: string;
  applied_at: string;
}

export interface StartupSchemaDiagnostics {
  status: "error";
  reasonCode: SchemaUpgradeReasonCode;
  databaseExists: boolean;
  readOnly: true;
  currentVersion: string | null;
  latestAppVersion: string | null;
  summary: string;
  error: string;
  guidance: string[];
  checkedAt: string;
}

export interface SchemaDiagnosticsReport {
  status: SchemaDiagnosticsStatus;
  reasonCode: SchemaUpgradeReasonCode;
  databaseExists: boolean;
  readOnly: true;
  currentVersion: string | null;
  latestAppVersion: string | null;
  availableVersions: string[];
  applied: AppliedMigrationEntry[];
  pending: string[];
  summary: string;
  error: string | null;
  guidance: string[];
  checkedAt: string;
}
