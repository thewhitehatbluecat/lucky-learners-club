import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { NextRequest } from "next/server";
import { BASELINE_SCHEMA_SQL } from "../src/lib/baseline-schema.ts";
import { getDatabasePath, getDb, nowIso, resetDbForTesting, uid } from "../src/lib/db.ts";
import { MIGRATIONS, runMigrations, SchemaUpgradeError } from "../src/lib/migrations.ts";
import {
  diagnoseUpgradeFailure,
  readSchemaDiagnostics,
  sanitizeDiagnosticError,
} from "../src/lib/schema-diagnostics.ts";
import {
  createSessionForUser,
  ensureUserWorkspace,
  getAuthUserFromRequestReadOnly,
  hashPassword,
} from "../src/lib/security.ts";

function makeTempDir(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lll-diag-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function mockRequest(options: { cookie?: string; bearer?: string } = {}): NextRequest {
  const headers = new Headers();
  if (options.bearer) {
    headers.set("authorization", `Bearer ${options.bearer}`);
  }
  return {
    headers,
    cookies: {
      get: (name: string) =>
        name === "lll_session" && options.cookie ? { name, value: options.cookie } : undefined,
    },
  } as unknown as NextRequest;
}

test("readSchemaDiagnostics is strictly read-only on missing and pre-ledger databases", (t) => {
  const dir = makeTempDir(t);
  const missingPath = path.join(dir, "absent", "missing.sqlite");
  const missing = readSchemaDiagnostics({ dbPath: missingPath });
  assert.equal(missing.status, "missing");
  assert.equal(missing.reasonCode, "database_missing");
  assert.equal(missing.databaseExists, false);
  assert.equal(missing.readOnly, true);
  assert.deepEqual(missing.pending, MIGRATIONS.map((m) => m.version));
  assert.equal(fs.existsSync(path.dirname(missingPath)), false);

  const legacyPath = path.join(dir, "legacy.sqlite");
  const legacyDb = new DatabaseSync(legacyPath);
  legacyDb.exec(BASELINE_SCHEMA_SQL);
  legacyDb.close();
  const bytesBefore = fs.readFileSync(legacyPath);

  const legacy = readSchemaDiagnostics({ dbPath: legacyPath });
  assert.equal(legacy.status, "pending");
  assert.equal(legacy.reasonCode, "pending_migrations");
  assert.equal(legacy.databaseExists, true);
  assert.equal(legacy.currentVersion, null);
  assert.deepEqual(legacy.applied, []);
  assert.deepEqual(legacy.pending, MIGRATIONS.map((m) => m.version));
  assert.ok(legacy.guidance.length >= 2);
  assert.deepEqual(fs.readFileSync(legacyPath), bytesBefore);
});

test("readSchemaDiagnostics reports healthy status against an active WAL database", (t) => {
  const dir = makeTempDir(t);
  const dbPath = path.join(dir, "active.sqlite");
  resetDbForTesting(dbPath);
  assert.equal(getDatabasePath(), dbPath);

  const latestVersion = MIGRATIONS[MIGRATIONS.length - 1].version;
  const report = readSchemaDiagnostics();
  assert.equal(report.status, "ok");
  assert.equal(report.reasonCode, "up_to_date");
  assert.equal(report.currentVersion, latestVersion);
  assert.equal(report.latestAppVersion, latestVersion);
  assert.equal(report.applied.length, MIGRATIONS.length);
  assert.deepEqual(
    report.applied.map((entry) => entry.version),
    MIGRATIONS.map((m) => m.version)
  );
  assert.deepEqual(report.pending, []);
  assert.equal(report.error, null);
  assert.equal(report.readOnly, true);
});

test("diagnostics classify future versions, history gaps, incompatible baselines, rolled-back migrations, and corrupt files safely", (t) => {
  const dir = makeTempDir(t);

  // 1. Unsupported future version
  const futurePath = path.join(dir, "future.sqlite");
  const futureDb = new DatabaseSync(futurePath);
  runMigrations(futureDb);
  futureDb.exec("INSERT INTO schema_migrations VALUES ('9999_future', '2026-11-14T00:00:00.000Z')");
  futureDb.close();

  const futureReport = readSchemaDiagnostics({ dbPath: futurePath });
  assert.equal(futureReport.status, "error");
  assert.equal(futureReport.reasonCode, "unsupported_future_version");
  assert.equal(futureReport.currentVersion, "9999_future");
  assert.match(futureReport.error || "", /Unsupported database schema version 9999_future/);
  assert.ok(futureReport.guidance.some((line) => /newer version/i.test(line)));

  let thrownFuture: unknown = null;
  try {
    const reopen = new DatabaseSync(futurePath);
    try {
      runMigrations(reopen);
    } finally {
      reopen.close();
    }
  } catch (err) {
    thrownFuture = err;
  }
  assert.ok(thrownFuture instanceof SchemaUpgradeError);
  const startupFuture = diagnoseUpgradeFailure(thrownFuture, { dbPath: futurePath });
  assert.equal(startupFuture.status, "error");
  assert.equal(startupFuture.reasonCode, "unsupported_future_version");
  assert.equal(startupFuture.currentVersion, "9999_future");

  // 2. History gap
  const gapPath = path.join(dir, "gap.sqlite");
  const gapDb = new DatabaseSync(gapPath);
  runMigrations(gapDb);
  gapDb.exec("DELETE FROM schema_migrations WHERE version = '0001_baseline'");
  gapDb.exec("INSERT INTO schema_migrations VALUES ('9001_future', '2026-11-14T00:00:00.000Z')");
  gapDb.close();
  const gapReport = readSchemaDiagnostics({
    dbPath: gapPath,
    migrations: [...MIGRATIONS, { version: "9001_future", up: () => {} }],
  });
  assert.equal(gapReport.status, "error");
  assert.equal(gapReport.reasonCode, "history_gap");

  // 3. Incompatible baseline
  const incompatPath = path.join(dir, "incompat.sqlite");
  const incompatDb = new DatabaseSync(incompatPath);
  incompatDb.exec("CREATE TABLE users (id TEXT PRIMARY KEY)");
  let thrownIncompat: unknown = null;
  try {
    runMigrations(incompatDb);
  } catch (err) {
    thrownIncompat = err;
  } finally {
    incompatDb.close();
  }
  assert.ok(thrownIncompat instanceof SchemaUpgradeError);
  assert.equal(thrownIncompat.reasonCode, "incompatible_baseline");
  const startupIncompat = diagnoseUpgradeFailure(thrownIncompat, { dbPath: incompatPath });
  assert.equal(startupIncompat.reasonCode, "incompatible_baseline");
  assert.match(startupIncompat.error, /Baseline incompatible column users\.email/);

  // 4. Rolled-back failing migration & path sanitization
  const failPath = path.join(dir, "fail.sqlite");
  const failDb = new DatabaseSync(failPath);
  runMigrations(failDb);
  let thrownRollback: unknown = null;
  const failingMigrations = [
    ...MIGRATIONS,
    {
      version: "9001_test_fail",
      up: () => {
        throw new Error(`disk problem at ${path.join(dir, "secret.sqlite")}`);
      },
    },
  ];
  try {
    runMigrations(failDb, failingMigrations);
  } catch (err) {
    thrownRollback = err;
  } finally {
    failDb.close();
  }
  assert.ok(thrownRollback instanceof SchemaUpgradeError);
  const startupFail = diagnoseUpgradeFailure(thrownRollback, {
    dbPath: failPath,
    migrations: failingMigrations,
  });
  assert.equal(startupFail.reasonCode, "migration_failed");
  assert.match(startupFail.error, /9001_test_fail.*rolled back/);
  assert.doesNotMatch(startupFail.error, /secret\.sqlite/);
  assert.match(sanitizeDiagnosticError("Failed reading /Users/alice/private.sqlite"), /\[redacted-path\]/);

  // 5. Corrupt non-SQLite file
  const corruptPath = path.join(dir, "corrupt.sqlite");
  fs.writeFileSync(corruptPath, "not a sqlite database");
  const corruptReport = readSchemaDiagnostics({ dbPath: corruptPath });
  assert.equal(corruptReport.status, "error");
  assert.equal(corruptReport.reasonCode, "unreadable_database");
});

test("read-only diagnostics authentication enforces isolation, rejects expired/invalid tokens, and never auto-migrates", (t) => {
  const dir = makeTempDir(t);

  // Missing DB rejects unauthenticated without creating files
  const missingDb = path.join(dir, "missing", "db.sqlite");
  assert.equal(getAuthUserFromRequestReadOnly(mockRequest({ cookie: "sess_fake" }), missingDb).status, "unauthenticated");
  assert.equal(fs.existsSync(missingDb), false);

  // Empty/uninitialized DB with no sessions table returns schema_unavailable
  const emptyDbPath = path.join(dir, "empty.sqlite");
  const emptyDb = new DatabaseSync(emptyDbPath);
  emptyDb.exec("CREATE TABLE unrelated (id TEXT)");
  emptyDb.close();
  assert.equal(getAuthUserFromRequestReadOnly(mockRequest({ cookie: "sess_fake" }), emptyDbPath).status, "schema_unavailable");

  // Active WAL DB with two isolated users + expired token
  const dbPath = path.join(dir, "auth.sqlite");
  const db = resetDbForTesting(dbPath);
  const aliceId = uid("usr");
  const bobId = uid("usr");
  const now = nowIso();
  db.prepare("INSERT INTO users (id,email,name,password_hash,timezone,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").run(
    aliceId,
    "alice-diag@example.test",
    "Alice Diag",
    hashPassword("secret123"),
    "America/New_York",
    now,
    now
  );
  db.prepare("INSERT INTO users (id,email,name,password_hash,timezone,created_at,updated_at) VALUES (?,?,?,?,?,?,?)").run(
    bobId,
    "bob-diag@example.test",
    "Bob Diag",
    hashPassword("secret123"),
    "America/New_York",
    now,
    now
  );
  const aliceWs = ensureUserWorkspace(aliceId, "Alice Secret Space");
  const bobWs = ensureUserWorkspace(bobId, "Bob Secret Space");
  const aliceToken = createSessionForUser(aliceId);
  const bobToken = createSessionForUser(bobId);
  const expiredToken = "sess_expired_test_token";
  db.prepare("INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(
    expiredToken,
    aliceId,
    "2020-01-01T00:00:00.000Z",
    now
  );

  assert.equal(getAuthUserFromRequestReadOnly(mockRequest()).status, "unauthenticated");
  assert.equal(getAuthUserFromRequestReadOnly(mockRequest({ cookie: "sess_unknown" })).status, "unauthenticated");
  assert.equal(getAuthUserFromRequestReadOnly(mockRequest({ cookie: expiredToken })).status, "unauthenticated");
  // Read-only check must not delete expired session rows
  assert.ok(db.prepare("SELECT token FROM sessions WHERE token = ?").get(expiredToken));

  const authAlice = getAuthUserFromRequestReadOnly(mockRequest({ cookie: aliceToken }));
  assert.equal(authAlice.status, "authenticated");
  assert.equal(authAlice.user.id, aliceId);
  assert.equal(authAlice.user.workspaceId, aliceWs);

  const authBob = getAuthUserFromRequestReadOnly(mockRequest({ bearer: bobToken }));
  assert.equal(authBob.status, "authenticated");
  assert.equal(authBob.user.id, bobId);
  assert.equal(authBob.user.workspaceId, bobWs);

  const diagPayload = JSON.stringify(readSchemaDiagnostics());
  assert.doesNotMatch(diagPayload, /alice-diag|bob-diag|Alice Secret|Bob Secret|sess_/i);

  // Pre-ledger DB with valid session authenticates read-only without auto-migrating
  const legacyAuthPath = path.join(dir, "legacy-auth.sqlite");
  const legacyDb = new DatabaseSync(legacyAuthPath);
  legacyDb.exec(BASELINE_SCHEMA_SQL);
  legacyDb
    .prepare("INSERT INTO users (id,email,name,password_hash,timezone,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
    .run(aliceId, "alice-legacy@example.test", "Alice Legacy", "hash", "UTC", now, now);
  legacyDb
    .prepare("INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .run("sess_legacy_valid", aliceId, "2099-01-01T00:00:00.000Z", now);
  legacyDb.close();
  const legacyBytes = fs.readFileSync(legacyAuthPath);

  const legacyAuth = getAuthUserFromRequestReadOnly(mockRequest({ cookie: "sess_legacy_valid" }), legacyAuthPath);
  assert.equal(legacyAuth.status, "authenticated");
  assert.equal(legacyAuth.user.id, aliceId);
  const legacyReport = readSchemaDiagnostics({ dbPath: legacyAuthPath });
  assert.equal(legacyReport.status, "pending");
  assert.deepEqual(legacyReport.pending, MIGRATIONS.map((m) => m.version));
  assert.deepEqual(fs.readFileSync(legacyAuthPath), legacyBytes);

  // Sanity check that getDb() still works for normal callers after resetDbForTesting
  assert.equal(getDb(), db);
});

test("diagnostics do not expose malformed ledger values or classify them as a corrupt database", (t) => {
  const dir = makeTempDir(t);
  const filename = path.join(dir, "invalid-ledger.sqlite");
  const db = new DatabaseSync(filename);
  db.exec("CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  db.prepare("INSERT INTO schema_migrations VALUES (?, ?)").run("private@example.invalid", "not-a-date");
  db.close();
  const bytes = fs.readFileSync(filename);
  const result = readSchemaDiagnostics({ dbPath: filename });
  assert.equal(result.reasonCode, "invalid_ledger");
  assert.deepEqual(result.applied, []);
  assert.equal(result.currentVersion, null);
  assert.doesNotMatch(JSON.stringify(result), /private@example/);
  assert.deepEqual(fs.readFileSync(filename), bytes);
});

test("read-only authentication rejects malformed expiry dates without deleting sessions", (t) => {
  const dir = makeTempDir(t);
  const filename = path.join(dir, "expiry.sqlite");
  const db = new DatabaseSync(filename);
  try {
    runMigrations(db);
    db.prepare("INSERT INTO users (id,email,name,password_hash,timezone,created_at,updated_at) VALUES (?,?,?,?,?,?,?)")
      .run("expiry-user", "expiry@test.invalid", "Test", "hash", "UTC", nowIso(), nowIso());
    for (const [token, expiry] of [["invalid-expiry", "invalid"], ["empty-expiry", ""], ["expired", "2000-01-01T00:00:00.000Z"]]) {
      db.prepare("INSERT INTO sessions (token,user_id,expires_at,created_at) VALUES (?,?,?,?)").run(token, "expiry-user", expiry, nowIso());
      assert.equal(getAuthUserFromRequestReadOnly(mockRequest({ cookie: token }), filename).status, "unauthenticated");
    }
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sessions").get()?.count, 3);
  } finally { db.close(); }
});
