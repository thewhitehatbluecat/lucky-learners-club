import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanTextForTts,
  ensureTerminalPunctuation,
  findBrowserVoice,
  getBrowserVoiceId,
  listWorkingBrowserVoices,
  mathLatexToSpokenText,
  normalizeReaderText,
  prepareSpokenTextForNeuralTts,
  splitIntoSpeechSentences,
  splitMarkdownForQwenSpeech,
  splitTextForSpeech,
} from "../src/lib/read-aloud.ts";
import { estimateMaxSpeechTokens } from "../src/lib/qwen-tts.ts";
import { buildTextPageSpeechMap } from "../src/lib/pdf-speechify.ts";
import {
  assessSpeechTakeQuality,
  decodeWavBuffer,
  encodeWavBuffer,
  enhanceTtsWav,
  StreamingVocalDsp,
} from "../src/lib/wav-dsp.ts";

test("browser voices use exact URIs, support legacy names, and omit broken or duplicate entries", () => {
  const voices = [
    { name: "Alex", voiceURI: "com.apple.voice.compact.en-US.Alex", lang: "en-US" },
    { name: "Alex", voiceURI: "com.apple.voice.compact.en-GB.Alex", lang: "en-GB" },
    { name: "Alex", voiceURI: "com.apple.voice.super-compact.en-GB.Alex", lang: "en-GB" },
    { name: "Karen", voiceURI: "com.apple.voice.super-compact.en-AU.Karen", lang: "en-AU" },
    { name: "Tingting", voiceURI: "com.apple.voice.compact.zh-CN.Tingting", lang: "zh-CN" },
    { name: "Alex", voiceURI: "com.apple.voice.compact.en-US.Alex", lang: "en-US" },
    { name: "Unsupported", voiceURI: "voice.fr", lang: "fr-FR" },
    { name: "Bells", voiceURI: "com.apple.speech.synthesis.voice.Bells", lang: "en-US" },
    { name: "RemoteVoice", voiceURI: "remote.en-US", lang: "en-US", localService: false },
  ];

  assert.equal(findBrowserVoice(voices, "com.apple.voice.compact.en-GB.Alex")?.lang, "en-GB");
  assert.equal(findBrowserVoice(voices, "Alex")?.lang, "en-US", "legacy name preferences still resolve");
  assert.equal(getBrowserVoiceId(voices[0]), voices[0].voiceURI);
  assert.equal(getBrowserVoiceId({ name: "Fallback", voiceURI: "", lang: "en-US" }), "Fallback");

  const working = listWorkingBrowserVoices(voices, ["com.apple.voice.compact.en-US.Alex"]);
  assert.deepEqual(
    working.map((voice) => voice.voiceURI),
    [
      "com.apple.voice.compact.en-GB.Alex",
      "com.apple.voice.super-compact.en-AU.Karen",
      "com.apple.voice.compact.zh-CN.Tingting",
    ]
  );
});

test("reader normalizes pasted text without flattening paragraphs", () => {
  assert.equal(normalizeReaderText(" First   line\r\n\r\n\r\nSecond line "), "First line\n\nSecond line");
});

test("reader creates bounded speech chunks without losing text", () => {
  const input = "A short first sentence. A somewhat longer second sentence for the reader. Final words.";
  const chunks = splitTextForSpeech(input, 45);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.length <= 45));
  assert.equal(chunks.join(" "), input);
});

test("long unbroken tokens are bounded for speech requests", () => {
  const chunks = splitTextForSpeech("x".repeat(5000), 1800);
  assert.ok(chunks.every((chunk) => chunk.length <= 1800));
  assert.equal(chunks.join(""), "x".repeat(5000));
});

test("cleanTextForTts strips Markdown syntax, citations, dot-leaders, and broken PDF hyphenations", () => {
  const dirty =
    "## Direct Answer\n**CompTIA CySA+** `CS0- 003` . . . . . . 42 covers security ques- tions [EV-44C8E-V1-16] [1]. See [guide](https://example.com/a/b).";
  const cleaned = cleanTextForTts(dirty);
  assert.ok(!cleaned.includes("##"));
  assert.ok(!cleaned.includes("**"));
  assert.ok(!cleaned.includes("EV-44C8E"));
  assert.ok(!cleaned.includes("https://"));
  assert.ok(cleaned.includes("Direct Answer."));
  assert.ok(cleaned.includes("CS0-003"));
  assert.ok(cleaned.includes("questions"));
  assert.ok(!cleaned.includes(". . ."));
});

test("splitMarkdownForQwenSpeech produces short punctuated first chunk and bounded token ceiling", () => {
  const md =
    "### Security Operations\nAnalysts monitor network telemetry continuously to identify anomalous behavior [S1]. Incident response teams contain threats, eradicate root causes, and validate recovery across endpoints [S2].";
  const chunks = splitMarkdownForQwenSpeech(md, 95, 180);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks[0].length >= 30 && chunks[0].length <= 145);
  for (const ch of chunks) {
    assert.match(ensureTerminalPunctuation(ch), /[.!?]$/);
    const maxTok = estimateMaxSpeechTokens(ch);
    assert.ok(maxTok >= 48 && maxTok <= 480);
  }
});

test("cleanTextForTts normalizes ALL-CAPS headers while preserving acronyms, and never isolates 2-word headings", () => {
  const headerSample =
    "WARNING\nPRAISE FOR PRACTICAL MALWARE ANALYSIS\nInspect HTTPS and SIEM alerts on CS0-003.";
  const cleaned = cleanTextForTts(headerSample);
  assert.ok(cleaned.includes("Warning"));
  assert.ok(cleaned.includes("Praise for Practical Malware Analysis"));
  assert.ok(cleaned.includes("HTTPS"));
  assert.ok(cleaned.includes("SIEM"));
  assert.ok(cleaned.includes("CS0-003"));

  // Even when the body sentence is > 100 chars, "## Direct Answer" must merge into Chunk 0 instead of standing alone
  const aiReply =
    "## Direct Answer\nCompTIA CySA+ validates intermediate behavioral analytics, continuous security monitoring, threat hunting, and incident response skills [S1].";
  const chunks = splitMarkdownForQwenSpeech(aiReply, 100, 185);
  assert.ok(chunks[0].startsWith("Direct Answer."));
  assert.ok(chunks[0].length >= 35);
});

test("cleanTextForTts preserves networking and security acronyms instead of lowercasing them", () => {
  const sample = "CCNA RSTP BPDU VLSM MPLS HSRP GDPR NTFS ZTNA IPV4 WPA3 WARNING";
  const cleaned = cleanTextForTts(sample);
  for (const acr of ["CCNA", "RSTP", "BPDU", "VLSM", "MPLS", "HSRP", "GDPR", "NTFS", "ZTNA", "IPV4", "WPA3"]) {
    assert.ok(cleaned.includes(acr), `Expected acronym ${acr} to be preserved in "${cleaned}"`);
  }
  assert.ok(cleaned.includes("Warning"), "Expected screaming word WARNING to become Title Case");
});

test("prepareSpokenTextForNeuralTts converts technical notation cleanly and is strictly idempotent", () => {
  const raw =
    "CompTIA CySA+ CS0-003 covers SIEM, SQLi, IPv4 192.168.1.0/24, TCP/IP, e.g., Fig. 2 -> No. 4 (A+ & Network+)";
  const spoken = prepareSpokenTextForNeuralTts(raw);
  assert.ok(spoken.includes("Comp Tia"));
  assert.ok(spoken.includes("CySA Plus"));
  assert.ok(spoken.includes("CS0 dash 003"));
  assert.ok(spoken.includes("seem"));
  assert.ok(spoken.includes("SQL injection"));
  assert.ok(spoken.includes("IP version 4"));
  assert.ok(spoken.includes("192 dot 168 dot 1 dot 0 slash 24"));
  assert.ok(spoken.includes("TCP IP"));
  assert.ok(spoken.includes("for example"));
  assert.ok(spoken.includes("Figure 2 to Number 4"));
  assert.ok(spoken.includes("A Plus and Network Plus"));
  // Must be strictly idempotent when called on client and server
  assert.equal(prepareSpokenTextForNeuralTts(spoken), spoken);
});

test("splitIntoSpeechSentences does not break on IPv4, decimals, domains, or abbreviations", () => {
  const text =
    "Configure 192.168.1.1 (e.g., on IEEE 802.11 v2.1) per Fig. 4 at ciscopress.com. Then verify No. 2 with Dr. Smith.";
  const sentences = splitIntoSpeechSentences(text);
  assert.equal(sentences.length, 2);
  assert.ok(sentences[0].includes("192.168.1.1"));
  assert.ok(sentences[0].includes("802.11 v2.1"));
  assert.ok(sentences[0].includes("ciscopress.com."));
  assert.ok(sentences[1].startsWith("Then verify No. 2 with Dr. Smith."));
});

test("enhanceTtsWav trims dead silence, levels quiet speech without clipping, and detects bad takes", () => {
  const sr = 24000;
  // 0.6s leading silence + 1.4s quiet 440Hz/1200Hz speech-like tone + 0.7s trailing silence + DC offset
  const totalSamples = Math.floor(sr * 2.7);
  const rawSamples = new Float64Array(totalSamples);
  const voiceStart = Math.floor(sr * 0.6);
  const voiceEnd = Math.floor(sr * 2.0);
  for (let i = 0; i < totalSamples; i++) {
    let val = 0.03; // DC offset
    if (i >= voiceStart && i < voiceEnd) {
      val +=
        0.045 * Math.sin((2 * Math.PI * 320 * i) / sr) +
        0.025 * Math.sin((2 * Math.PI * 1400 * i) / sr);
    }
    rawSamples[i] = val;
  }

  const rawWav = encodeWavBuffer(rawSamples, sr);
  const { buffer: enhancedWav, metrics } = enhanceTtsWav(rawWav);
  const decoded = decodeWavBuffer(enhancedWav);
  assert.ok(decoded, "Enhanced WAV should decode cleanly");

  // Trimmed ~1.1s+ of dead silence while keeping natural 25ms lead + 85ms tail
  assert.ok(metrics.durationSec > 1.35 && metrics.durationSec < 1.75, `Unexpected trimmed duration: ${metrics.durationSec}`);
  // Quiet -28 dBFS tone should be boosted near broadcast loudness without clipping
  assert.ok(metrics.rmsDb > -19 && metrics.rmsDb < -12, `Unexpected leveled RMS: ${metrics.rmsDb} dB`);
  assert.ok(metrics.peak <= 0.905, `Peak exceeded soft-limiter ceiling: ${metrics.peak}`);
  // Start and end edges faded smoothly near zero
  assert.ok(Math.abs(decoded.samples[0]) < 0.01);
  assert.ok(Math.abs(decoded.samples[decoded.samples.length - 1]) < 0.01);

  // Quality assessment detects healthy, silent, truncated, and stalled takes accurately
  const healthy = assessSpeechTakeQuality("Clear studio test phrase.", metrics, 120);
  assert.equal(healthy.healthy, true);

  const silent = assessSpeechTakeQuality(
    "Clear studio test phrase.",
    { ...metrics, peak: 0.002, activeSpeechSec: 0 },
    120
  );
  assert.equal(silent.healthy, false);
  assert.equal(silent.reason, "silent");

  const truncated = assessSpeechTakeQuality(
    "This is a longer sentence that hit the token ceiling before finishing cleanly.",
    { ...metrics, durationSec: 9.5, activeSpeechSec: 9.0, activeRatio: 0.95 },
    120
  );
  assert.equal(truncated.healthy, false);
  assert.equal(truncated.reason, "truncated");

  const stalled = assessSpeechTakeQuality(
    "Short phrase here.",
    { ...metrics, durationSec: 16.0, activeSpeechSec: 4.5, activeRatio: 0.28 },
    300
  );
  assert.equal(stalled.healthy, false);
  assert.equal(stalled.reason, "stalled");
});

test("StreamingVocalDsp trims leading silence, handles odd-byte chunk splits, and limits peaks", () => {
  const sr = 24000;
  const totalSamples = Math.floor(sr * 0.6); // 0.2s silence + 0.4s speech-like tone
  const pcm = Buffer.allocUnsafe(totalSamples * 2);
  for (let i = 0; i < totalSamples; i++) {
    const val = i < sr * 0.2 ? 0 : 0.35 * Math.sin((2 * Math.PI * 1000 * i) / sr);
    pcm.writeInt16LE(Math.round(val * 32767), i * 2);
  }

  const dsp = new StreamingVocalDsp(sr, 2.0);
  const chunks: Buffer[] = [];
  // Feed deliberately odd-sized chunks (e.g. 501 bytes) to verify byte-carry alignment
  for (let offset = 0; offset < pcm.byteLength; offset += 501) {
    const slice = pcm.subarray(offset, Math.min(pcm.byteLength, offset + 501));
    const out = dsp.processChunk(slice);
    if (out.byteLength > 0) chunks.push(out);
  }

  const combined = Buffer.concat(chunks);
  assert.equal(combined.byteLength % 2, 0);
  const outSamples = combined.byteLength / 2;
  // Leading ~0.185s of pure silence should have been trimmed
  assert.ok(outSamples < totalSamples - sr * 0.12 && outSamples > sr * 0.35);

  let peak = 0;
  for (let i = 0; i < outSamples; i++) {
    peak = Math.max(peak, Math.abs(combined.readInt16LE(i * 2) / 32768));
  }
  assert.ok(peak > 0.4 && peak <= 0.91, `Unexpected streamed peak: ${peak}`);
});

test("prepareSpokenTextForNeuralTts handles ATT&CK, OS names, CVEs, hex, Unix paths, ports, and units idempotently", () => {
  const sample =
    "On macOS and iOS (x86_64), MITRE ATT&CK tracks CVE-2024-3094 in /var/log/auth.log on 127.0.0.1:8000 and localhost:3000 with AES-256, SHA-256, 0xFF, 0x00401000, 10Gbps, 2.4GHz, 32GB RAM, and 15ms latency.";
  const spoken = prepareSpokenTextForNeuralTts(sample);

  assert.ok(spoken.includes("Mac O S"));
  assert.ok(spoken.includes("I O S"));
  assert.ok(spoken.includes("x86 64"));
  assert.ok(spoken.includes("MITRE Attack"));
  assert.ok(spoken.includes("CVE 2024 3094"));
  assert.ok(spoken.includes("slash var slash log slash auth.log"));
  assert.ok(spoken.includes("127 dot 0 dot 0 dot 1 port 8000"));
  assert.ok(spoken.includes("localhost port 3000"));
  assert.ok(spoken.includes("AES 256"));
  assert.ok(spoken.includes("SHA 256"));
  assert.ok(spoken.includes("hex F F"));
  assert.ok(spoken.includes("hex 00401000"));
  assert.ok(spoken.includes("10 gigabits per second"));
  assert.ok(spoken.includes("2.4 gigahertz"));
  assert.ok(spoken.includes("32 gigabytes"));
  assert.ok(spoken.includes("15 milliseconds"));

  // Must remain strictly idempotent
  assert.equal(prepareSpokenTextForNeuralTts(spoken), spoken);
});

test("buildTextPageSpeechMap separates headings, bullets, and paragraphs while joining hard-wrapped OCR lines", () => {
  const ocrAndMarkdown = [
    "## Chapter 9",
    "Spanning Tree Protocol",
    "Spanning Tree Protocol prevents Layer 2 loops by placing redundant",
    "ports into a blocking state on Cisco switches.",
    "",
    "- Monitor BPDU Guard alerts",
    "- Verify Root Bridge priority",
  ].join("\n");

  const mapped = buildTextPageSpeechMap(ocrAndMarkdown);
  assert.equal(mapped.sentences.length, 5);
  assert.equal(mapped.sentences[0].text, "Chapter 9");
  assert.equal(mapped.sentences[1].text, "Spanning Tree Protocol");
  assert.equal(mapped.sentences[1].blockBreakBefore, true);
  assert.equal(
    mapped.sentences[2].text,
    "Spanning Tree Protocol prevents Layer 2 loops by placing redundant ports into a blocking state on Cisco switches."
  );
  assert.equal(mapped.sentences[2].blockBreakBefore, true);
  assert.equal(mapped.sentences[3].text, "Monitor BPDU Guard alerts");
  assert.equal(mapped.sentences[3].blockBreakBefore, true);
  assert.equal(mapped.sentences[4].text, "Verify Root Bridge priority");
  assert.equal(mapped.sentences[4].blockBreakBefore, true);
});

test("mathLatexToSpokenText and cleanTextForTts convert LaTeX equations into natural spoken math", () => {
  const spokenEq = mathLatexToSpokenText("X_C = \\frac{1}{2\\pi f C}");
  assert.match(spokenEq, /over/i);
  assert.match(spokenEq, /pi/i);
  assert.doesNotMatch(spokenEq, /\\frac|\\pi/);

  const rootEq = mathLatexToSpokenText("\\sqrt{x^2 + y^2} \\approx 5\\Omega");
  assert.match(rootEq, /square root of/i);
  assert.match(rootEq, /squared/i);
  assert.match(rootEq, /approximately/i);
  assert.match(rootEq, /ohm/i);

  const md = "The frequency formula is $$f = \\frac{1}{T}$$ and impedance uses $\\Omega$.";
  const cleaned = cleanTextForTts(md);
  assert.doesNotMatch(cleaned, /\$\$|\\frac|\\Omega/);
  assert.match(cleaned, /1 over T/i);
  assert.match(cleaned, /ohm/i);
});

