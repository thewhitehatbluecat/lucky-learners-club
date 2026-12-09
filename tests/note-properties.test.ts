import test from "node:test";
import assert from "node:assert/strict";
import {
  extractNoteSummarySnippet,
  formatNoteDateLabel,
  getNoteCategoryTone,
  getNoteStatusMeta,
  normalizeNoteStatus,
} from "../src/lib/note-properties.ts";

test("note status normalization maps valid statuses and falls back to in_progress", () => {
  assert.equal(normalizeNoteStatus("planned"), "planned");
  assert.equal(normalizeNoteStatus("In progress"), "in_progress");
  assert.equal(normalizeNoteStatus("Current"), "current");
  assert.equal(normalizeNoteStatus("COMPLETED"), "completed");
  assert.equal(normalizeNoteStatus("past"), "past");
  assert.equal(normalizeNoteStatus("unknown"), "in_progress");
  assert.equal(getNoteStatusMeta("completed").tone, "purple");
});

test("note category tone, date formatting, and snippet extraction work cleanly", () => {
  assert.equal(getNoteCategoryTone("Certification"), "green");
  assert.equal(getNoteCategoryTone("Meeting"), "blue");
  assert.equal(formatNoteDateLabel("2025-11-01"), "November 1, 2025");
  assert.equal(
    extractNoteSummarySnippet("# Meeting Notes\n\n> Summary\n\nWe agreed on **launch**.", 80),
    "Meeting Notes Summary We agreed on launch."
  );
});
