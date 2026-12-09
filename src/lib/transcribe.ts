import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getQwenTtsConfig, warmQwenTts } from "./qwen-tts.ts";
import { getGeminiTtsCredentials } from "./gemini-tts.ts";
import { resolveActiveGemmaModel } from "./providers.ts";

const execFileAsync = promisify(execFile);

export const DEFAULT_STT_MODEL = (
  process.env.MLX_STT_MODEL || "mlx-community/whisper-small-asr-fp16"
).trim();

export const DEFAULT_CLOUD_STT_MODEL = "gemini-3.5-transcribe";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_UPLOAD_URL = "https://generativelanguage.googleapis.com/upload/v1beta/files";
const GEMINI_INTERACTIONS_REVISION = "2026-05-20";

export type TranscriptionEngine = "auto" | "cloud" | "local";
export type NoteSummaryTemplate = "actionable_project" | "meeting_summary" | "lecture_study";

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  speaker?: string | null;
}

export interface LocalTranscriptionResult {
  rawText: string;
  formattedTranscript: string;
  segments: TranscriptSegment[];
  language: string | null;
  durationSec: number | null;
  model: string;
  engine?: "local_mlx" | "gemini_cloud";
  speakerCount?: number;
}

export function formatTimestampMmSs(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds >= 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Formats the verbatim transcription without altering, summarizing, or omitting any words.
 * When timestamped segments exist, each segment is prefixed with [MM:SS] so the source
 * indexer can attach exact timestamps to every passage.
 */
export function formatUnalteredTranscript(
  rawText: string,
  segments?: TranscriptSegment[]
): string {
  if (Array.isArray(segments) && segments.length > 0) {
    const lines = segments
      .map((seg) => {
        const text = String(seg.text || "").trim();
        if (!text) return "";
        const ts = `[${formatTimestampMmSs(seg.start)}]`;
        const spk = seg.speaker ? ` **${seg.speaker}:**` : "";
        return `${ts}${spk} ${text}`;
      })
      .filter(Boolean);
    if (lines.length > 0) {
      return lines.join("\n");
    }
  }
  return String(rawText || "").trim();
}

const AFCONVERT_EXTENSIONS = new Set([
  ".m4a",
  ".mp3",
  ".aac",
  ".mp4",
  ".mov",
  ".m4v",
  ".aif",
  ".aiff",
  ".caf",
  ".opus",
]);

/**
 * Normalizes common Apple/media audio formats (M4A, MP3, MP4, MOV, AAC, AIFF, CAF)
 * to 16 kHz mono PCM WAV via macOS built-in /usr/bin/afconvert so mlx_audio STT
 * can transcribe them without requiring external ffmpeg.
 */
export async function normalizeAudioForStt(
  audioBuffer: Buffer,
  filename: string
): Promise<{ buffer: Buffer; filename: string; mimeType: string }> {
  const ext = path.extname(filename || "").toLowerCase();
  if (!ext || ext === ".wav") {
    return {
      buffer: audioBuffer,
      filename: filename || "recording.wav",
      mimeType: "audio/wav",
    };
  }

  if (AFCONVERT_EXTENSIONS.has(ext) && fs.existsSync("/usr/bin/afconvert")) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "llc-stt-"));
    const inPath = path.join(tmpDir, `input${ext}`);
    const outPath = path.join(tmpDir, "normalized.wav");
    try {
      fs.writeFileSync(inPath, audioBuffer);
      await execFileAsync("/usr/bin/afconvert", [
        "-f",
        "WAVE",
        "-d",
        "LEI16@16000",
        "-c",
        "1",
        inPath,
        outPath,
      ]);
      if (fs.existsSync(outPath)) {
        const wavBuf = fs.readFileSync(outPath);
        if (wavBuf.length > 44) {
          return {
            buffer: wavBuf,
            filename: `${path.basename(filename, ext) || "recording"}.wav`,
            mimeType: "audio/wav",
          };
        }
      }
    } catch {
      // Fall through and let mlx_audio decode directly if afconvert cannot handle the container
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    }
  }

  const mimeMap: Record<string, string> = {
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".webm": "audio/webm",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".mp4": "video/mp4",
  };
  return {
    buffer: audioBuffer,
    filename: filename || "recording.wav",
    mimeType: mimeMap[ext] || "application/octet-stream",
  };
}

function parseSttResponsePayload(rawBody: string): {
  rawText: string;
  segments: TranscriptSegment[];
  language: string | null;
  durationSec: number | null;
} {
  const trimmed = rawBody.trim();
  if (!trimmed) {
    return { rawText: "", segments: [], language: null, durationSec: null };
  }

  const extractFromObj = (obj: Record<string, unknown>) => {
    const rawText = typeof obj.text === "string" ? obj.text.trim() : "";
    const language = typeof obj.language === "string" ? obj.language : null;
    const durationSec =
      typeof obj.duration === "number" && Number.isFinite(obj.duration) ? obj.duration : null;
    const rawSegments = Array.isArray(obj.segments) ? obj.segments : [];
    const segments: TranscriptSegment[] = rawSegments
      .map((s) => {
        if (!s || typeof s !== "object") return null;
        const rec = s as Record<string, unknown>;
        const text = typeof rec.text === "string" ? rec.text.trim() : "";
        if (!text) return null;
        const start = typeof rec.start === "number" && Number.isFinite(rec.start) ? rec.start : 0;
        const end = typeof rec.end === "number" && Number.isFinite(rec.end) ? rec.end : start;
        return { start, end, text };
      })
      .filter((s): s is TranscriptSegment => s !== null);
    return { rawText, segments, language, durationSec };
  };

  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    return extractFromObj(parsed);
  } catch {
    // Fallback for NDJSON streaming responses
    const lines = trimmed.split(/\r?\n/).filter(Boolean);
    const textParts: string[] = [];
    const segments: TranscriptSegment[] = [];
    let language: string | null = null;
    let durationSec: number | null = null;

    for (const line of lines) {
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        const extracted = extractFromObj(obj);
        if (extracted.rawText) textParts.push(extracted.rawText);
        if (extracted.segments.length > 0) segments.push(...extracted.segments);
        if (extracted.language) language = extracted.language;
        if (extracted.durationSec !== null) durationSec = extracted.durationSec;
      } catch {
        // ignore non-JSON line
      }
    }
    return {
      rawText: textParts.join(" ").trim(),
      segments,
      language,
      durationSec,
    };
  }
}

async function isMlxAudioServerReachable(serverUrl: string): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1800);
    const res = await fetch(`${serverUrl}/v1/models`, { signal: ctrl.signal });
    clearTimeout(t);
    return res.ok;
  } catch {
    return false;
  }
}

export async function transcribeAudioLocally(params: {
  audioBuffer: Buffer;
  filename: string;
  language?: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<LocalTranscriptionResult> {
  const cfg = getQwenTtsConfig();
  const model = (params.model || DEFAULT_STT_MODEL).trim();

  if (!(await isMlxAudioServerReachable(cfg.serverUrl))) {
    void warmQwenTts();
    // Wait briefly for mlx_audio.server to bind if it was cold
    let ready = false;
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 750));
      if (await isMlxAudioServerReachable(cfg.serverUrl)) {
        ready = true;
        break;
      }
    }
    if (!ready) {
      throw new Error(
        `Local mlx_audio server is not reachable at ${cfg.serverUrl}. Make sure the local audio server is running.`
      );
    }
  }

  const normalized = await normalizeAudioForStt(params.audioBuffer, params.filename);
  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(normalized.buffer)], { type: normalized.mimeType }),
    normalized.filename
  );
  form.append("model", model);
  form.append("response_format", "verbose_json");
  if (params.language && params.language.trim() && params.language !== "auto") {
    form.append("language", params.language.trim());
  }

  const res = await fetch(`${cfg.serverUrl}/v1/audio/transcriptions`, {
    method: "POST",
    body: form,
    signal: params.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Local transcription failed (HTTP ${res.status}): ${errText.slice(0, 260) || res.statusText}`
    );
  }

  const bodyText = await res.text();
  const parsed = parseSttResponsePayload(bodyText);
  const formattedTranscript = formatUnalteredTranscript(parsed.rawText, parsed.segments);

  if (!formattedTranscript) {
    throw new Error(
      "No speech was detected in the recording. Check your microphone input or audio file and try again."
    );
  }

  const inferredDuration =
    parsed.durationSec ??
    (parsed.segments.length > 0 ? parsed.segments[parsed.segments.length - 1].end : null);

  return {
    rawText: parsed.rawText || formattedTranscript,
    formattedTranscript,
    segments: parsed.segments,
    language: parsed.language,
    durationSec: inferredDuration,
    model,
    engine: "local_mlx",
  };
}

function inferAudioMimeType(filename: string, fallback = "audio/wav"): string {
  const ext = path.extname(filename || "").toLowerCase();
  const map: Record<string, string> = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".ogg": "audio/ogg",
    ".opus": "audio/ogg",
    ".webm": "audio/webm",
    ".aif": "audio/aiff",
    ".aiff": "audio/aiff",
  };
  return map[ext] || fallback;
}

function parseDurationOffsetSeconds(offset: unknown): number {
  if (typeof offset === "number" && Number.isFinite(offset)) return Math.max(0, offset);
  if (typeof offset === "string") {
    const trimmed = offset.trim().replace(/s$/i, "");
    const num = Number(trimmed);
    if (Number.isFinite(num)) return Math.max(0, num);
  }
  return 0;
}

function formatSpeakerLabel(rawSpeaker: string | undefined | null): string | null {
  if (!rawSpeaker) return null;
  const clean = String(rawSpeaker).trim();
  if (!clean) return null;
  const match = clean.match(/^spk[_-]?(\d+)$/i);
  if (match) return `Speaker ${match[1]}`;
  return clean;
}

export interface GeminiTranscribeInteractionShape {
  status?: string;
  error?: { message?: string };
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      text?: string;
      annotations?: Array<{
        type?: string;
        text?: string;
        speaker?: string;
        start_offset?: string | number;
        end_offset?: string | number;
      }>;
    }>;
  }>;
}

/**
 * Parses Gemini 3.5 Transcribe (`interactions`) output, grouping diarized `word_info`
 * annotations into clean speaker-attributed timestamped segments when present.
 */
export function parseGeminiTranscribeResponse(
  data: GeminiTranscribeInteractionShape
): {
  rawText: string;
  segments: TranscriptSegment[];
  durationSec: number | null;
  speakerCount: number;
} {
  const textParts: string[] = [];
  const wordInfos: Array<{
    text: string;
    speaker: string | null;
    start: number;
    end: number;
  }> = [];

  for (const step of data.steps || []) {
    if (step.type && step.type !== "model_output") continue;
    for (const item of step.content || []) {
      if (item.type === "text" && typeof item.text === "string" && item.text.trim()) {
        textParts.push(item.text.trim());
      }
      for (const ann of item.annotations || []) {
        if (ann.type === "word_info" && typeof ann.text === "string" && ann.text.trim()) {
          const start = parseDurationOffsetSeconds(ann.start_offset);
          const end = Math.max(start, parseDurationOffsetSeconds(ann.end_offset));
          wordInfos.push({
            text: ann.text.trim(),
            speaker: formatSpeakerLabel(ann.speaker),
            start,
            end,
          });
        }
      }
    }
  }

  const segments: TranscriptSegment[] = [];
  const speakers = new Set<string>();

  if (wordInfos.length > 0) {
    let curSpeaker = wordInfos[0].speaker;
    let curStart = wordInfos[0].start;
    let curEnd = wordInfos[0].end;
    let curWords: string[] = [];

    const flush = () => {
      const joined = curWords.join(" ").replace(/\s+([.,!?;:])/g, "$1").trim();
      if (joined) {
        if (curSpeaker) speakers.add(curSpeaker);
        segments.push({
          start: curStart,
          end: curEnd,
          text: joined,
          speaker: curSpeaker,
        });
      }
      curWords = [];
    };

    for (const w of wordInfos) {
      const speakerChanged = w.speaker !== curSpeaker;
      const longTurn = curWords.length >= 42 && /[.!?]$/.test(curWords[curWords.length - 1] || "");
      const largeGap = w.start - curEnd >= 3.5;

      if (curWords.length > 0 && (speakerChanged || longTurn || largeGap)) {
        flush();
        curSpeaker = w.speaker;
        curStart = w.start;
      }
      curEnd = Math.max(curEnd, w.end);
      curWords.push(w.text);
    }
    flush();
  }

  const rawText = textParts.join("\n").trim() || segments.map((s) => s.text).join(" ").trim();
  const durationSec =
    segments.length > 0 ? segments[segments.length - 1].end : null;

  return {
    rawText,
    segments,
    durationSec,
    speakerCount: speakers.size,
  };
}

/**
 * Cloud Audio Transcription via Google AI Studio (`gemini-3.5-transcribe`),
 * using the Files API + Interactions API with optional speaker diarization,
 * and deleting the temporary cloud file immediately after transcription.
 */
export async function transcribeAudioWithGeminiCloud(params: {
  workspaceId: string;
  audioBuffer: Buffer;
  filename: string;
  language?: string;
  diarize?: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<LocalTranscriptionResult> {
  const creds = getGeminiTtsCredentials(params.workspaceId);
  if (!creds.apiKey) {
    throw new Error(
      "Google AI Studio API key not configured. Add your GEMINI_API_KEY in Studio Settings → Local Models to use Cloud Audio transcription."
    );
  }

  const doFetch = params.fetchImpl || fetch;
  const mimeType = inferAudioMimeType(params.filename, "audio/wav");
  const displayName = (params.filename || "meeting-audio.wav").slice(0, 120);

  // 1. Start resumable upload to Gemini Files API
  const startRes = await doFetch(GEMINI_UPLOAD_URL, {
    method: "POST",
    headers: {
      "x-goog-api-key": creds.apiKey,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(params.audioBuffer.byteLength),
      "X-Goog-Upload-Header-Content-Type": mimeType,
      "Content-Type": "application/json",
    },
    signal: params.signal,
    body: JSON.stringify({ file: { display_name: displayName } }),
  });

  if (!startRes.ok) {
    const errText = await startRes.text().catch(() => "");
    throw new Error(
      `Cloud audio upload init failed (HTTP ${startRes.status}): ${errText.slice(0, 220)}`
    );
  }

  const uploadUrl = startRes.headers.get("x-goog-upload-url");
  if (!uploadUrl) {
    throw new Error("Cloud audio upload did not return an upload URL.");
  }

  // 2. Finalize bytes upload
  const uploadRes = await doFetch(uploadUrl, {
    method: "POST",
    headers: {
      "Content-Length": String(params.audioBuffer.byteLength),
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
    },
    signal: params.signal,
    body: new Uint8Array(params.audioBuffer),
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => "");
    throw new Error(
      `Cloud audio upload failed (HTTP ${uploadRes.status}): ${errText.slice(0, 220)}`
    );
  }

  const uploadedJson = (await uploadRes.json()) as {
    file?: { name?: string; uri?: string; mimeType?: string; state?: string };
    name?: string;
    uri?: string;
    mimeType?: string;
    state?: string;
  };
  const fileInfo = uploadedJson.file || uploadedJson;
  const fileName = fileInfo.name || "";
  const fileUri = fileInfo.uri || "";
  const uploadedMime = fileInfo.mimeType || mimeType;

  if (!fileUri) {
    throw new Error("Cloud audio upload succeeded without a file URI.");
  }

  try {
    // Poll briefly if Gemini is still processing the uploaded audio file
    let state = fileInfo.state || "ACTIVE";
    for (let i = 0; i < 15 && state === "PROCESSING" && fileName; i++) {
      await new Promise((r) => setTimeout(r, 1200));
      const checkRes = await doFetch(`${GEMINI_API_BASE}/${fileName}`, {
        headers: { "x-goog-api-key": creds.apiKey },
        signal: params.signal,
      });
      if (checkRes.ok) {
        const meta = (await checkRes.json()) as { state?: string };
        state = meta.state || "ACTIVE";
      }
    }

    const diarize = params.diarize !== false;
    const transcriptionConfig: Record<string, unknown> = {
      language_codes:
        params.language && params.language.trim() && params.language !== "auto"
          ? [params.language.trim()]
          : [],
      mode: diarize
        ? { type: "verbatim", diarization_mode: "speaker" }
        : { type: "verbatim" },
    };

    // 3. Transcribe with gemini-3.5-transcribe
    const txRes = await doFetch(`${GEMINI_API_BASE}/interactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Api-Revision": GEMINI_INTERACTIONS_REVISION,
        "x-goog-api-key": creds.apiKey,
      },
      signal: params.signal,
      body: JSON.stringify({
        model: DEFAULT_CLOUD_STT_MODEL,
        input: [
          {
            type: "audio",
            uri: fileUri,
            mime_type: uploadedMime,
          },
        ],
        generation_config: {
          transcription_config: transcriptionConfig,
        },
        store: false,
      }),
    });

    if (!txRes.ok) {
      const errJson = (await txRes.json().catch(() => null)) as {
        error?: { message?: string };
        message?: string;
      } | null;
      const detail = errJson?.error?.message || errJson?.message || `HTTP ${txRes.status}`;
      throw new Error(`Gemini Cloud Audio transcription error: ${detail}`);
    }

    const txData = (await txRes.json()) as GeminiTranscribeInteractionShape;
    const parsed = parseGeminiTranscribeResponse(txData);
    const formattedTranscript = formatUnalteredTranscript(parsed.rawText, parsed.segments);

    if (!formattedTranscript) {
      throw new Error("No speech was detected in the uploaded audio.");
    }

    return {
      rawText: parsed.rawText || formattedTranscript,
      formattedTranscript,
      segments: parsed.segments,
      language: params.language || null,
      durationSec: parsed.durationSec,
      model: DEFAULT_CLOUD_STT_MODEL,
      engine: "gemini_cloud",
      speakerCount: parsed.speakerCount,
    };
  } finally {
    // Delete the temporary audio file from Google Files storage for privacy
    if (fileName) {
      void doFetch(`${GEMINI_API_BASE}/${fileName}`, {
        method: "DELETE",
        headers: { "x-goog-api-key": creds.apiKey },
      }).catch(() => {});
    }
  }
}

export function buildSummaryPageMarkdown(params: {
  title: string;
  transcriptTitle: string;
  durationSec: number | null;
  segmentCount: number;
  summaryBody: string | null;
  summaryError?: string | null;
  noteTemplate?: NoteSummaryTemplate;
  engineLabel?: string;
  speakerCount?: number;
}): string {
  const metaParts: string[] = [
    `Unaltered transcript saved under Notes as **${params.transcriptTitle}**`,
  ];
  if (params.durationSec !== null && params.durationSec > 0) {
    metaParts.push(`Duration: **${formatTimestampMmSs(params.durationSec)}**`);
  }
  if (params.speakerCount && params.speakerCount > 1) {
    metaParts.push(`${params.speakerCount} speakers identified`);
  }
  if (params.segmentCount > 0) {
    metaParts.push(`${params.segmentCount} segments`);
  }
  if (params.engineLabel) {
    metaParts.push(params.engineLabel);
  }

  const suffix =
    params.noteTemplate === "actionable_project"
      ? "Actionable Project Notes"
      : params.noteTemplate === "lecture_study"
      ? "Study Notes"
      : "AI Summary";

  const header = `# ${params.title} — ${suffix}\n\n> ${metaParts.join(" · ")}\n\n`;

  if (params.summaryBody && params.summaryBody.trim()) {
    const cleanBody = params.summaryBody
      .trim()
      // Avoid duplicating a top-level heading if the model already emitted one
      .replace(/^#\s+[^\n]+\n+/, "");
    return `${header}${cleanBody}\n`;
  }

  const errNote = params.summaryError
    ? `> **Note:** Automatic AI summary could not be generated right now (${params.summaryError}). Your full unaltered transcript is safely saved under Notes — you can ask Lucky to summarize it anytime.`
    : `> **Note:** Your full unaltered transcript is safely saved under Notes.`;
  return `${header}${errNote}\n`;
}

export function buildSummarySystemPrompt(noteTemplate: NoteSummaryTemplate = "meeting_summary"): string {
  if (noteTemplate === "actionable_project") {
    return [
      "You are a sharp, practical project operations note-taker inside Local Learners Club.",
      "Turn the provided meeting or voice memo transcript into immediately actionable project notes for non-academic work.",
      "Never invent facts, names, dates, budgets, or commitments that were not mentioned.",
      "Use these exact Markdown sections:",
      "## Executive Summary",
      "## Key Decisions Made",
      "## Action Items & Owners",
      "(Format every concrete action item as a Markdown checkbox: `- [ ] **Owner (or Unassigned):** Specific next action — Target date/priority if stated`)",
      "## Open Questions, Risks & Blockers",
      "## Next Milestones & Follow-Ups",
      "If a section has nothing explicitly stated in the transcript, write a brief single line saying none were explicitly noted.",
    ].join("\n");
  }

  if (noteTemplate === "lecture_study") {
    return [
      "You are an expert study note-taker inside Local Learners Club.",
      "Turn the provided lecture or study audio transcript into clear, structured revision notes.",
      "Never invent facts not present in the transcript. Format any math/physics formulas using clean LaTeX (`$...$` inline and `$$...$$` display).",
      "Use these exact Markdown sections:",
      "## Core Topic Overview",
      "## Key Concepts & Definitions",
      "## Formulas, Steps & Examples",
      "## Active Recall Review Questions",
    ].join("\n");
  }

  return [
    "You are an accurate, concise local meeting note-taker inside Local Learners Club.",
    "Write a clear, structured Markdown summary grounded strictly in the provided meeting transcript.",
    "Never invent facts, names, dates, or action items that were not mentioned.",
    "Use these Markdown sections:",
    "## Overview",
    "## Key Discussion Points",
    "## Decisions Made",
    "## Action Items & Next Steps",
    "(Format any concrete follow-ups as Markdown checkboxes `- [ ] ...`.)",
    "If a section has nothing explicitly stated in the transcript (for example, no decisions or action items), write a brief single line saying none were explicitly noted.",
  ].join("\n");
}

export async function generateMeetingSummaryWithLocalGemma(params: {
  workspaceId: string;
  title: string;
  transcriptText: string;
  userNotes?: string;
  noteTemplate?: NoteSummaryTemplate;
  signal?: AbortSignal;
}): Promise<{ summaryMarkdown: string; modelId: string }> {
  const { baseUrl, modelId } = resolveActiveGemmaModel(params.workspaceId);

  // Bound context safely for local models while keeping full fidelity for typical meetings
  const maxTranscriptChars = 36000;
  const truncated = params.transcriptText.length > maxTranscriptChars;
  const transcriptSlice = truncated
    ? `${params.transcriptText.slice(0, maxTranscriptChars)}\n\n[Transcript continues beyond preview window]`
    : params.transcriptText;

  const userNotesClean = (params.userNotes || "").trim().slice(0, 6000);
  const systemPrompt = buildSummarySystemPrompt(params.noteTemplate || "meeting_summary");

  const userPromptParts = [
    `Recording / Meeting title: ${params.title}`,
    "",
    "Unaltered transcript:",
    transcriptSlice,
  ];
  if (userNotesClean) {
    userPromptParts.push(
      "",
      "Live notes taken during the session (incorporate relevant context and highlight any open follow-ups):",
      userNotesClean
    );
  }

  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: params.signal,
    body: JSON.stringify({
      model: modelId,
      stream: false,
      think: false,
      options: {
        num_predict: 2400,
        temperature: 0.25,
      },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPromptParts.join("\n") },
      ],
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Local AI (${modelId}) returned HTTP ${res.status}: ${errText.slice(0, 180)}`);
  }

  const data = (await res.json()) as {
    message?: { content?: string; thinking?: string };
    response?: string;
  };
  const summaryMarkdown = (
    data.message?.content ||
    data.message?.thinking ||
    data.response ||
    ""
  ).trim();
  if (!summaryMarkdown) {
    throw new Error(`Local AI (${modelId}) returned an empty summary.`);
  }

  return { summaryMarkdown, modelId };
}
