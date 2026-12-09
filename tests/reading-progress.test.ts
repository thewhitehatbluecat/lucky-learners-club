import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runMigrations } from "../src/lib/migrations.ts";
import {
  getBookProgressKey,
  normalizeBookPage,
  readSavedBookPageLocal,
  resolveInitialBookPage,
  writeSavedBookPageLocal,
} from "../src/lib/reading-progress.ts";

function installMockWindow(t: TestContext) {
  const store = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
  };
  t.after(() => {
    if (prevWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = prevWindow;
    }
  });
}

test("normalizeBookPage and getBookProgressKey handle valid and invalid inputs", () => {
  assert.equal(normalizeBookPage(1), 1);
  assert.equal(normalizeBookPage(14.9), 14);
  assert.equal(normalizeBookPage(0), 1);
  assert.equal(normalizeBookPage(-5), 1);
  assert.equal(normalizeBookPage("not-a-number"), 1);

  assert.equal(getBookProgressKey("src_123", "Book Title"), "src:src_123");
  assert.equal(getBookProgressKey(null, "  Security+ Guide  "), "title:security+ guide");
  assert.equal(getBookProgressKey(null, "   "), null);
});

test("resolveInitialBookPage remembers pages independently per book and honors explicit citations", (t) => {
  installMockWindow(t);

  // Save different pages for two distinct books
  writeSavedBookPageLocal("src_book_a", "Book A", 42);
  writeSavedBookPageLocal("src_book_b", "Book B", 17);
  writeSavedBookPageLocal(null, "Unsaved Desktop Book", 9);

  assert.equal(readSavedBookPageLocal("src_book_a", "Book A"), 42);
  assert.equal(readSavedBookPageLocal("src_book_b", "Book B"), 17);
  assert.equal(readSavedBookPageLocal(null, "Unsaved Desktop Book"), 9);

  // Restores saved local page per book
  assert.equal(
    resolveInitialBookPage({
      sourceId: "src_book_a",
      title: "Book A",
      dbLastReadPage: 10,
    }),
    42
  );
  assert.equal(
    resolveInitialBookPage({
      sourceId: "src_book_b",
      title: "Book B",
      dbLastReadPage: 1,
    }),
    17
  );

  // Falls back to DB last_read_page when localStorage has no entry for this book
  assert.equal(
    resolveInitialBookPage({
      sourceId: "src_book_c",
      title: "Book C",
      dbLastReadPage: 88,
    }),
    88
  );

  // Explicit citation jump always wins over saved progress
  assert.equal(
    resolveInitialBookPage({
      explicitPage: 5,
      sourceId: "src_book_a",
      title: "Book A",
      dbLastReadPage: 88,
    }),
    5
  );

  // Defaults to page 1 when nothing is saved
  assert.equal(
    resolveInitialBookPage({
      sourceId: "src_unknown",
      title: "Unknown",
      dbLastReadPage: null,
    }),
    1
  );
});

test("migration 0006_source_reading_progress stores last_read_page per source with >= 1 check", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lll-progress-"));
  const filename = path.join(dir, "test.sqlite");
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA foreign_keys = ON");
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  runMigrations(db);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, email, name, password_hash, created_at, updated_at)
     VALUES ('u1', 'u1@example.com', 'User 1', 'hash', ?, ?)`
  ).run(now, now);
  db.prepare(
    `INSERT INTO workspaces (id, user_id, name, created_at, updated_at)
     VALUES ('w1', 'u1', 'Workspace', ?, ?)`
  ).run(now, now);
  db.prepare(
    `INSERT INTO sources (id, workspace_id, user_id, title, source_type, created_at, updated_at)
     VALUES ('s1', 'w1', 'u1', 'Book One', 'pdf', ?, ?),
            ('s2', 'w1', 'u1', 'Book Two', 'pdf', ?, ?)`
  ).run(now, now, now, now);

  assert.equal(db.prepare("SELECT last_read_page FROM sources WHERE id = 's1'").get()?.last_read_page, 1);

  db.prepare("UPDATE sources SET last_read_page = 64 WHERE id = 's1'").run();
  db.prepare("UPDATE sources SET last_read_page = 12 WHERE id = 's2'").run();

  assert.equal(db.prepare("SELECT last_read_page FROM sources WHERE id = 's1'").get()?.last_read_page, 64);
  assert.equal(db.prepare("SELECT last_read_page FROM sources WHERE id = 's2'").get()?.last_read_page, 12);

  assert.throws(
    () => db.prepare("UPDATE sources SET last_read_page = 0 WHERE id = 's1'").run(),
    /CHECK constraint failed/
  );
});
