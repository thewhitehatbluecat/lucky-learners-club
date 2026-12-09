import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildGeminiTtsInteractionBody,
  convertPcmToWav,
  DEFAULT_GEMINI_TTS_MODEL,
  DEFAULT_GEMINI_TTS_VOICE,
  extractPcmFromWav,
  GEMINI_TTS_MODELS,
  GEMINI_TTS_VOICES,
  maskApiKey,
  parseAudioMimeType,
  prepareTextForGeminiTts,
  streamSynthesizeWithGeminiTts,
  synthesizeWithGeminiTts,
} from "../src/lib/gemini-tts.ts";
import {
  alignSpanStepsToWavPauses,
  buildNeuralUtteranceSpan,
  buildTextPageSpeechMap,
  detectPcmSpeechBounds,
  detectWavSpeechBounds,
  encodePcm16ChunksToWavBuffer,
  findStepSeekFraction,
  flattenPageSentencesWindow,
  GEMINI_READER_BATCH_CHARS,
  GEMINI_READER_SOFT_MIN_CHARS,
} from "../src/lib/pdf-speechify.ts";

test("parseAudioMimeType extracts bits per sample and sample rate from Gemini audio MIME types", () => {
  assert.deepEqual(parseAudioMimeType("audio/L16;rate=24000"), {
    bitsPerSample: 16,
    rate: 24000,
  });
  assert.deepEqual(parseAudioMimeType("audio/L24; codec=pcm; rate=48000"), {
    bitsPerSample: 24,
    rate: 48000,
  });
  assert.deepEqual(parseAudioMimeType("audio/pcm"), {
    bitsPerSample: 16,
    rate: 24000,
  });
});

test("convertPcmToWav and extractPcmFromWav round-trip cleanly and preserve existing WAV", () => {
  const pcm = Buffer.alloc(4800, 0x12);
  const wav = convertPcmToWav(pcm, "audio/L16;rate=24000");
  assert.equal(wav.length, 44 + 4800);
  assert.equal(wav.subarray(0, 4).toString("ascii"), "RIFF");
  assert.equal(wav.subarray(8, 12).toString("ascii"), "WAVE");
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt16LE(34), 16);

  // Already-encoded WAV passes through untouched
  const again = convertPcmToWav(wav, "audio/wav");
  assert.strictEqual(again, wav);

  const extracted = extractPcmFromWav(wav);
  assert.equal(extracted.sampleRate, 24000);
  assert.equal(extracted.pcm.length, 4800);
  assert.deepEqual(extracted.pcm, pcm);
});

test("Gemini TTS defaults use cost-efficient gemini-3.8-flash-lite-tts + Fola and clean verbatim Interactions payload", () => {
  assert.equal(DEFAULT_GEMINI_TTS_MODEL, "gemini-3.8-flash-lite-tts");
  assert.equal(DEFAULT_GEMINI_TTS_VOICE, "Fola");
  assert.ok(GEMINI_TTS_MODELS.some((m) => m.id === "gemini-3.8-flash-lite-tts"));
  assert.ok(GEMINI_TTS_MODELS.some((m) => m.id === "gemini-3.8-flash-tts"));
  assert.ok(GEMINI_TTS_VOICES.some((v) => v.id === "Fola"));
  assert.equal(maskApiKey("AIzaSy1234567890abcd"), "AIza••••abcd");

  const prepared = prepareTextForGeminiTts(
    "## Chapter 1\nInspect `<script>` | netstat alerts on ques- tions [EV-123]"
  );
  assert.ok(!prepared.includes("Transcript:"));
  assert.ok(!prepared.includes("<"));
  assert.ok(!prepared.includes("|"));
  assert.ok(prepared.includes("questions"));

  const body = buildGeminiTtsInteractionBody({
    model: DEFAULT_GEMINI_TTS_MODEL,
    voiceName: "Fola",
    preparedText: prepared,
    stream: true,
  });
  assert.equal(body.model, "gemini-3.8-flash-lite-tts");
  assert.equal(body.store, false);
  assert.equal(body.stream, true);
  assert.deepEqual(body.response_format, { type: "audio" });
});

test("synthesizeWithGeminiTts deduplicates concurrent requests and caches WAV to disk/memory", async () => {
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "llc-gemini-cache-test-"));
  const prevDir = process.env.GEMINI_TTS_CACHE_DIR;
  process.env.GEMINI_TTS_CACHE_DIR = tmpCache;

  try {
    let networkCalls = 0;
    const sampleWav = convertPcmToWav(Buffer.alloc(2400, 7), "audio/L16;rate=24000");

    const mockFetch: typeof fetch = async (input, init) => {
      networkCalls += 1;
      assert.ok(String(input).endsWith("/v1beta/interactions"));
      const reqHeaders = init?.headers as Record<string, string>;
      assert.equal(reqHeaders["Api-Revision"], "2026-05-20");
      await new Promise((r) => setTimeout(r, 35));
      return new Response(
        JSON.stringify({
          status: "completed",
          steps: [
            {
              type: "model_output",
              content: [
                {
                  type: "audio",
                  mime_type: "audio/wav",
                  data: sampleWav.toString("base64"),
                },
              ],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const prefetchAbort = new AbortController();
    const p1 = synthesizeWithGeminiTts({
      text: "Shared chapter section for deduplication and disk caching.",
      voice: "Fola",
      apiKey: "test-key",
      signal: prefetchAbort.signal,
      fetchImpl: mockFetch,
    });
    const p2 = synthesizeWithGeminiTts({
      text: "Shared chapter section for deduplication and disk caching.",
      voice: "Fola",
      apiKey: "test-key",
      fetchImpl: mockFetch,
    });

    // Aborting the prefetch waiter while active playback waiter p2 is still waiting must NOT abort upstream!
    prefetchAbort.abort();
    await assert.rejects(p1, { name: "AbortError" });

    const res2 = await p2;
    assert.equal(networkCalls, 1, "Concurrent identical requests must coalesce into 1 API call");
    assert.equal(res2.backend, "gemini:gemini-3.8-flash-lite-tts");
    assert.equal(res2.audio.length, sampleWav.length);

    // Subsequent call hits persistent cache with 0 network requests
    const res3 = await synthesizeWithGeminiTts({
      text: "Shared chapter section for deduplication and disk caching.",
      voice: "Fola",
      apiKey: "test-key",
      fetchImpl: mockFetch,
    });
    assert.equal(networkCalls, 1, "Cached synthesis must make 0 additional API calls");
    assert.equal(res3.backend, "gemini-cache:gemini-3.8-flash-lite-tts");
    assert.ok(fs.readdirSync(tmpCache).some((f) => f.endsWith(".wav")));
  } finally {
    if (prevDir === undefined) delete process.env.GEMINI_TTS_CACHE_DIR;
    else process.env.GEMINI_TTS_CACHE_DIR = prevDir;
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }
});

test("streamSynthesizeWithGeminiTts streams live PCM from SSE deltas and caches WAV on completion", async () => {
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "llc-gemini-stream-test-"));
  const prevDir = process.env.GEMINI_TTS_CACHE_DIR;
  process.env.GEMINI_TTS_CACHE_DIR = tmpCache;

  try {
    let networkCalls = 0;
    const pcm1 = Buffer.alloc(1200, 3);
    const pcm2 = Buffer.alloc(1600, 5);
    const ssePayload = [
      `event: interaction.created\ndata: {"event_type":"interaction.created"}\n\n`,
      `event: step.delta\ndata: ${JSON.stringify({
        event_type: "step.delta",
        delta: { type: "audio", mime_type: "audio/l16;rate=24000", data: pcm1.toString("base64") },
      })}\n\n`,
      `event: step.delta\ndata: ${JSON.stringify({
        event_type: "step.delta",
        delta: { type: "audio", mime_type: "audio/l16;rate=24000", data: pcm2.toString("base64") },
      })}\n\n`,
      `event: interaction.completed\ndata: {"event_type":"interaction.completed"}\n\n`,
      `event: done\ndata: [DONE]\n\n`,
    ];

    const mockFetch: typeof fetch = async () => {
      networkCalls += 1;
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const frame of ssePayload) {
            controller.enqueue(encoder.encode(frame));
          }
          controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      });
    };

    const streamed = await streamSynthesizeWithGeminiTts({
      text: "Streaming multi-page book passage for instant start.",
      voice: "Fola",
      apiKey: "test-key",
      fetchImpl: mockFetch,
    });
    assert.equal(streamed.backend, "gemini-stream:gemini-3.8-flash-lite-tts");

    const received: Uint8Array[] = [];
    const reader = streamed.stream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) received.push(value);
    }
    const totalBytes = received.reduce((sum, b) => sum + b.byteLength, 0);
    assert.equal(totalBytes, pcm1.length + pcm2.length);
    assert.equal(networkCalls, 1);

    // Next unary or stream call for the same passage is served straight from the saved WAV cache!
    const unaryAfterStream = await synthesizeWithGeminiTts({
      text: "Streaming multi-page book passage for instant start.",
      voice: "Fola",
      apiKey: "test-key",
      fetchImpl: mockFetch,
    });
    assert.equal(networkCalls, 1);
    assert.equal(unaryAfterStream.backend, "gemini-cache:gemini-3.8-flash-lite-tts");
    assert.equal(unaryAfterStream.audio.length, 44 + pcm1.length + pcm2.length);
  } finally {
    if (prevDir === undefined) delete process.env.GEMINI_TTS_CACHE_DIR;
    else process.env.GEMINI_TTS_CACHE_DIR = prevDir;
    fs.rmSync(tmpCache, { recursive: true, force: true });
  }
});

test("flattenPageSentencesWindow + buildNeuralUtteranceSpan batches ~4,600 chars across multiple scrollable PDF pages and supports 0ms seeking", () => {
  const makePageText = (p: number) =>
    [
      `Page ${p} introduces distributed systems architecture, replication logs, consensus invariants, and leader election protocols across fault-tolerant storage clusters. Engineers verify quorum reads, write-ahead journals, and deterministic state machines carefully under network partitions.`,
      `On page ${p}, second paragraph covers transport encryption, mutual TLS certificate rotation, hardware security modules, and zero-trust service authentication in production cloud networks. Telemetry pipelines monitor tail latency percentiles and error budgets continuously.`,
      `Finally on page ${p}, third paragraph summarizes operational runbooks, automated failovers, capacity planning models, and chaos testing drills for reliable global deployments.`,
    ].join("\n\n");

  const pages = [1, 2, 3, 4, 5, 6, 7, 8].map((p) => {
    const mapped = buildTextPageSpeechMap(makePageText(p), p);
    return { pageNumber: p, sentences: mapped.sentences };
  });

  const windowSentences = flattenPageSentencesWindow(pages);
  const span = buildNeuralUtteranceSpan(
    windowSentences,
    0,
    0,
    GEMINI_READER_BATCH_CHARS,
    "paragraph_page",
    GEMINI_READER_SOFT_MIN_CHARS
  );

  assert.ok(span);
  // Must grab multiple pages (>= 3,400 chars, <= 4,600 chars) in a SINGLE Gemini API call instead of 1 paragraph!
  assert.ok(
    span.text.length >= GEMINI_READER_SOFT_MIN_CHARS && span.text.length <= GEMINI_READER_BATCH_CHARS,
    `Expected multi-page batch between ${GEMINI_READER_SOFT_MIN_CHARS}..${GEMINI_READER_BATCH_CHARS} chars, got ${span.text.length}`
  );
  assert.ok(span.endPageNumber >= 4, `Expected span to cross at least 4 pages, ended on page ${span.endPageNumber}`);
  assert.equal(windowSentences[span.endSentenceIdx + 1].blockBreakBefore, true);

  // Seeking to Page 3, Sentence 1, Word 2 resolves immediately inside the same span with 0 API calls
  const seekHit = findStepSeekFraction(span.steps, 3, 1, 2);
  assert.ok(seekHit, "Expected intra-span seek hit on Page 3");
  assert.ok(seekHit.startFrac > 0.2 && seekHit.startFrac < 0.9);
});

test("detectWavSpeechBounds, encodePcm16ChunksToWavBuffer, and alignSpanStepsToWavPauses lock highlights onto real pauses", () => {
  const sampleRate = 24000;
  const totalSec = 6.0;
  const numSamples = Math.floor(sampleRate * totalSec);
  const pcm = Buffer.alloc(numSamples * 2);

  // Fill voiced segments [0.2s..2.0s] and [2.6s..5.8s] with a 440Hz tone; leave [2.0s..2.6s] silent (600ms pause)
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const voiced = (t >= 0.2 && t <= 2.0) || (t >= 2.6 && t <= 5.8);
    const val = voiced ? Math.round(Math.sin(2 * Math.PI * 440 * t) * 12000) : 0;
    pcm.writeInt16LE(val, i * 2);
  }

  const pcmBounds = detectPcmSpeechBounds(new Uint8Array(pcm), sampleRate);
  assert.ok(pcmBounds);
  assert.equal(pcmBounds.pauses.length, 1);

  const encodedFromStream = encodePcm16ChunksToWavBuffer(
    [new Uint8Array(pcm.subarray(0, 9600)), new Uint8Array(pcm.subarray(9600))],
    sampleRate
  );
  const bounds = detectWavSpeechBounds(encodedFromStream.wavBuffer);
  assert.ok(bounds);
  assert.ok(bounds.startSec >= 0.15 && bounds.startSec <= 0.25);
  assert.ok(bounds.endSec >= 5.75 && bounds.endSec <= 5.85);
  assert.equal(bounds.pauses.length, 1);
  assert.ok(bounds.pauses[0].durationSec >= 0.52);

  const text = [
    "Paragraph one is spoken slightly faster here.",
    "Paragraph two is spoken more slowly here.",
  ].join("\n\n");
  const map = buildTextPageSpeechMap(text, 1);
  const span = buildNeuralUtteranceSpan(map.sentences, 0, 0, 850, "paragraph_page", 420);
  assert.ok(span);
  assert.ok(span.sentenceBreaks && span.sentenceBreaks.length === 1);

  const aligned = alignSpanStepsToWavPauses(span, bounds);
  const para2StepIdx = span.sentenceBreaks[0].stepIndex;
  const speechSpan = bounds.endSec - bounds.startSec;
  const expectedPara2StartSec = bounds.startSec + aligned[para2StepIdx].startFrac * speechSpan;

  assert.ok(
    Math.abs(expectedPara2StartSec - 2.6) < 0.08,
    `Expected para 2 to start near 2.6s, got ${expectedPara2StartSec.toFixed(3)}s`
  );
});
