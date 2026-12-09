import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGeminiImageInteractionBody,
  buildNoteVisualPrompt,
  DEFAULT_GEMINI_IMAGE_MODEL,
  extractImageFromInteractionResponse,
  isValidStudioImageId,
} from "../src/lib/gemini-image.ts";

test("isValidStudioImageId allows safe studio IDs and rejects traversal", () => {
  assert.equal(isValidStudioImageId("img_a1b2c3d4"), true);
  assert.equal(isValidStudioImageId("img_9f8e7d6c5b4a"), true);
  assert.equal(isValidStudioImageId("../etc/passwd"), false);
  assert.equal(isValidStudioImageId("img_bad/path"), false);
  assert.equal(isValidStudioImageId("short"), false);
});

test("buildNoteVisualPrompt combines style preset, user prompt, and grounded note excerpt", () => {
  const prompt = buildNoteVisualPrompt({
    prompt: "Diagram an AC step-down transformer with primary and secondary windings",
    noteTitle: "AC Circuit Fundamentals",
    noteExcerpt: "Primary coil N_p converts 120V AC to 12V AC on secondary coil N_s. ![old](/api/images/file?id=img_old12345)",
    style: "study_diagram",
  });
  assert.match(prompt, /technical diagram/i);
  assert.match(prompt, /step-down transformer/);
  assert.match(prompt, /Primary coil N_p/);
  assert.doesNotMatch(prompt, /\/api\/images\/file/);
});

test("buildGeminiImageInteractionBody builds Interactions API payload for Nano Banana 2.1", () => {
  const body = buildGeminiImageInteractionBody({
    prompt: "Clean OSI 7-layer diagram",
    aspectRatio: "4:3",
  }) as {
    model: string;
    input: Array<{ type: string; content: Array<{ type: string; text: string }> }>;
    response_format: { type: string; mime_type: string; aspect_ratio: string; image_size: string };
    store: boolean;
  };
  assert.equal(body.model, DEFAULT_GEMINI_IMAGE_MODEL);
  assert.equal(body.input[0].type, "user_input");
  assert.equal(body.input[0].content[0].text, "Clean OSI 7-layer diagram");
  assert.equal(body.response_format.type, "image");
  assert.equal(body.response_format.aspect_ratio, "4:3");
  assert.equal(body.store, false);
});

test("extractImageFromInteractionResponse extracts base64 PNG bytes from steps or outputs", () => {
  const sampleBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const b64 = sampleBytes.toString("base64");

  const fromSteps = extractImageFromInteractionResponse({
    status: "completed",
    steps: [
      {
        type: "model_output",
        content: [
          { type: "text", text: "Transformer schematic" },
          { type: "image", data: b64, mime_type: "image/png" },
        ],
      },
    ],
  });
  assert.equal(Buffer.compare(fromSteps.bytes, sampleBytes), 0);
  assert.equal(fromSteps.mimeType, "image/png");
  assert.equal(fromSteps.caption, "Transformer schematic");

  assert.throws(
    () => extractImageFromInteractionResponse({ error: { message: "Safety blocked" } }),
    /Safety blocked/
  );
});
