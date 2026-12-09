import test from "node:test";
import assert from "node:assert/strict";
import { formatHalfCitation, formatSmartCitationLabel } from "../src/lib/citation-format.ts";

test("formatHalfCitation shortens citation labels to roughly half their character length", () => {
  const full = "[EV-123456-V1-1] Kubernetes Network Policy Spec v1.30 (v1, p.3)";
  const result = formatHalfCitation(full);
  assert.equal(result.truncated, true);
  assert.ok(result.text.endsWith("…"));
  assert.ok(result.text.length - 1 <= Math.floor(full.length / 2));

  const short = "[EV-1] Doc";
  const untouched = formatHalfCitation(short);
  assert.equal(untouched.truncated, false);
  assert.equal(untouched.text, short);
});

test("formatSmartCitationLabel preserves citation index and page locator while shortening long book titles", () => {
  const full = "[1] CompTIA CySA+ Study Guide Exam CS0-003, 3rd Edition · p.28";
  const smart = formatSmartCitationLabel(full, 26);
  assert.equal(smart.truncated, true);
  assert.ok(smart.text.startsWith("[1] CompTIA CySA+ Study Guide"));
  assert.ok(smart.text.endsWith("· p.28"));

  const concise = "[2] Linux Notes · p.4";
  const unchanged = formatSmartCitationLabel(concise, 26);
  assert.equal(unchanged.truncated, false);
  assert.equal(unchanged.text, concise);
});
