import fs from "node:fs";
import path from "node:path";
import { getStorageDir, nowIso, uid } from "./db.ts";
import {
  AUDIO_OVERVIEW_LENGTHS,
  AUDIO_OVERVIEW_STYLES,
  type AudioOverviewLengthId,
  type AudioOverviewStyleId,
  type AudioOverviewTurn,
  type SavedAudioOverview,
} from "./audio-overview-presets.ts";
import {
  convertPcmToWav,
  extractPcmFromWav,
  getGeminiTtsCredentials,
  prepareTextForGeminiTts,
} from "./gemini-tts.ts";
import { synthesizeWithQwenTts } from "./qwen-tts.ts";
import { buildContextInventory, retrieveAuthorizedEvidence } from "./retrieval.ts";
import { resolveActiveGemmaModel } from "./providers.ts";
import { enhanceTtsWav } from "./wav-dsp.ts";

export {
  AUDIO_OVERVIEW_LENGTHS,
  AUDIO_OVERVIEW_STYLES,
  type AudioOverviewLengthId,
  type AudioOverviewStyleId,
  type AudioOverviewTurn,
  type SavedAudioOverview,
};

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_INTERACTIONS_REVISION = "2026-05-20";
export const DEFAULT_PODCAST_TTS_MODEL = "gemini-3.8-flash-tts";
export const SAFE_AUDIO_OVERVIEW_ID_RE = /^aov_[a-zA-Z0-9_-]{6,64}$/;

export function isValidAudioOverviewId(id: string): boolean {
  return SAFE_AUDIO_OVERVIEW_ID_RE.test(id);
}

function sanitizeUserDir(userId: string): string {
  const cleaned = String(userId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleaned) {
    throw new Error("Invalid user storage identifier.");
  }
  return cleaned;
}

export function getAudioOverviewsDir(userId?: string): string {
  const dir = userId
    ? path.join(getStorageDir(), "users", sanitizeUserDir(userId), "audio-overviews")
    : path.join(getStorageDir(), "audio-overviews");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function resolveAudioOverviewWavPath(
  id: string,
  userId?: string,
  includeLegacy = false
): string | null {
  if (!isValidAudioOverviewId(id)) return null;
  if (userId) {
    const userCandidate = path.join(getAudioOverviewsDir(userId), `${id}.wav`);
    if (fs.existsSync(userCandidate)) return userCandidate;
    if (!includeLegacy) return null;
  }
  const legacyCandidate = path.join(getAudioOverviewsDir(), `${id}.wav`);
  return fs.existsSync(legacyCandidate) ? legacyCandidate : null;
}

function readAudioOverviewsFromDir(
  dir: string,
  userId: string | undefined,
  includeLegacy: boolean
): SavedAudioOverview[] {
  try {
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith("aov_") && f.endsWith(".json"));
    const items: SavedAudioOverview[] = [];
    for (const f of files) {
      try {
        const parsed = JSON.parse(
          fs.readFileSync(path.join(dir, f), "utf8")
        ) as SavedAudioOverview;
        if (parsed?.id && resolveAudioOverviewWavPath(parsed.id, userId, includeLegacy)) {
          items.push(parsed);
        }
      } catch {
        // skip corrupt metadata
      }
    }
    return items;
  } catch {
    return [];
  }
}

export function listSavedAudioOverviews(
  limit = 20,
  userId?: string,
  includeLegacy = false
): SavedAudioOverview[] {
  const byId = new Map<string, SavedAudioOverview>();
  if (userId) {
    for (const item of readAudioOverviewsFromDir(getAudioOverviewsDir(userId), userId, includeLegacy)) {
      byId.set(item.id, item);
    }
  }
  if (!userId || includeLegacy) {
    for (const item of readAudioOverviewsFromDir(getAudioOverviewsDir(), userId, !userId || includeLegacy)) {
      if (!byId.has(item.id)) {
        byId.set(item.id, item);
      }
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""))
    .slice(0, limit);
}

export function deleteSavedAudioOverview(
  id: string,
  userId?: string,
  includeLegacy = false
): boolean {
  if (!isValidAudioOverviewId(id)) return false;
  const dirs: string[] = [];
  if (userId) dirs.push(getAudioOverviewsDir(userId));
  if (!userId || includeLegacy) dirs.push(getAudioOverviewsDir());

  let deleted = false;
  for (const dir of dirs) {
    const wav = path.join(dir, `${id}.wav`);
    const meta = path.join(dir, `${id}.json`);
    for (const file of [wav, meta]) {
      if (fs.existsSync(file)) {
        fs.rmSync(file, { force: true });
        deleted = true;
      }
    }
  }
  return deleted;
}

export function sanitizeSpokenPodcastTurn(raw: string): string {
  return prepareTextForGeminiTts(raw)
    .replace(/\*+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses local LLM output (JSON array, fenced JSON, or "Host: line" transcript)
 * into clean alternating dialogue turns ready for multi-speaker synthesis.
 */
export function parsePodcastScriptTurns(
  rawText: string,
  hostAName: string,
  hostAVoice: string,
  hostBName: string,
  hostBVoice: string
): AudioOverviewTurn[] {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return [];

  const mapSpeaker = (rawSpeaker: string, fallbackIndex: number) => {
    const norm = rawSpeaker.trim().toLowerCase();
    const aNorm = hostAName.trim().toLowerCase();
    const bNorm = hostBName.trim().toLowerCase();
    if (
      norm === aNorm ||
      norm === "hosta" ||
      norm === "host a" ||
      norm === "host 1" ||
      norm === "speaker 1" ||
      norm === "a"
    ) {
      return { speaker: hostAName, voice: hostAVoice };
    }
    if (
      norm === bNorm ||
      norm === "hostb" ||
      norm === "host b" ||
      norm === "host 2" ||
      norm === "speaker 2" ||
      norm === "b"
    ) {
      return { speaker: hostBName, voice: hostBVoice };
    }
    return fallbackIndex % 2 === 0
      ? { speaker: hostAName, voice: hostAVoice }
      : { speaker: hostBName, voice: hostBVoice };
  };

  // 1. Try JSON array extraction (either bare or inside markdown code fence)
  const jsonMatch = trimmed.match(/\[[\s\S]*\]/);
  if (jsonMatch) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(jsonMatch[0]);
    } catch {
      // Local LLMs sometimes emit unescaped LaTeX backslashes like "\pi" inside JSON strings;
      // escape any backslash not followed by a valid JSON escape token and retry.
      try {
        const repaired = jsonMatch[0].replace(/\\(?!["\\/bfnrtu])/g, "\\\\");
        parsed = JSON.parse(repaired);
      } catch {
        parsed = null;
      }
    }
    if (Array.isArray(parsed)) {
      const turns: AudioOverviewTurn[] = [];
      for (let i = 0; i < parsed.length; i++) {
        const entry = parsed[i];
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Record<string, unknown>;
        const rawLine = String(rec.text || rec.line || rec.content || "").trim();
        const cleaned = sanitizeSpokenPodcastTurn(rawLine);
        if (!cleaned || cleaned.length < 4) continue;
        const who = mapSpeaker(String(rec.speaker || rec.host || ""), turns.length);
        const style =
          typeof rec.style === "string" && rec.style.trim()
            ? rec.style.trim().slice(0, 64)
            : undefined;
        turns.push({
          speaker: who.speaker,
          voice: who.voice,
          style,
          text: cleaned,
        });
      }
      if (turns.length >= 2) return turns;
    }
  }

  // 2. Fallback: parse "Alex: ..." / "**Alex:** ..." / "**Jordan (engaged):** ..." lines
  const lines = trimmed.split(/\r?\n/);
  const fallbackTurns: AudioOverviewTurn[] = [];
  const lineRe =
    /^\s*(?:\*\*)?([A-Za-z][A-Za-z0-9 _-]{0,22}?)(?:\*\*)?\s*(?:\(([^)]+)\))?(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.+)$/;
  for (const line of lines) {
    const m = line.match(lineRe);
    if (!m) continue;
    const cleaned = sanitizeSpokenPodcastTurn(m[3]);
    if (!cleaned || cleaned.length < 4) continue;
    const who = mapSpeaker(m[1], fallbackTurns.length);
    fallbackTurns.push({
      speaker: who.speaker,
      voice: who.voice,
      style: m[2]?.trim().slice(0, 64) || undefined,
      text: cleaned,
    });
  }

  return fallbackTurns;
}

/**
 * Builds an official Gemini 3.8 TTS Multi-Speaker Interactions API payload.
 */
export function buildGeminiMultiSpeakerBody(params: {
  turns: AudioOverviewTurn[];
  hostAName: string;
  hostAVoice: string;
  hostBName: string;
  hostBVoice: string;
  model?: string;
}): Record<string, unknown> {
  return {
    model: params.model || DEFAULT_PODCAST_TTS_MODEL,
    input: [
      {
        type: "user_input",
        content: params.turns.map((turn) => ({
          type: "text",
          text: turn.text,
          annotations: [
            {
              type: "speech_metadata",
              speaker: turn.speaker,
              ...(turn.style ? { style: turn.style } : {}),
            },
          ],
        })),
      },
    ],
    response_format: {
      type: "audio",
    },
    generation_config: {
      speech_config: {
        speakers: [
          { speaker: params.hostAName, voice: params.hostAVoice },
          { speaker: params.hostBName, voice: params.hostBVoice },
        ],
      },
    },
    store: false,
  };
}

/**
 * Splits dialogue turns into safe multi-speaker batches (~10 turns / ~3,200 chars each)
 * so long 5-minute podcasts stay crisp and never exceed TTS duration limits.
 */
export function chunkDialogueTurns(
  turns: AudioOverviewTurn[],
  maxTurnsPerBatch = 10,
  maxCharsPerBatch = 3000
): AudioOverviewTurn[][] {
  const batches: AudioOverviewTurn[][] = [];
  let current: AudioOverviewTurn[] = [];
  let charCount = 0;

  for (const turn of turns) {
    const len = turn.text.length;
    if (
      current.length > 0 &&
      (current.length >= maxTurnsPerBatch || charCount + len > maxCharsPerBatch)
    ) {
      batches.push(current);
      current = [];
      charCount = 0;
    }
    current.push(turn);
    charCount += len;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/**
 * Joins multiple WAV buffers (16-bit PCM mono) cleanly with a brief natural gap
 * and applies broadcast loudness leveling + soft peak limiting.
 */
export function stitchPodcastWavSegments(
  wavBuffers: Buffer[],
  gapMs = 140
): { wavBuffer: Buffer; durationSec: number } {
  const pcmParts: Buffer[] = [];
  let sampleRate = 24000;

  for (let i = 0; i < wavBuffers.length; i++) {
    const leveled = enhanceTtsWav(wavBuffers[i]).buffer;
    const extracted = extractPcmFromWav(leveled);
    if (i === 0) sampleRate = extracted.sampleRate;
    if (extracted.pcm.byteLength > 0) {
      if (pcmParts.length > 0 && gapMs > 0) {
        const gapSamples = Math.round((sampleRate * gapMs) / 1000);
        pcmParts.push(Buffer.alloc(gapSamples * 2));
      }
      pcmParts.push(extracted.pcm);
    }
  }

  const combinedPcm = Buffer.concat(pcmParts);
  const wavBuffer = convertPcmToWav(combinedPcm, `audio/L16;rate=${sampleRate}`);
  const durationSec = Number((combinedPcm.byteLength / 2 / sampleRate).toFixed(1));
  return { wavBuffer, durationSec };
}

interface MultiSpeakerInteractionShape {
  error?: { message?: string };
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      data?: string;
      mime_type?: string;
      mimeType?: string;
    }>;
  }>;
  outputs?: Array<{
    type?: string;
    data?: string;
    mime_type?: string;
    mimeType?: string;
  }>;
}

function extractWavFromMultiSpeakerResponse(data: MultiSpeakerInteractionShape): Buffer {
  let b64 = "";
  let mimeType = "audio/L16;rate=24000";

  for (const step of data.steps || []) {
    if (step.type && step.type !== "model_output") continue;
    for (const item of step.content || []) {
      if (item.type === "audio" && item.data) {
        b64 = item.data;
        mimeType = item.mime_type || item.mimeType || mimeType;
      }
    }
  }
  if (!b64) {
    for (const out of data.outputs || []) {
      if (out.type === "audio" && out.data) {
        b64 = out.data;
        mimeType = out.mime_type || out.mimeType || mimeType;
      }
    }
  }
  if (!b64) {
    throw new Error(data.error?.message || "Gemini multi-speaker TTS returned no audio.");
  }
  return convertPcmToWav(Buffer.from(b64, "base64"), mimeType);
}

export function formatPodcastScriptMarkdown(overview: SavedAudioOverview): string {
  const stylePreset =
    AUDIO_OVERVIEW_STYLES.find((s) => s.id === overview.style) || AUDIO_OVERVIEW_STYLES[0];
  const mins = Math.floor(overview.durationSec / 60);
  const secs = Math.round(overview.durationSec % 60);
  const durStr = `${mins}:${String(secs).padStart(2, "0")}`;
  const header = [
    `# ${overview.title} — Audio Overview Transcript`,
    "",
    `> **Style:** ${stylePreset.label} · **Hosts:** ${overview.hostAName} (${overview.hostAVoice}) & ${overview.hostBName} (${overview.hostBVoice}) · **Duration:** ${durStr} · **Scope:** ${overview.scopeLabel}`,
    "",
  ];
  if (overview.sourcesUsed.length > 0) {
    header.push(`**Sources & Notes Covered:** ${overview.sourcesUsed.join(", ")}`, "");
  }
  const body = overview.turns.map((t) => `**${t.speaker}:** ${t.text}`).join("\n\n");
  return `${header.join("\n")}${body}\n`;
}

export async function generateAudioOverview(params: {
  userId: string;
  workspaceId: string;
  notebookId: string | null;
  notebookName: string;
  selectedSourceIds?: string[];
  allNotebooks?: boolean;
  style?: AudioOverviewStyleId;
  length?: AudioOverviewLengthId;
  focusPrompt?: string;
  hostAName?: string;
  hostAVoice?: string;
  hostBName?: string;
  hostBVoice?: string;
  ttsModel?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<SavedAudioOverview> {
  const styleId: AudioOverviewStyleId = params.style || "deep_dive";
  const lengthId: AudioOverviewLengthId = params.length || "standard";
  const stylePreset =
    AUDIO_OVERVIEW_STYLES.find((s) => s.id === styleId) || AUDIO_OVERVIEW_STYLES[0];
  const lengthPreset =
    AUDIO_OVERVIEW_LENGTHS.find((l) => l.id === lengthId) || AUDIO_OVERVIEW_LENGTHS[1];

  const hostAName = (params.hostAName || "Alex").trim().slice(0, 24) || "Alex";
  const hostBName = (params.hostBName || "Jordan").trim().slice(0, 24) || "Jordan";
  const hostAVoice = (params.hostAVoice || "Fola").trim() || "Fola";
  const hostBVoice = (params.hostBVoice || "Puck").trim() || "Puck";

  const focus = (params.focusPrompt || "").trim();
  const retrievalQuery =
    focus ||
    `Summarize the most important concepts, formulas, lessons, and action items across ${params.notebookName}`;

  const retrieval = retrieveAuthorizedEvidence(retrievalQuery, {
    userId: params.userId,
    workspaceId: params.workspaceId,
    spaceId: params.allNotebooks ? undefined : params.notebookId,
    selectedSourceIds:
      params.allNotebooks || !params.selectedSourceIds?.length
        ? undefined
        : params.selectedSourceIds,
    allNotebooks: Boolean(params.allNotebooks),
    includeNotes: true,
    fallbackToSelectedChunks: true,
    limit: 12,
  });

  if (retrieval.passages.length === 0) {
    throw new Error(
      "No books or notes were found in this scope yet. Add a source or write a note first."
    );
  }

  const inventory = buildContextInventory({
    userId: params.userId,
    workspaceId: params.workspaceId,
    spaceId: params.allNotebooks ? undefined : params.notebookId,
    selectedSourceIds:
      params.allNotebooks || !params.selectedSourceIds?.length
        ? undefined
        : params.selectedSourceIds,
    allNotebooks: Boolean(params.allNotebooks),
    includeNotes: true,
  });

  const evidenceBlock = retrieval.passages
    .map((p, idx) => {
      const kind = p.sourceType === "note" ? "Personal Note" : "Book/Source";
      const loc = p.pageNumber ? ` (p. ${p.pageNumber})` : "";
      return `[${idx + 1}] (${kind}: ${p.sourceTitle}${loc}): ${p.content.slice(0, 950)}`;
    })
    .join("\n\n");

  const { baseUrl, modelId: scriptModel } = resolveActiveGemmaModel(params.workspaceId);
  const doFetch = params.fetchImpl || fetch;

  const systemPrompt = [
    "You are an expert podcast scriptwriter for Local Learners Club (a NotebookLM-style study & project companion).",
    `Write a lively, natural 2-host audio briefing between ${hostAName} and ${hostBName}.`,
    `Style: ${stylePreset.label} — ${stylePreset.tagline}.`,
    `${hostAName}: ${stylePreset.hostADirection}`,
    `${hostBName}: ${stylePreset.hostBDirection}`,
    "",
    "CRITICAL RULES:",
    `- Produce approximately ${lengthPreset.targetTurns} alternating conversational turns (each turn 1 to 3 concise, natural spoken sentences — no monologues).`,
    "- Ground every technical fact, formula, decision, or action item strictly in the provided Books and Personal Notes. Connect insights from the user's personal notes with their books when both appear.",
    "- Write purely for SPOKEN AUDIO: spell out math cleanly in plain words (e.g. 'X sub L equals two pi times frequency times inductance', NEVER raw LaTeX backslashes, NEVER Markdown bullets, NEVER citation tags like [1] or [EV-...]).",
    "- Start with an engaging hook introducing the topic immediately; end with a crisp, memorable takeaway.",
    "- Output ONLY a valid JSON array of objects, with no extra text before or after:",
    `  [{"speaker":"${hostAName}","style":"warm and upbeat","text":"..."},{"speaker":"${hostBName}","style":"curious and engaged","text":"..."}]`,
  ].join("\n");

  const userPrompt = [
    inventory.manifestText,
    "",
    focus ? `USER FOCUS REQUEST: ${focus}` : `TOPIC: Key concepts & takeaways from ${params.notebookName}`,
    "",
    "GROUNDED PASSAGES FROM BOOKS & PERSONAL NOTES:",
    evidenceBlock,
  ].join("\n");

  const scriptRes = await doFetch(`${baseUrl.replace(/\/$/, "")}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: params.signal,
    body: JSON.stringify({
      model: scriptModel,
      stream: false,
      think: false,
      options: {
        num_predict: 3200,
        temperature: 0.55,
      },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    }),
  });

  if (!scriptRes.ok) {
    const errText = await scriptRes.text().catch(() => "");
    throw new Error(
      `Local AI (${scriptModel}) could not draft the podcast script (HTTP ${scriptRes.status}): ${errText.slice(0, 180)}`
    );
  }

  const scriptJson = (await scriptRes.json()) as {
    message?: { content?: string; thinking?: string };
    response?: string;
  };
  const rawScript = (
    scriptJson.message?.content ||
    scriptJson.message?.thinking ||
    scriptJson.response ||
    ""
  ).trim();

  const turns = parsePodcastScriptTurns(
    rawScript,
    hostAName,
    hostAVoice,
    hostBName,
    hostBVoice
  );

  if (turns.length < 2) {
    throw new Error(
      `Local AI (${scriptModel}) did not produce a valid 2-host dialogue script. Try again or add a short focus topic.`
    );
  }

  // Synthesize multi-speaker audio (Gemini 3.8 TTS native multi-speaker if key is configured; local QwenTTS fallback otherwise)
  const creds = getGeminiTtsCredentials(params.workspaceId);
  let wavSegments: Buffer[] = [];
  let engine: SavedAudioOverview["engine"] = "gemini_multispeaker";
  let ttsModelUsed = (params.ttsModel || DEFAULT_PODCAST_TTS_MODEL).trim();

  if (creds.apiKey) {
    const batches = chunkDialogueTurns(turns, 10, 3000);
    for (const batch of batches) {
      const payload = buildGeminiMultiSpeakerBody({
        turns: batch,
        hostAName,
        hostAVoice,
        hostBName,
        hostBVoice,
        model: ttsModelUsed,
      });
      const ttsRes = await doFetch(`${GEMINI_API_BASE}/interactions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Api-Revision": GEMINI_INTERACTIONS_REVISION,
          "x-goog-api-key": creds.apiKey,
        },
        signal: params.signal,
        body: JSON.stringify(payload),
      });
      if (!ttsRes.ok) {
        const errJson = (await ttsRes.json().catch(() => null)) as {
          error?: { message?: string };
          message?: string;
        } | null;
        const detail = errJson?.error?.message || errJson?.message || `HTTP ${ttsRes.status}`;
        throw new Error(`Gemini multi-speaker TTS error: ${detail}`);
      }
      const ttsData = (await ttsRes.json()) as MultiSpeakerInteractionShape;
      wavSegments.push(extractWavFromMultiSpeakerResponse(ttsData));
    }
  } else {
    // 100% offline local QwenTTS 2-voice fallback
    engine = "local_qwen";
    ttsModelUsed = "Qwen3-TTS (Local Offline)";
    for (const turn of turns) {
      const localVoice = turn.speaker === hostAName ? "Ryan" : "Aiden";
      const out = await synthesizeWithQwenTts({
        text: turn.text,
        voice: localVoice,
        signal: params.signal,
      });
      wavSegments.push(out.audio);
    }
  }

  const { wavBuffer, durationSec } = stitchPodcastWavSegments(wavSegments, 140);
  const overviewId = uid("aov");
  const dir = getAudioOverviewsDir(params.userId);
  fs.writeFileSync(path.join(dir, `${overviewId}.wav`), wavBuffer);

  const sourcesUsed = Array.from(
    new Set(retrieval.passages.map((p) => p.sourceTitle).filter(Boolean))
  ).slice(0, 12);

  const title = focus
    ? focus.slice(0, 82)
    : `${params.allNotebooks ? "All Books & Notes" : params.notebookName} — ${stylePreset.label}`;

  const saved: SavedAudioOverview = {
    id: overviewId,
    title,
    notebookId: params.allNotebooks ? null : params.notebookId,
    notebookName: params.allNotebooks ? "All Books & Notes" : params.notebookName,
    scopeLabel: retrieval.scopeLabel,
    style: styleId,
    length: lengthId,
    hostAName,
    hostAVoice: engine === "local_qwen" ? "Ryan (Local)" : hostAVoice,
    hostBName,
    hostBVoice: engine === "local_qwen" ? "Aiden (Local)" : hostBVoice,
    engine,
    model: ttsModelUsed,
    scriptModel,
    durationSec,
    audioUrl: `/api/audio-overview/file?id=${overviewId}`,
    sourcesUsed,
    turns,
    createdAt: nowIso(),
  };

  fs.writeFileSync(
    path.join(dir, `${overviewId}.json`),
    JSON.stringify(saved, null, 2),
    "utf8"
  );

  return saved;
}
