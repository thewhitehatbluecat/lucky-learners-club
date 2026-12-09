import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGeminiMultiSpeakerBody,
  chunkDialogueTurns,
  formatPodcastScriptMarkdown,
  isValidAudioOverviewId,
  parsePodcastScriptTurns,
  stitchPodcastWavSegments,
} from "../src/lib/audio-overview.ts";
import { encodeWavBuffer } from "../src/lib/wav-dsp.ts";

test("isValidAudioOverviewId allows safe IDs and blocks path traversal", () => {
  assert.equal(isValidAudioOverviewId("aov_abc12345"), true);
  assert.equal(isValidAudioOverviewId("aov_9f8e7d6c5b"), true);
  assert.equal(isValidAudioOverviewId("../secret"), false);
  assert.equal(isValidAudioOverviewId("aov_bad/path"), false);
});

test("parsePodcastScriptTurns parses JSON arrays, fenced JSON, and Host: fallback lines cleanly", () => {
  const jsonOutput = `\`\`\`json
[
  {"speaker": "Alex", "style": "warm and enthusiastic", "text": "Welcome back! Today we're breaking down $X_L = 2\\pi f L$."},
  {"speaker": "Jordan", "style": "curious", "text": "Wait, why does inductive reactance grow as frequency increases?"}
]
\`\`\``;
  const turns = parsePodcastScriptTurns(jsonOutput, "Alex", "Fola", "Jordan", "Puck");
  assert.equal(turns.length, 2);
  assert.equal(turns[0].speaker, "Alex");
  assert.equal(turns[0].voice, "Fola");
  assert.equal(turns[0].style, "warm and enthusiastic");
  assert.doesNotMatch(turns[0].text, /\\pi|\$/);
  assert.equal(turns[1].speaker, "Jordan");
  assert.equal(turns[1].voice, "Puck");

  const fallbackText =
    "**Alex:** Let's start with SSH hardening on port 22.\n**Jordan (engaged):** Definitely, disabling password auth is step one.";
  const fallbackTurns = parsePodcastScriptTurns(fallbackText, "Alex", "Fola", "Jordan", "Puck");
  assert.equal(fallbackTurns.length, 2);
  assert.equal(fallbackTurns[0].speaker, "Alex");
  assert.equal(fallbackTurns[1].speaker, "Jordan");
  assert.equal(fallbackTurns[1].style, "engaged");
});

test("buildGeminiMultiSpeakerBody matches Gemini 3.8 multi-speaker Interactions API schema", () => {
  const turns = [
    { speaker: "Alex", voice: "Fola", style: "warm", text: "Hello everyone." },
    { speaker: "Jordan", voice: "Puck", style: "curious", text: "Great to be here." },
  ];
  const body = buildGeminiMultiSpeakerBody({
    turns,
    hostAName: "Alex",
    hostAVoice: "Fola",
    hostBName: "Jordan",
    hostBVoice: "Puck",
  }) as {
    model: string;
    input: Array<{ type: string; content: Array<{ type: string; text: string; annotations: Array<{ type: string; speaker: string; style?: string }> }> }>;
    response_format: { type: string };
    generation_config: { speech_config: { speakers: Array<{ speaker: string; voice: string }> } };
  };

  assert.equal(body.model, "gemini-3.8-flash-tts");
  assert.equal(body.input[0].content.length, 2);
  assert.equal(body.input[0].content[0].annotations[0].speaker, "Alex");
  assert.equal(body.input[0].content[1].annotations[0].speaker, "Jordan");
  assert.equal(body.response_format.type, "audio");
  assert.deepEqual(body.generation_config.speech_config.speakers, [
    { speaker: "Alex", voice: "Fola" },
    { speaker: "Jordan", voice: "Puck" },
  ]);
});

test("chunkDialogueTurns and stitchPodcastWavSegments batch turns and produce valid RIFF WAV", () => {
  const turns = Array.from({ length: 15 }, (_, i) => ({
    speaker: i % 2 === 0 ? "Alex" : "Jordan",
    voice: i % 2 === 0 ? "Fola" : "Puck",
    text: `Turn number ${i + 1} with realistic spoken podcast sentence content.`,
  }));
  const batches = chunkDialogueTurns(turns, 10, 3000);
  assert.equal(batches.length, 2);
  assert.equal(batches[0].length, 10);
  assert.equal(batches[1].length, 5);

  // Build two tiny synthetic 0.25s WAV segments and stitch them
  const sr = 24000;
  const makeTone = (freq: number) => {
    const samples = new Float64Array(Math.floor(sr * 0.25));
    for (let i = 0; i < samples.length; i++) {
      samples[i] = 0.25 * Math.sin((2 * Math.PI * freq * i) / sr);
    }
    return encodeWavBuffer(samples, sr);
  };

  const stitched = stitchPodcastWavSegments([makeTone(440), makeTone(660)], 120);
  assert.equal(stitched.wavBuffer.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(stitched.wavBuffer.subarray(8, 12).toString("ascii"), "WAVE");
  assert.ok(stitched.durationSec >= 0.45 && stitched.durationSec <= 0.9);

  const md = formatPodcastScriptMarkdown({
    id: "aov_test1234",
    title: "Physics Overview",
    notebookId: "spc_1",
    notebookName: "Physics",
    scopeLabel: "Physics",
    style: "deep_dive",
    length: "brief",
    hostAName: "Alex",
    hostAVoice: "Fola",
    hostBName: "Jordan",
    hostBVoice: "Puck",
    engine: "gemini_multispeaker",
    model: "gemini-3.8-flash-tts",
    scriptModel: "qwen4:latest",
    durationSec: 92,
    audioUrl: "/api/audio-overview/file?id=aov_test1234",
    sourcesUsed: ["Physics for Dummies"],
    turns: turns.slice(0, 2),
    createdAt: new Date().toISOString(),
  });
  assert.match(md, /^# Physics Overview — Audio Overview Transcript/);
  assert.match(md, /\*\*Alex:\*\*/);
  assert.match(md, /\*\*Jordan:\*\*/);
});
