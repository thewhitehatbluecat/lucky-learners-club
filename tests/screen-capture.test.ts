import test from "node:test";
import assert from "node:assert/strict";
import { cleanScreenCaptureText, hashScreenCaptureText } from "../src/lib/screen-capture.ts";

const P1 =
  "The city council met on Tuesday to discuss the new transit plan. Members debated the cost of extending the light rail line to the airport.";
const P2 =
  "Supporters argued that the extension would reduce traffic congestion and cut emissions. Opponents warned that the budget had already doubled since the project was first proposed.";

test("cleanScreenCaptureText keeps every highlighted sentence, in order", () => {
  const highlighted = [P1, "", P2].join("\n");
  assert.equal(cleanScreenCaptureText(highlighted).text, [P1, "", P2].join("\n"));
});

test("cleanScreenCaptureText only strips OCR'd UI chrome, URLs, and emoji inside the selection", () => {
  const raw = ["Skip to content", P1, "https://example.com/article?id=12345", `${P2} 🚆✨`, "Share"].join("\n");
  const cleaned = cleanScreenCaptureText(raw).text;
  assert.ok(cleaned.includes(P1));
  assert.ok(cleaned.includes(P2));
  for (const junk of ["Skip to content", "example.com", "🚆", "✨", "Share"]) {
    assert.ok(!cleaned.includes(junk), `expected "${junk}" to be removed`);
  }
});

test("cleaning has no memory: re-highlighting overlapping text reads all of it again", () => {
  const first = cleanScreenCaptureText([P1, "", P2].join("\n")).text;
  const second = cleanScreenCaptureText(P2).text;
  assert.ok(first.includes(P2));
  assert.equal(second, P2);
});

test("hashScreenCaptureText is stable and distinguishes different selections", () => {
  assert.equal(hashScreenCaptureText(P1), hashScreenCaptureText(P1));
  assert.notEqual(hashScreenCaptureText(P1), hashScreenCaptureText(P2));
});
