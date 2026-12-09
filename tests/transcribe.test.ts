import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSummaryPageMarkdown,
  buildSummarySystemPrompt,
  formatTimestampMmSs,
  formatUnalteredTranscript,
  parseGeminiTranscribeResponse,
} from "../src/lib/transcribe.ts";
import {
  downsampleBuffer,
  encodePcm16Wav,
  formatRecordingDuration,
} from "../src/lib/audio-recorder.ts";

test("formatUnalteredTranscript preserves every word verbatim with segment timestamps", () => {
  const formatted = formatUnalteredTranscript("fallback", [
    { start: 0, end: 4.2, text: "Welcome everyone to the architecture sync." },
    { start: 65.8, end: 72.1, text: "Let's finalize the local transcription pipeline today." },
  ]);
  assert.equal(
    formatted,
    "[00:00] Welcome everyone to the architecture sync.\n[01:05] Let's finalize the local transcription pipeline today."
  );
  assert.equal(formatTimestampMmSs(3665), "1:01:05");
  assert.equal(formatUnalteredTranscript("  Raw verbatim text.  ", []), "Raw verbatim text.");
});

test("buildSummaryPageMarkdown links back to unaltered transcript note and handles fallback errors", () => {
  const okMd = buildSummaryPageMarkdown({
    title: "Weekly Sync",
    transcriptTitle: "Weekly Sync — Transcript",
    durationSec: 185,
    segmentCount: 12,
    summaryBody: "# Weekly Sync\n\n## Overview\nDiscussed roadmap.",
  });
  assert.match(okMd, /^# Weekly Sync — AI Summary/);
  assert.match(okMd, /Weekly Sync — Transcript/);
  assert.match(okMd, /under Notes/);
  assert.match(okMd, /03:05/);
  assert.match(okMd, /## Overview\nDiscussed roadmap\./);

  const errMd = buildSummaryPageMarkdown({
    title: "Weekly Sync",
    transcriptTitle: "Weekly Sync — Transcript",
    durationSec: 40,
    segmentCount: 3,
    summaryBody: null,
    summaryError: "Ollama offline",
  });
  assert.match(errMd, /Ollama offline/);
  assert.match(errMd, /full unaltered transcript is safely saved under Notes/);
});

test("audio recorder WAV encoder produces valid RIFF/WAVE PCM16 buffer and downsamples cleanly", () => {
  const input = new Float32Array(4800).fill(0.25);
  const down = downsampleBuffer(input, 48000, 16000);
  assert.equal(down.length, 1600);

  const wav = encodePcm16Wav(down, 16000);
  const view = new DataView(wav);
  assert.equal(wav.byteLength, 44 + 1600 * 2);
  assert.equal(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)), "RIFF");
  assert.equal(String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11)), "WAVE");
  assert.equal(view.getUint16(22, true), 1); // mono
  assert.equal(view.getUint32(24, true), 16000); // 16kHz
  assert.equal(formatRecordingDuration(125), "02:05");
});

test("parseGeminiTranscribeResponse groups diarized speakers with timestamps and formats verbatim", () => {
  const parsed = parseGeminiTranscribeResponse({
    status: "completed",
    steps: [
      {
        type: "model_output",
        content: [
          {
            type: "text",
            text: "Let's finalize the budget today. Agreed, I will send the spreadsheet by Friday.",
            annotations: [
              { type: "word_info", text: "Let's", speaker: "spk_1", start_offset: "0.0s", end_offset: "0.4s" },
              { type: "word_info", text: "finalize", speaker: "spk_1", start_offset: "0.5s", end_offset: "1.1s" },
              { type: "word_info", text: "the", speaker: "spk_1", start_offset: "1.1s", end_offset: "1.2s" },
              { type: "word_info", text: "budget", speaker: "spk_1", start_offset: "1.2s", end_offset: "1.8s" },
              { type: "word_info", text: "today.", speaker: "spk_1", start_offset: "1.8s", end_offset: "2.3s" },
              { type: "word_info", text: "Agreed,", speaker: "spk_2", start_offset: "2.6s", end_offset: "3.1s" },
              { type: "word_info", text: "I", speaker: "spk_2", start_offset: "3.2s", end_offset: "3.3s" },
              { type: "word_info", text: "will", speaker: "spk_2", start_offset: "3.3s", end_offset: "3.5s" },
              { type: "word_info", text: "send", speaker: "spk_2", start_offset: "3.6s", end_offset: "3.9s" },
              { type: "word_info", text: "it", speaker: "spk_2", start_offset: "3.9s", end_offset: "4.1s" },
              { type: "word_info", text: "Friday.", speaker: "spk_2", start_offset: "4.1s", end_offset: "4.8s" },
            ],
          },
        ],
      },
    ],
  });

  assert.equal(parsed.speakerCount, 2);
  assert.equal(parsed.segments.length, 2);
  assert.equal(parsed.segments[0].speaker, "Speaker 1");
  assert.equal(parsed.segments[1].speaker, "Speaker 2");
  assert.equal(parsed.durationSec, 4.8);

  const formatted = formatUnalteredTranscript(parsed.rawText, parsed.segments);
  assert.match(formatted, /\[00:00\] \*\*Speaker 1:\*\* Let's finalize the budget today\./);
  assert.match(formatted, /\[00:02\] \*\*Speaker 2:\*\* Agreed, I will send it Friday\./);
});

test("actionable_project summary template formats non-academic project notes cleanly", () => {
  const prompt = buildSummarySystemPrompt("actionable_project");
  assert.match(prompt, /## Action Items & Owners/);
  assert.match(prompt, /## Open Questions, Risks & Blockers/);
  assert.match(prompt, /- \[ \]/);

  const md = buildSummaryPageMarkdown({
    title: "Q3 Launch Sync",
    transcriptTitle: "Q3 Launch Sync — Transcript",
    durationSec: 615,
    segmentCount: 28,
    speakerCount: 3,
    noteTemplate: "actionable_project",
    engineLabel: "Cloud Audio (Gemini 3.5 Transcribe)",
    summaryBody: "## Executive Summary\nAligned on launch dates.",
  });
  assert.match(md, /^# Q3 Launch Sync — Actionable Project Notes/);
  assert.match(md, /3 speakers identified/);
  assert.match(md, /Cloud Audio \(Gemini 3\.5 Transcribe\)/);
});
