import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDb, nowIso, resetDbForTesting, uid } from "../src/lib/db.ts";
import { ensureDemoUserAndSeed } from "../src/lib/seed-data.ts";
import { ingestSource } from "../src/lib/ingestion.ts";
import {
  buildContextInventory,
  retrieveAuthorizedEvidence,
} from "../src/lib/retrieval.ts";
import {
  buildTopicLensInstruction,
  resolveEffectiveTopicLens,
} from "../src/lib/topic-profiles.ts";
import {
  isMathHeavyContext,
  normalizeMathMarkdown,
} from "../src/lib/math-format.ts";

test("unified retrieval searches live Notes alongside Books, supports All Books & Notes across notebooks, and builds Context Inventory", async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lll-ctx-"));
  const dataDir = path.join(tempRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });

  const prevDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = dataDir;

  t.after(() => {
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  resetDbForTesting(path.join(dataDir, "ctx.sqlite"));
  const { user } = await ensureDemoUserAndSeed();
  const db = getDb();

  const notebooks = db
    .prepare(`SELECT id, name FROM spaces WHERE workspace_id = ? AND trashed_at IS NULL`)
    .all(user.workspaceId) as Array<{ id: string; name: string }>;
  const nb1 = notebooks[0];

  // Create a second notebook for Physics
  const nb2Id = uid("spc");
  const ts = nowIso();
  db.prepare(
    `INSERT INTO spaces (id, workspace_id, user_id, name, description, icon, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(nb2Id, user.workspaceId, user.id, "Physics & Circuits", "AC circuit formulas and kinematics", "⚡", ts, ts);

  // Ingest a book into Notebook 1
  const book1 = await ingestSource({
    workspaceId: user.workspaceId,
    userId: user.id,
    spaceIds: [nb1.id],
    title: "Linux Network Security Guide",
    sourceType: "markdown",
    rawText:
      "# Firewall Hardening\nConfigure nftables and sshd_config to require Ed25519 keys and disable password login on bastion hosts.",
  });
  assert.equal(book1.status, "ready");

  // Ingest a book into Notebook 2
  const book2 = await ingestSource({
    workspaceId: user.workspaceId,
    userId: user.id,
    spaceIds: [nb2Id],
    title: "AC Circuit Physics Handbook",
    sourceType: "markdown",
    rawText:
      "# Inductive Reactance\nInductive reactance is defined as X_L = 2 * pi * f * L in Ohms, increasing linearly with frequency f.",
  });
  assert.equal(book2.status, "ready");

  // Add a live personal Note in Notebook 1
  const note1Id = uid("pag");
  const note1Text =
    "Personal field checklist: Always back up /etc/ssh/sshd_config before restarting sshd and test the secondary port 2222 session first.";
  db.prepare(
    `INSERT INTO pages (id, workspace_id, user_id, space_id, title, blocks_json, plain_text, category, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    note1Id,
    user.workspaceId,
    user.id,
    nb1.id,
    "SSH Bastion Field Notes",
    JSON.stringify([{ id: "b1", type: "paragraph", text: note1Text }]),
    note1Text,
    "Study",
    "in_progress",
    ts,
    ts
  );

  // Add a live personal Note in Notebook 2
  const note2Id = uid("pag");
  const note2Text =
    "My AC transformer lab tip: Check step-down turns ratio N_p / N_s = V_p / V_s before measuring secondary reactance.";
  db.prepare(
    `INSERT INTO pages (id, workspace_id, user_id, space_id, title, blocks_json, plain_text, category, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    note2Id,
    user.workspaceId,
    user.id,
    nb2Id,
    "AC Transformer Lab Notes",
    JSON.stringify([{ id: "b2", type: "paragraph", text: note2Text }]),
    note2Text,
    "Study",
    "in_progress",
    ts,
    ts
  );

  // 1. Active notebook retrieval with includeNotes: true returns BOTH Book 1 and Note 1
  const nb1Res = retrieveAuthorizedEvidence("How should I harden sshd and back up sshd_config?", {
    userId: user.id,
    workspaceId: user.workspaceId,
    spaceId: nb1.id,
    selectedSourceIds: [book1.sourceId],
    includeNotes: true,
    fallbackToSelectedChunks: true,
    limit: 8,
  });
  assert.ok(
    nb1Res.passages.some((p) => p.sourceId === book1.sourceId),
    "Expected book passage from Notebook 1"
  );
  assert.ok(
    nb1Res.passages.some((p) => p.sourceId === `note:${note1Id}` && p.sourceType === "note"),
    "Expected live personal note passage from Notebook 1"
  );

  // 2. All Books & Notes retrieval searches across BOTH notebooks
  const allRes = retrieveAuthorizedEvidence(
    "Compare inductive reactance and my transformer lab turns ratio tip",
    {
      userId: user.id,
      workspaceId: user.workspaceId,
      spaceId: nb1.id,
      allNotebooks: true,
      includeNotes: true,
      limit: 8,
    }
  );
  assert.ok(
    allRes.passages.some((p) => p.sourceId === book2.sourceId),
    "Expected cross-notebook book passage from Notebook 2"
  );
  assert.ok(
    allRes.passages.some((p) => p.sourceId === `note:${note2Id}`),
    "Expected cross-notebook live note passage from Notebook 2"
  );

  // 3. Context inventory accurately lists books & notes and builds manifest
  const invAll = buildContextInventory({
    userId: user.id,
    workspaceId: user.workspaceId,
    spaceId: nb1.id,
    allNotebooks: true,
    includeNotes: true,
  });
  assert.equal(invAll.totalWorkspaceBooks, 2);
  assert.ok(invAll.totalWorkspaceNotes >= 2);
  assert.equal(invAll.booksInScope.length, 2);
  assert.ok(invAll.notesInScope.some((n) => n.id === note1Id));
  assert.ok(invAll.notesInScope.some((n) => n.id === note2Id));
  assert.match(invAll.manifestText, /Linux Network Security Guide/);
  assert.match(invAll.manifestText, /AC Transformer Lab Notes/);

  // 4. Regression check: inserting into source_space_links uses (id, source_id, space_id, user_id, created_at) — no workspace_id column
  const linkId = uid("ssl");
  db.prepare(
    `INSERT OR IGNORE INTO source_space_links (id, source_id, space_id, user_id, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(linkId, book1.sourceId, nb2Id, user.id, ts);
  const linkRow = db
    .prepare(`SELECT id FROM source_space_links WHERE source_id = ? AND space_id = ?`)
    .get(book1.sourceId, nb2Id) as { id: string } | undefined;
  assert.ok(linkRow?.id);
});

test("topic lens auto-detection and math normalization work cleanly across domains", () => {
  assert.equal(
    resolveEffectiveTopicLens({
      requested: "auto",
      prompt: "Derive capacitive reactance X_C for a 60Hz circuit",
      notebookName: "Butchy's Physics Notebook",
    }),
    "math_physics"
  );

  assert.equal(
    resolveEffectiveTopicLens({
      requested: "auto",
      prompt: "Turn this client meeting into action items, owners, and sprint milestones",
      notebookName: "Work Ops",
    }),
    "project_ops"
  );

  assert.equal(
    resolveEffectiveTopicLens({
      requested: "auto",
      prompt: "Explain VLAN trunking and OSPF areas for CCNA",
      notebookName: "Butchy's Technical Notebook",
    }),
    "tech_cyber"
  );

  assert.equal(
    resolveEffectiveTopicLens({
      requested: "math_physics",
      prompt: "Summarize this chapter",
      notebookName: "General",
    }),
    "math_physics"
  );

  const mathInst = buildTopicLensInstruction("math_physics");
  assert.match(mathInst, /LaTeX/);
  assert.match(mathInst, /\$\$\.\.\.\$\$/);

  const opsInst = buildTopicLensInstruction("project_ops");
  assert.match(opsInst, /Action Items/);

  // Math delimiter normalization & currency protection
  const normalized = normalizeMathMarkdown(
    "Formula \\[E = mc^2\\] and inline \\(f = \\frac{1}{T}\\). Costs $50 or $1,200.50. Code: `\\[raw\\]`."
  );
  assert.match(normalized, /\$\$\nE = mc\^2\n\$\$/);
  assert.match(normalized, /\$f = \\frac\{1\}\{T\}\$/);
  assert.match(normalized, /\\\$50 or \\\$1,200\.50/);
  assert.match(normalized, /`\\\[raw\\\]`/);
  assert.equal(isMathHeavyContext("Calculate impedance and frequency", "ASVAB"), true);
});
