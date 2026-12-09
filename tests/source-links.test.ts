import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetDbForTesting, nowIso } from "../src/lib/db.ts";
import { getActiveSourceSpaceLinks } from "../src/lib/source-links.ts";

test("source link counts exclude trash and foreign scopes, preserve restore, and do not duplicate links", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lll-source-links-"));
  const db = resetDbForTesting(path.join(temp, "links.sqlite"));
  const now = nowIso();
  try {
    for (const user of ["alice", "bob"]) {
      db.prepare("INSERT INTO users (id,email,name,password_hash,created_at,updated_at) VALUES (?,?,?,?,?,?)").run(user, `${user}@example.test`, user, "unused", now, now);
    }
    for (const [id, user] of [["ws-a", "alice"], ["ws-a2", "alice"], ["ws-b", "bob"]]) {
      db.prepare("INSERT INTO workspaces (id,user_id,name,created_at,updated_at) VALUES (?,?,?,?,?)").run(id, user, id, now, now);
    }
    for (const [id, workspace, user] of [["space-1", "ws-a", "alice"], ["space-2", "ws-a", "alice"], ["space-3", "ws-a2", "alice"], ["space-b", "ws-b", "bob"]]) {
      db.prepare("INSERT INTO spaces (id,workspace_id,user_id,name,created_at,updated_at) VALUES (?,?,?,?,?,?)").run(id, workspace, user, id, now, now);
    }
    db.prepare("INSERT INTO sources (id,workspace_id,user_id,title,source_type,created_at,updated_at) VALUES ('source','ws-a','alice','Document','text',?,?)").run(now, now);
    for (const space of ["space-1", "space-2", "space-3", "space-b"]) {
      db.prepare("INSERT INTO source_space_links (id,source_id,space_id,user_id,created_at) VALUES (?,'source',?,'alice',?)").run(`link-${space}`, space, now);
    }
    assert.equal(getActiveSourceSpaceLinks("ws-a", "alice").length, 2, "Only this user's active spaces in this workspace count.");
    assert.equal(getActiveSourceSpaceLinks("ws-a", "bob").length, 0);
    assert.equal(getActiveSourceSpaceLinks("ws-b", "bob").length, 0);
    db.prepare("UPDATE spaces SET trashed_at = ? WHERE id = 'space-2'").run(now);
    assert.equal(getActiveSourceSpaceLinks("ws-a", "alice").length, 1, "Trashed spaces must not inflate the displayed count.");
    assert.ok(db.prepare("SELECT id FROM source_space_links WHERE space_id = 'space-2'").get(), "Trash preserves the association for restore.");
    db.prepare("UPDATE spaces SET trashed_at = NULL WHERE id = 'space-2'").run();
    assert.equal(getActiveSourceSpaceLinks("ws-a", "alice").length, 2);
    db.prepare("INSERT OR IGNORE INTO source_space_links (id,source_id,space_id,user_id,created_at) VALUES ('repeated','source','space-1','alice',?)").run(now);
    assert.equal(getActiveSourceSpaceLinks("ws-a", "alice").length, 2, "Linking twice counts each space once.");
    db.prepare("UPDATE sources SET trashed_at = ? WHERE id = 'source'").run(now);
    assert.equal(getActiveSourceSpaceLinks("ws-a", "alice").length, 0, "Trashed sources are excluded from active relationships.");
  } finally {
    db.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
