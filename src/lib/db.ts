import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { runMigrations, SchemaUpgradeError } from "./migrations.ts";

let dbInstance: DatabaseSync | null = null;
let dbInstancePath: string | null = null;
let customTestDbPath: string | null = null;

export function getDataDir(): string {
  return process.env.DATA_DIR || path.join(process.cwd(), "data");
}

function getConnectionConfigPath(): string {
  return path.join(getDataDir(), "db-connection.json");
}

export function expandHomePath(inputPath: string): string {
  const trimmed = inputPath.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function formatFriendlyPath(fullPath: string): string {
  const home = os.homedir();
  const normalized = path.resolve(fullPath);
  if (normalized.startsWith(home + path.sep)) {
    return `~/${path.relative(home, normalized)}`;
  }
  return normalized;
}

export function readConfiguredDbPath(): string | null {
  try {
    const cfgPath = getConnectionConfigPath();
    if (!fs.existsSync(cfgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as { dbPath?: string | null };
    if (parsed.dbPath && typeof parsed.dbPath === "string" && parsed.dbPath.trim()) {
      return expandHomePath(parsed.dbPath);
    }
  } catch {
    // ignore invalid config file and use default path
  }
  return null;
}

export function getDefaultDatabasePath(): string {
  return path.join(getDataDir(), "lifelonglearner.sqlite");
}

export function getDatabasePath(): string {
  if (customTestDbPath) return customTestDbPath;
  if (process.env.DB_PATH) return expandHomePath(process.env.DB_PATH);
  const configured = readConfiguredDbPath();
  if (configured) return configured;
  return getDefaultDatabasePath();
}

export function validateDatabaseFilePath(rawPath: string): string {
  const resolved = expandHomePath(rawPath);
  const ext = path.extname(resolved).toLowerCase();
  if (ext !== ".sqlite" && ext !== ".db" && ext !== ".sqlite3") {
    throw new Error("Database file path must end in .sqlite, .sqlite3, or .db.");
  }
  const home = path.resolve(os.homedir());
  const dataDir = path.resolve(getDataDir());
  const inHome = resolved === home || resolved.startsWith(home + path.sep);
  const inData = resolved === dataDir || resolved.startsWith(dataDir + path.sep);
  if (!inHome && !inData && !customTestDbPath) {
    throw new Error("Connected database file must be inside your user folder (e.g. ~/Desktop) or workspace data folder.");
  }
  const segments = resolved.split(path.sep);
  const blockedDirs = new Set([".ssh", ".aws", ".gnupg", ".kube"]);
  if (segments.some((seg) => blockedDirs.has(seg))) {
    throw new Error("Cannot place or open a database inside a protected credential directory.");
  }
  return resolved;
}

export function switchConnectedDatabase(rawPath: string | null): {
  dbPath: string;
  friendlyPath: string;
  isDefault: boolean;
} {
  const nextPath = rawPath && rawPath.trim() ? validateDatabaseFilePath(rawPath) : getDefaultDatabasePath();
  const parentDir = path.dirname(nextPath);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }

  // Test opening and migrating the target DB before committing the switch
  const candidateDb = openMigratedDatabase(nextPath);

  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
  }
  dbInstance = candidateDb;
  dbInstancePath = nextPath;

  const dataDir = getDataDir();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const cfgPath = getConnectionConfigPath();
  const defaultPath = path.resolve(getDefaultDatabasePath());
  if (path.resolve(nextPath) === defaultPath) {
    if (fs.existsSync(cfgPath)) {
      fs.unlinkSync(cfgPath);
    }
  } else {
    fs.writeFileSync(cfgPath, JSON.stringify({ dbPath: nextPath, updatedAt: nowIso() }, null, 2), "utf8");
  }

  return {
    dbPath: nextPath,
    friendlyPath: formatFriendlyPath(nextPath),
    isDefault: path.resolve(nextPath) === defaultPath,
  };
}

export function getStorageDir(): string {
  const storageDir = path.join(getDataDir(), "storage");
  if (!fs.existsSync(storageDir)) {
    fs.mkdirSync(storageDir, { recursive: true });
  }
  return storageDir;
}

export function getDb(): DatabaseSync {
  const dbPath = getDatabasePath();
  if (dbInstance && dbInstancePath === dbPath) return dbInstance;
  if (dbInstance && dbInstancePath !== dbPath) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
    dbInstancePath = null;
  }
  try {
    const dbDir = path.dirname(dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }
    getStorageDir();
  } catch (error) {
    throw new SchemaUpgradeError(
      "unreadable_database",
      "The workspace database directory could not be prepared. Check folder permissions and disk space.",
      { cause: error }
    );
  }
  dbInstance = openMigratedDatabase(dbPath);
  dbInstancePath = dbPath;
  return dbInstance;
}

export function resetDbForTesting(customDbPath?: string): DatabaseSync {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
    dbInstancePath = null;
  }
  customTestDbPath = customDbPath || null;
  const target = getDatabasePath();
  const targetDir = path.dirname(target);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  for (const suffix of ["", "-wal", "-shm"]) {
    const candidate = `${target}${suffix}`;
    if (fs.existsSync(candidate)) {
      fs.unlinkSync(candidate);
    }
  }
  dbInstance = openMigratedDatabase(target);
  dbInstancePath = target;
  return dbInstance;
}

function openMigratedDatabase(filename: string): DatabaseSync {
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(filename);
  } catch (error) {
    throw new SchemaUpgradeError(
      "unreadable_database",
      "The workspace database could not be opened. Check file permissions, disk space, or restore a supported backup.",
      { cause: error }
    );
  }
  try {
    db.exec("PRAGMA foreign_keys = ON;");
    runMigrations(db);
    db.exec("PRAGMA journal_mode = WAL;");
    return db;
  } catch (error) {
    try {
      db.close();
    } catch {
      // ignore
    }
    if (error instanceof SchemaUpgradeError) {
      throw error;
    }
    throw new SchemaUpgradeError(
      "unreadable_database",
      "The workspace database could not be initialized. Check file permissions, disk space, or restore a supported backup.",
      { cause: error }
    );
  }
}

export { runMigrations, SchemaUpgradeError } from "./migrations.ts";

export function uid(prefix = "id"): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
