import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { BASELINE_SCHEMA_SQL } from "../src/lib/baseline-schema.ts";
import { getMigrationStatus, MIGRATIONS, runMigrations } from "../src/lib/migrations.ts";

function fixture(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lll-migration-"));
  const filename = path.join(dir, "test.sqlite");
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA foreign_keys = ON");
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { db, filename, dir };
}
function snapshot(db: DatabaseSync) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[];
  return tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all().sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))]);
}
function statusCommand(filename: string, dir: string) {
  return spawnSync(process.execPath, ["--experimental-strip-types", "scripts/migration-status.ts"], {
    cwd: process.cwd(), env: { ...process.env, DB_PATH: filename, DATA_DIR: dir }, encoding: "utf8",
  });
}

test("fresh initialization creates the schema and baseline once across disk reopen", (t) => {
  const { db, filename } = fixture(t);
  runMigrations(db);
  const initial = snapshot(db);
  assert.equal(getMigrationStatus(db).currentVersion, MIGRATIONS[MIGRATIONS.length - 1].version);
  assert.deepEqual(getMigrationStatus(db).pending, []);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'source_versions'").get());
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'workspace_request_receipts'").get());
  for (let index = 0; index < 2; index++) {
    const reopened = new DatabaseSync(filename);
    try { runMigrations(reopened); assert.deepEqual(snapshot(reopened), initial); }
    finally { reopened.close(); }
  }
});

test("populated pre-ledger fixture retains every row, relationship, citation and local-only setting", (t) => {
  const { db } = fixture(t);
  db.exec(BASELINE_SCHEMA_SQL);
  db.exec(`
    INSERT INTO users VALUES ('u1', 'one@test.invalid', 'One', 'hash1', 'UTC', 'date', 'date');
    INSERT INTO users VALUES ('u2', 'two@test.invalid', 'Two', 'hash2', 'UTC', 'date', 'date');
    INSERT INTO workspaces (id,user_id,name,created_at,updated_at) VALUES ('w1','u1','One','date','date'), ('w2','u2','Two','date','date');
    INSERT INTO spaces (id,workspace_id,user_id,name,local_only,created_at,updated_at) VALUES ('s1','w1','u1','Private',1,'date','date'), ('s2','w2','u2','Other',0,'date','date');
    INSERT INTO pages (id,workspace_id,space_id,user_id,title,plain_text,created_at,updated_at) VALUES ('p1','w1','s1','u1','Saved','Keep this','date','date');
    INSERT INTO tasks (id,workspace_id,space_id,user_id,title,linked_page_ids_json,created_at,updated_at) VALUES ('t1','w1','s1','u1','Saved task','["p1"]','date','date');
    INSERT INTO sources (id,workspace_id,user_id,title,source_type,created_at,updated_at) VALUES ('src','w1','u1','Source','text','date','date');
    INSERT INTO source_versions (id,source_id,user_id,version,content_hash,extraction_method,raw_text,created_at) VALUES ('v1','src','u1',1,'hash','text','Exact passage','date');
    INSERT INTO source_chunks (id,source_id,source_version_id,user_id,workspace_id,version,chunk_index,evidence_id,content,created_at) VALUES ('c1','src','v1','u1','w1',1,0,'e1','Exact passage','date');
    INSERT INTO source_chunks_fts (chunk_id,source_id,user_id,evidence_id,title,content) VALUES ('c1','src','u1','e1','Source','Exact passage');
    INSERT INTO source_space_links (id,source_id,space_id,user_id,created_at) VALUES ('link','src','s1','u1','date');
    INSERT INTO citations (id,user_id,workspace_id,target_type,target_id,source_id,source_version_id,source_version,chunk_id,evidence_id,quote,created_at) VALUES ('cite','u1','w1','page','p1','src','v1',1,'c1','e1','Exact passage','date');
  `);
  const before = snapshot(db);
  runMigrations(db, MIGRATIONS.slice(0, 1));
  assert.deepEqual(snapshot(db).filter(([name]) => name !== 'schema_migrations'), before);
  // Upgrading populated baseline through appearance, task revision, and auth columns retains prior data.
  runMigrations(db);
  assert.deepEqual(
    snapshot(db).filter(([name]) => name !== 'schema_migrations' && name !== 'workspace_request_receipts' && name !== 'workspaces' && name !== 'tasks' && name !== 'sources' && name !== 'pages' && name !== 'users' && name !== 'sessions' && name !== 'auth_settings' && name !== 'auth_invite_codes'),
    before.filter(([name]) => name !== 'workspaces' && name !== 'tasks' && name !== 'sources' && name !== 'pages' && name !== 'users' && name !== 'sessions')
  );
  assert.deepEqual(
    db.prepare("SELECT id, email, role, status FROM users ORDER BY id").all().map((row) => ({ ...row })),
    [
      { id: "u1", email: "one@test.invalid", role: "admin", status: "active" },
      { id: "u2", email: "two@test.invalid", role: "member", status: "active" },
    ]
  );
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'auth_settings'").get());
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'auth_invite_codes'").get());
  assert.deepEqual(
    { ...(db.prepare("SELECT id, title, status, category, note_date FROM pages WHERE id = 'p1'").get() as Record<string, unknown>) },
    { id: "p1", title: "Saved", status: "in_progress", category: "Study", note_date: null }
  );
  assert.deepEqual(db.prepare("SELECT id, user_id, name, theme, sidebar_collapsed FROM workspaces ORDER BY id").all().map((row) => ({ ...row })), [
    { id: "w1", user_id: "u1", name: "One", theme: "dark", sidebar_collapsed: 0 },
    { id: "w2", user_id: "u2", name: "Two", theme: "dark", sidebar_collapsed: 0 },
  ]);
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'workspace_request_receipts'").get());
  assert.equal(db.prepare("SELECT count(*) AS count FROM workspace_request_receipts").get()?.count, 0);
  assert.equal(db.prepare("SELECT revision FROM tasks WHERE id = 't1'").get()?.revision, 1);
  assert.equal(getMigrationStatus(db).currentVersion, MIGRATIONS[MIGRATIONS.length - 1].version);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(db.prepare("SELECT count(*) AS count FROM pages WHERE user_id = 'u2'").get()?.count, 0);
  assert.equal(db.prepare("SELECT local_only FROM spaces WHERE id = 's1'").get()?.local_only, 1);
});

test("baseline recognizes a partial supported schema but rejects missing/incompatible columns atomically", (t) => {
  const { db } = fixture(t);
  db.exec("CREATE TABLE unrelated (value TEXT); INSERT INTO unrelated VALUES ('keep')");
  db.exec("CREATE TABLE users (id TEXT PRIMARY KEY)");
  const before = snapshot(db);
  assert.throws(() => runMigrations(db), /Baseline incompatible column users.email/);
  assert.deepEqual(snapshot(db), before);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'schema_migrations'").get(), undefined);
  db.exec("DROP TABLE users"); // Only the deliberately invalid, empty test fixture.
  runMigrations(db);
  assert.equal(db.prepare("SELECT value FROM unrelated").get()?.value, "keep");
});

test("pending additive upgrade succeeds once; failing schema/data writes and ledger entry roll back", (t) => {
  const { db } = fixture(t);
  runMigrations(db);
  const additive = { version: "9001_test_upgrade", up: (connection: DatabaseSync) => {
    connection.exec("ALTER TABLE users ADD COLUMN test_flag INTEGER NOT NULL DEFAULT 0; CREATE TABLE upgrade_probe (value TEXT); INSERT INTO upgrade_probe VALUES ('saved')");
  } };
  const upgraded = [...MIGRATIONS, additive];
  runMigrations(db, upgraded);
  const before = snapshot(db);
  const failing = [...upgraded, { version: "9002_test_failure", up: (connection: DatabaseSync) => {
    connection.exec("UPDATE upgrade_probe SET value = 'lost'; ALTER TABLE upgrade_probe ADD COLUMN rolled_back TEXT; CREATE TABLE must_not_exist (id TEXT)");
    throw new Error("injected failure");
  } }];
  assert.throws(() => runMigrations(db, failing), /9002_test_failure.*rolled back.*injected failure/);
  assert.deepEqual(snapshot(db), before);
  assert.deepEqual(db.prepare("PRAGMA table_info(upgrade_probe)").all().map(row => row.name), ["value"]);
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'must_not_exist'").get(), undefined);
  runMigrations(db, upgraded);
  assert.deepEqual(snapshot(db), before);
  assert.equal(db.isTransaction, false);
});

test("unknown future versions, ledger gaps and invalid definitions are rejected without writes", (t) => {
  const { db } = fixture(t);
  runMigrations(db);
  db.exec("INSERT INTO schema_migrations VALUES ('9999_future', '2026-11-14T00:00:00.000Z')");
  const before = snapshot(db);
  assert.throws(() => runMigrations(db), /Unsupported database schema version 9999_future/);
  assert.deepEqual(snapshot(db), before);
  assert.throws(() => runMigrations(db, [...MIGRATIONS, ...MIGRATIONS]), /unique, ordered/);
  db.exec("DELETE FROM schema_migrations WHERE version = '0001_baseline'");
  assert.throws(() => runMigrations(db, [...MIGRATIONS, { version: '9999_future', up: () => {} }]), /history has a gap/);
});

test("status CLI is read-only for missing, legacy, migrated and unsupported databases", (t) => {
  const { db, filename, dir } = fixture(t);
  const missing = path.join(dir, 'absent', 'missing.sqlite');
  const absent = statusCommand(missing, path.dirname(missing));
  assert.equal(absent.status, 0, absent.stderr);
  assert.equal(JSON.parse(absent.stdout).databaseExists, false);
  assert.equal(fs.existsSync(path.dirname(missing)), false);
  db.exec(BASELINE_SCHEMA_SQL);
  let bytes = fs.readFileSync(filename);
  const legacy = statusCommand(filename, dir);
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.deepEqual(JSON.parse(legacy.stdout).pending, MIGRATIONS.map((m) => m.version));
  assert.deepEqual(fs.readFileSync(filename), bytes);
  runMigrations(db);
  bytes = fs.readFileSync(filename);
  const migrated = statusCommand(filename, dir);
  assert.equal(migrated.status, 0, migrated.stderr);
  assert.deepEqual(JSON.parse(migrated.stdout).pending, []);
  assert.deepEqual(fs.readFileSync(filename), bytes);
  db.exec("INSERT INTO schema_migrations VALUES ('9999_future', '2026-11-14T00:00:00.000Z')");
  bytes = fs.readFileSync(filename);
  const future = statusCommand(filename, dir);
  assert.equal(future.status, 1);
  assert.match(future.stderr, /Unsupported database schema version/);
  assert.deepEqual(fs.readFileSync(filename), bytes);
});

test("application startup migrates once and never caches a failed database connection", (t) => {
  const { db, filename, dir } = fixture(t);
  const runStartup = (script: string) => spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", script], {
    cwd: process.cwd(), env: { ...process.env, DB_PATH: filename, DATA_DIR: dir }, encoding: "utf8",
  });
  let result = runStartup(`
    import assert from 'node:assert/strict';
    import { getDb } from './src/lib/db.ts';
    import { MIGRATIONS } from './src/lib/migrations.ts';
    const first = getDb();
    assert.equal(getDb(), first);
    assert.equal(first.prepare('SELECT count(*) AS count FROM schema_migrations').get().count, MIGRATIONS.length);
  `);
  assert.equal(result.status, 0, result.stderr);
  db.exec("INSERT INTO schema_migrations VALUES ('9999_future', '2026-11-14T00:00:00.000Z')");
  result = runStartup(`
    import assert from 'node:assert/strict';
    import { getDb } from './src/lib/db.ts';
    for (let i = 0; i < 2; i++) assert.throws(() => getDb(), /Unsupported database schema version/);
  `);
  assert.equal(result.status, 0, result.stderr);
});

test("malformed ledger schemas and entries are classified and rejected before writes", (t) => {
  const { db } = fixture(t);
  for (const definition of [
    "CREATE TABLE schema_migrations (version TEXT PRIMARY KEY)",
    "CREATE TABLE schema_migrations (version TEXT, applied_at TEXT NOT NULL)",
    "CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  ]) {
    db.exec("DROP TABLE IF EXISTS schema_migrations");
    db.exec(definition);
    if (definition.includes("version TEXT PRIMARY KEY, applied_at")) {
      db.prepare("INSERT INTO schema_migrations VALUES (?, ?)").run("secret@private.invalid", "bad-date");
    }
    const before = snapshot(db);
    assert.throws(() => runMigrations(db), (error: unknown) => {
      assert.equal((error as { reasonCode: string }).reasonCode, "invalid_ledger");
      assert.doesNotMatch((error as Error).message, /secret@/);
      return true;
    });
    assert.deepEqual(snapshot(db), before);
  }
});

test("a locked database produces a classified failure without rolling back another connection", (t) => {
  const { db, filename } = fixture(t);
  runMigrations(db);
  const contender = new DatabaseSync(filename);
  try {
    db.exec("BEGIN IMMEDIATE");
    assert.throws(() => runMigrations(contender), (error: unknown) => {
      assert.equal((error as { reasonCode: string }).reasonCode, "migration_failed");
      assert.match((error as Error).message, /no migration changes were applied/);
      return true;
    });
    assert.equal(db.isTransaction, true);
    assert.equal(contender.isTransaction, false);
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
    contender.close();
  }
});

test("migration runner preserves a caller-owned transaction", (t) => {
  const { db } = fixture(t);
  db.exec("CREATE TABLE caller_work (value TEXT); BEGIN; INSERT INTO caller_work VALUES ('keep')");
  assert.throws(() => runMigrations(db), /without an active transaction/);
  assert.equal(db.isTransaction, true);
  db.exec("COMMIT");
  assert.equal(db.prepare("SELECT value FROM caller_work").get()?.value, "keep");
  assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name = 'schema_migrations'").get(), undefined);
});
