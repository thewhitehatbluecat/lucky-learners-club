import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  computeNextSm2,
  DEFAULT_CARD_SRS,
  formatIntervalLabel,
  isCardDue,
  mergeQuestionSrsIntoJson,
  parseQuestionSrs,
  summarizeReviewStats,
} from "../src/lib/spaced-repetition.ts";
import { getDb, nowIso, resetDbForTesting, uid } from "../src/lib/db.ts";
import { ensureDemoUserAndSeed } from "../src/lib/seed-data.ts";
import { ingestSource } from "../src/lib/ingestion.ts";
import { suggestProfileFromWorkspace } from "../src/lib/personalization.ts";

test("SM-2 spaced repetition schedules Again/Hard/Good/Easy intervals accurately and persists in JSON", () => {
  const baseDate = new Date("2026-12-06T12:00:00.000Z");

  // Brand new card rated Good -> 1d -> 6d -> ~15d
  const r1 = computeNextSm2(DEFAULT_CARD_SRS, 3, baseDate);
  assert.equal(r1.intervalDays, 1);
  assert.equal(r1.repetitionCount, 1);
  assert.equal(isCardDue(r1, baseDate), false);
  assert.equal(isCardDue(r1, new Date("2026-12-07T12:00:01.000Z")), true);

  const r2 = computeNextSm2(r1, 3, new Date("2026-12-07T12:00:00.000Z"));
  assert.equal(r2.intervalDays, 6);
  assert.equal(r2.repetitionCount, 2);

  const r3 = computeNextSm2(r2, 3, new Date("2026-12-13T12:00:00.000Z"));
  assert.equal(r3.intervalDays, 15);
  assert.equal(r3.repetitionCount, 3);

  // Easy boosts ease factor and accelerates
  const easy = computeNextSm2(DEFAULT_CARD_SRS, 4, baseDate);
  assert.equal(easy.intervalDays, 4);
  assert.ok(easy.easeFactor > 2.5);

  // Again resets repetitions, increments lapses, and lowers ease
  const again = computeNextSm2(r3, 1, new Date("2026-12-28T12:00:00.000Z"));
  assert.equal(again.intervalDays, 0);
  assert.equal(again.repetitionCount, 0);
  assert.equal(again.lapses, 1);
  assert.ok(again.easeFactor < r3.easeFactor);

  // JSON round-trip preserves original explanation text
  const merged = mergeQuestionSrsIntoJson(
    JSON.stringify({ explanation: "Inductive reactance opposes AC current changes." }),
    r3
  );
  const parsedObj = JSON.parse(merged) as { explanation: string };
  assert.equal(parsedObj.explanation, "Inductive reactance opposes AC current changes.");
  const restored = parseQuestionSrs(merged);
  assert.equal(restored.intervalDays, 15);
  assert.equal(restored.repetitionCount, 3);

  // Stats summary
  const stats = summarizeReviewStats(
    [
      { option_explanations_json: merged, in_missed_queue: 0 }, // mastered (15d, 3 reps), not due yet
      { option_explanations_json: "{}", in_missed_queue: 0 }, // new -> due
    ],
    new Date("2026-12-14T12:00:00.000Z")
  );
  assert.equal(stats.total, 2);
  assert.equal(stats.masteredCount, 1);
  assert.equal(stats.newCount, 1);
  assert.equal(stats.dueCount, 1);

  assert.equal(formatIntervalLabel(0), "10m");
  assert.equal(formatIntervalLabel(1), "1d");
  assert.equal(formatIntervalLabel(14), "14d");
  assert.equal(formatIntervalLabel(45), "1.5mo");
});

test("suggestProfileFromWorkspace detects study tracks locally from notebooks, books, and notes", async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lll-prof-"));
  const dataDir = path.join(tempRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const prevDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = dataDir;

  t.after(() => {
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  resetDbForTesting(path.join(dataDir, "prof.sqlite"));
  const { user } = await ensureDemoUserAndSeed();
  const db = getDb();
  const nb = db
    .prepare(`SELECT id FROM spaces WHERE workspace_id = ? LIMIT 1`)
    .get(user.workspaceId) as { id: string };

  await ingestSource({
    workspaceId: user.workspaceId,
    userId: user.id,
    spaceIds: [nb.id],
    title: "CompTIA Security+ SY0-701 and Physics for Dummies",
    sourceType: "markdown",
    rawText: "# Study\nCovers Security+ SY0-701 and AC circuit reactance.",
  });

  const ts = nowIso();
  db.prepare(
    `INSERT INTO pages (id, workspace_id, user_id, space_id, title, blocks_json, plain_text, category, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Project', 'in_progress', ?, ?)`
  ).run(
    uid("pag"),
    user.workspaceId,
    user.id,
    nb.id,
    "ASVAB & Q3 Project Meeting Notes",
    JSON.stringify([{ id: "b1", type: "text", content: "Action items and ASVAB prep" }]),
    "Action items and ASVAB prep",
    ts,
    ts
  );

  const suggestion = suggestProfileFromWorkspace(user.id, user.workspaceId);
  assert.ok(suggestion.detectedTracks.includes("CompTIA Security+"));
  assert.ok(suggestion.detectedTracks.includes("Physics & Electrical Circuits"));
  assert.ok(suggestion.detectedTracks.includes("ASVAB Exam Prep"));
  assert.match(suggestion.preferences, /LaTeX/);
  assert.match(suggestion.certifications, /CompTIA Security\+/);
});
