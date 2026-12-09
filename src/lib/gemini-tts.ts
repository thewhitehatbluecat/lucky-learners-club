import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDb, nowIso, uid } from "./db.ts";
import { cleanTextForTts } from "./read-aloud.ts";
import { decryptSecret, encryptSecret } from "./security.ts";

export interface GeminiVoiceOption {
  id: string;
  label: string;
  style: string;
}

export const GEMINI_TTS_MODELS = [
  {
    id: "gemini-3.8-flash-lite-tts",
    label: "Gemini 3.8 Flash-Lite TTS (Fast & Cost-Efficient)",
  },
  {
    id: "gemini-3.8-flash-tts",
    label: "Gemini 3.8 Flash TTS (Studio Expressive)",
  },
] as const;

/**
 * Default to gemini-3.8-flash-lite-tts for low-latency book/note reading and 33% lower
 * audio output token cost ($6/1M vs $9/1M audio tokens) with the same voice catalog.
 */
export const DEFAULT_GEMINI_TTS_MODEL = "gemini-3.8-flash-lite-tts";
export const DEFAULT_GEMINI_TTS_VOICE = "Fola";

export const GEMINI_TTS_VOICES: readonly GeminiVoiceOption[] = Object.freeze([
  { id: "Fola", label: "Fola", style: "Warm & Natural" },
  { id: "Kore", label: "Kore", style: "Firm" },
  { id: "Zephyr", label: "Zephyr", style: "Bright" },
  { id: "Puck", label: "Puck", style: "Upbeat" },
  { id: "Charon", label: "Charon", style: "Informative" },
  { id: "Aoede", label: "Aoede", style: "Breezy" },
  { id: "Callirrhoe", label: "Callirrhoe", style: "Easy-going" },
  { id: "Iapetus", label: "Iapetus", style: "Clear" },
  { id: "Orus", label: "Orus", style: "Firm" },
  { id: "Leda", label: "Leda", style: "Youthful" },
  { id: "Fenrir", label: "Fenrir", style: "Excitable" },
  { id: "Autonoe", label: "Autonoe", style: "Bright" },
  { id: "Enceladus", label: "Enceladus", style: "Breathy" },
]);

const GEMINI_PROVIDER_KEY = "gemini_tts";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_INTERACTIONS_REVISION = "2026-05-20";
const MAX_GEMINI_INPUT_CHARS = 24000;

export function isValidGeminiTtsModel(model: string): boolean {
  return GEMINI_TTS_MODELS.some((m) => m.id === model);
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/**
 * Clean Markdown, PDF ligatures, broken line-wrap hyphenations, citation tags,
 * ALL-CAPS screaming headers, and stray angle/pipe tokens that Gemini 3.8 TTS
 * would otherwise interpret as vocal tags (`<...>`) or multi-speaker backchannels (`|...|`).
 * Returns a clean verbatim transcript without legacy `## Transcript:` prompt prefixes.
 */
export function prepareTextForGeminiTts(raw: string): string {
  const cleaned = cleanTextForTts(raw);
  if (!cleaned) return "";

  const sanitized = cleaned
    // Prevent code/HTML brackets or shell pipes in technical PDFs from triggering vocal tags/backchannels
    .replace(/[<>]/g, " ")
    .replace(/\|+/g, ", ")
    .replace(/[ \t]+/g, " ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (!sanitized) return "";
  const clipped =
    sanitized.length > MAX_GEMINI_INPUT_CHARS
      ? sanitized.slice(0, MAX_GEMINI_INPUT_CHARS).trimEnd()
      : sanitized;

  if (/[.!?。！？]$/.test(clipped)) return clipped;
  if (/[,;:—–-]$/.test(clipped)) return `${clipped.slice(0, -1).trimEnd()}.`;
  return `${clipped}.`;
}

/**
 * Parses bits per sample and sample rate from a Gemini audio MIME type
 * such as "audio/L16;rate=24000" (matching Google AI Studio's helper).
 */
export function parseAudioMimeType(mimeType: string): {
  bitsPerSample: number;
  rate: number;
} {
  let bitsPerSample = 16;
  let rate = 24000;

  for (const rawPart of String(mimeType || "").split(";")) {
    const param = rawPart.trim();
    if (param.toLowerCase().startsWith("rate=")) {
      const parsed = Number.parseInt(param.slice(5), 10);
      if (Number.isFinite(parsed) && parsed > 0) rate = parsed;
    } else if (param.toLowerCase().startsWith("audio/l")) {
      const parsed = Number.parseInt(param.slice(7), 10);
      if (Number.isFinite(parsed) && parsed > 0) bitsPerSample = parsed;
    }
  }

  return { bitsPerSample, rate };
}

/**
 * Wraps raw PCM audio bytes from Gemini TTS in a standard RIFF/WAVE header.
 * If the buffer already starts with "RIFF"..."WAVE" (default unary output on Gemini 3.8 TTS),
 * returns it unchanged without copying.
 */
export function convertPcmToWav(audioData: Buffer, mimeType: string): Buffer {
  if (
    audioData.length >= 12 &&
    audioData.subarray(0, 4).toString("ascii") === "RIFF" &&
    audioData.subarray(8, 12).toString("ascii") === "WAVE"
  ) {
    return audioData;
  }

  const { bitsPerSample, rate } = parseAudioMimeType(mimeType);
  const numChannels = 1;
  const dataSize = audioData.length;
  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = rate * blockAlign;
  const chunkSize = 36 + dataSize;

  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(chunkSize, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // Subchunk1Size (16 for PCM)
  header.writeUInt16LE(1, 20); // AudioFormat (1 for PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, audioData]);
}

/**
 * Extracts raw 16-bit PCM payload and sample rate from a WAV buffer (or returns raw PCM as-is).
 */
export function extractPcmFromWav(wavOrPcm: Buffer): { pcm: Buffer; sampleRate: number } {
  if (
    wavOrPcm.length < 44 ||
    wavOrPcm.subarray(0, 4).toString("ascii") !== "RIFF" ||
    wavOrPcm.subarray(8, 12).toString("ascii") !== "WAVE"
  ) {
    return { pcm: wavOrPcm, sampleRate: 24000 };
  }

  let offset = 12;
  let sampleRate = 24000;
  while (offset + 8 <= wavOrPcm.length) {
    const chunkId = wavOrPcm.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = wavOrPcm.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    if (chunkId === "fmt " && bodyStart + 8 <= wavOrPcm.length) {
      sampleRate = Math.max(8000, wavOrPcm.readUInt32LE(bodyStart + 4));
    } else if (chunkId === "data") {
      const end = Math.min(wavOrPcm.length, bodyStart + chunkSize);
      return { pcm: wavOrPcm.subarray(bodyStart, end), sampleRate };
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  return { pcm: wavOrPcm.subarray(44), sampleRate };
}

/* -------------------------------------------------------------------------- */
/* Two-Tier Audio Cache (RAM LRU + Persistent Disk) + In-Flight Deduplication */
/* -------------------------------------------------------------------------- */

interface GeminiCacheState {
  memCache: Map<string, Buffer>;
  memBytes: number;
  inflight: Map<
    string,
    {
      promise: Promise<{ audio: Buffer; contentType: string; backend: string }>;
      waiters: number;
      abortCtrl: AbortController;
    }
  >;
  pruneScheduled: boolean;
}

const MAX_MEM_CACHE_ENTRIES = 48;
const MAX_MEM_CACHE_BYTES = 96 * 1024 * 1024; // 96 MB
const MAX_DISK_CACHE_FILES = 180;
const MAX_DISK_CACHE_BYTES = 240 * 1024 * 1024; // 240 MB

const globalForGeminiTts = globalThis as typeof globalThis & {
  __llcGeminiTtsCacheV2?: GeminiCacheState;
};

const cacheState: GeminiCacheState =
  globalForGeminiTts.__llcGeminiTtsCacheV2 ||
  (globalForGeminiTts.__llcGeminiTtsCacheV2 = {
    memCache: new Map(),
    memBytes: 0,
    inflight: new Map(),
    pruneScheduled: false,
  });

function getDiskCacheDir(): string {
  const custom = (process.env.GEMINI_TTS_CACHE_DIR || "").trim();
  if (custom) return path.resolve(custom);
  return path.join(process.cwd(), "data", "tts-cache");
}

export function buildGeminiTtsCacheKey(
  model: string,
  voiceName: string,
  preparedText: string
): string {
  return crypto
    .createHash("sha256")
    .update(`gemini-tts-v2|${model}|${voiceName}|${preparedText}`)
    .digest("hex");
}

function putMemCache(key: string, wav: Buffer): void {
  const prev = cacheState.memCache.get(key);
  if (prev) {
    cacheState.memBytes -= prev.byteLength;
    cacheState.memCache.delete(key);
  }
  if (wav.byteLength > MAX_MEM_CACHE_BYTES * 0.5) return;

  cacheState.memCache.set(key, wav);
  cacheState.memBytes += wav.byteLength;

  while (
    cacheState.memCache.size > MAX_MEM_CACHE_ENTRIES ||
    cacheState.memBytes > MAX_MEM_CACHE_BYTES
  ) {
    const oldestKey = cacheState.memCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestBuf = cacheState.memCache.get(oldestKey);
    cacheState.memCache.delete(oldestKey);
    if (oldestBuf) cacheState.memBytes -= oldestBuf.byteLength;
  }
}

export function readCachedGeminiTtsWav(key: string): Buffer | null {
  const memHit = cacheState.memCache.get(key);
  if (memHit) {
    putMemCache(key, memHit);
    return memHit;
  }

  try {
    const filePath = path.join(getDiskCacheDir(), `${key}.wav`);
    if (!fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    if (
      buf.length > 44 &&
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WAVE"
    ) {
      const now = new Date();
      try {
        fs.utimesSync(filePath, now, now);
      } catch {
        // ignore utimes errors on read-only mounts
      }
      putMemCache(key, buf);
      return buf;
    }
  } catch {
    // ignore disk cache read errors
  }
  return null;
}

function scheduleDiskCachePrune(dir: string): void {
  if (cacheState.pruneScheduled) return;
  cacheState.pruneScheduled = true;
  setTimeout(() => {
    cacheState.pruneScheduled = false;
    try {
      if (!fs.existsSync(dir)) return;
      const entries = fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".wav"))
        .map((name) => {
          const full = path.join(dir, name);
          const stat = fs.statSync(full);
          return { full, size: stat.size, mtimeMs: stat.mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      let totalBytes = 0;
      for (let i = 0; i < entries.length; i++) {
        totalBytes += entries[i].size;
        if (i >= MAX_DISK_CACHE_FILES || totalBytes > MAX_DISK_CACHE_BYTES) {
          try {
            fs.unlinkSync(entries[i].full);
          } catch {
            // ignore concurrent delete
          }
        }
      }
    } catch {
      // ignore background prune errors
    }
  }, 50).unref?.();
}

export function writeCachedGeminiTtsWav(key: string, wav: Buffer): void {
  if (wav.length <= 44) return;
  putMemCache(key, wav);

  try {
    const dir = getDiskCacheDir();
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, `${key}.wav`);
    const tmp = path.join(dir, `${key}.tmp.${process.pid}.${Date.now()}`);
    fs.writeFileSync(tmp, wav);
    fs.renameSync(tmp, target);
    scheduleDiskCachePrune(dir);
  } catch {
    // ignore disk persistence failures
  }
}

/* -------------------------------------------------------------------------- */
/* Usage accounting: what actually reached Google vs. what the cache served    */
/* -------------------------------------------------------------------------- */

export interface GeminiTtsUsage {
  since: string;
  generatedRequests: number;
  generatedChars: number;
  generatedAudioSeconds: number;
  cachedRequests: number;
  cachedChars: number;
  cachedAudioSeconds: number;
}

const globalForGeminiUsage = globalThis as typeof globalThis & {
  __llcGeminiTtsUsageV1?: GeminiTtsUsage;
};

const usageState: GeminiTtsUsage =
  globalForGeminiUsage.__llcGeminiTtsUsageV1 ||
  (globalForGeminiUsage.__llcGeminiTtsUsageV1 = {
    since: new Date().toISOString(),
    generatedRequests: 0,
    generatedChars: 0,
    generatedAudioSeconds: 0,
    cachedRequests: 0,
    cachedChars: 0,
    cachedAudioSeconds: 0,
  });

function wavSeconds(wav: Buffer): number {
  const { pcm, sampleRate } = extractPcmFromWav(wav);
  return pcm.length / 2 / Math.max(8000, sampleRate);
}

function recordGeminiUsage(params: {
  kind: "generated" | "cached";
  mode: "stream" | "unary";
  chars: number;
  audioSeconds?: number;
  model: string;
  voice: string;
  countRequest?: boolean;
}): void {
  const audio = Math.max(0, params.audioSeconds || 0);
  if (params.kind === "generated") {
    if (params.countRequest !== false) {
      usageState.generatedRequests += 1;
      usageState.generatedChars += params.chars;
    }
    usageState.generatedAudioSeconds += audio;
  } else {
    usageState.cachedRequests += 1;
    usageState.cachedChars += params.chars;
    usageState.cachedAudioSeconds += audio;
  }
  console.info(
    `[gemini-tts] ${params.kind === "cached" ? "cache hit ($0)" : "Gemini API"} ${params.mode}: ` +
      `${params.chars} chars${audio > 0 ? `, ${audio.toFixed(1)}s audio` : ""} · ${params.model} · ${params.voice}`
  );
}

/** Running totals since the server started (exposed on GET /api/tts as `geminiUsage`). */
export function getGeminiTtsUsage(): GeminiTtsUsage {
  return {
    ...usageState,
    generatedAudioSeconds: Math.round(usageState.generatedAudioSeconds * 10) / 10,
    cachedAudioSeconds: Math.round(usageState.cachedAudioSeconds * 10) / 10,
  };
}

/* -------------------------------------------------------------------------- */
/* Workspace Credentials & Settings                                           */
/* -------------------------------------------------------------------------- */

export interface GeminiTtsStatus {
  configured: boolean;
  source: "saved" | "env" | "none";
  model: string;
  maskedKey: string | null;
  lastTestStatus: string;
  lastTestMessage: string | null;
  voices: readonly GeminiVoiceOption[];
  models: typeof GEMINI_TTS_MODELS;
}

function hasExplicitModelFlag(capabilitiesJson: string | null | undefined): boolean {
  if (!capabilitiesJson) return false;
  try {
    const parsed = JSON.parse(capabilitiesJson) as { modelExplicit?: boolean };
    return parsed?.modelExplicit === true;
  } catch {
    return false;
  }
}

export function getGeminiTtsCredentials(workspaceId: string): {
  apiKey: string | null;
  source: "saved" | "env" | "none";
  model: string;
  maskedKey: string | null;
  lastTestStatus: string;
  lastTestMessage: string | null;
} {
  try {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT encrypted_api_key, masked_key, default_model, last_test_status, last_test_message, capabilities_json
         FROM provider_connections
         WHERE workspace_id = ? AND provider_key = ? LIMIT 1`
      )
      .get(workspaceId, GEMINI_PROVIDER_KEY) as
      | {
          encrypted_api_key: string | null;
          masked_key: string | null;
          default_model: string | null;
          last_test_status: string | null;
          last_test_message: string | null;
          capabilities_json: string | null;
        }
      | undefined;

    const savedKey = row?.encrypted_api_key ? decryptSecret(row.encrypted_api_key).trim() : "";
    // Rows created before Flash-Lite became the cost-efficient default did not set modelExplicit;
    // upgrade those automatically while honoring any explicit user model selection.
    const model =
      row?.default_model &&
      isValidGeminiTtsModel(row.default_model) &&
      hasExplicitModelFlag(row.capabilities_json)
        ? row.default_model
        : DEFAULT_GEMINI_TTS_MODEL;

    if (savedKey) {
      return {
        apiKey: savedKey,
        source: "saved",
        model,
        maskedKey: row?.masked_key || maskApiKey(savedKey),
        lastTestStatus: row?.last_test_status || "unverified",
        lastTestMessage: row?.last_test_message || null,
      };
    }

    const envKey = (process.env.GEMINI_API_KEY || "").trim();
    if (envKey) {
      return {
        apiKey: envKey,
        source: "env",
        model,
        maskedKey: maskApiKey(envKey),
        lastTestStatus: row?.last_test_status || "unverified",
        lastTestMessage: row?.last_test_message || null,
      };
    }

    return {
      apiKey: null,
      source: "none",
      model,
      maskedKey: null,
      lastTestStatus: "unverified",
      lastTestMessage: null,
    };
  } catch {
    const envKey = (process.env.GEMINI_API_KEY || "").trim();
    return {
      apiKey: envKey || null,
      source: envKey ? "env" : "none",
      model: DEFAULT_GEMINI_TTS_MODEL,
      maskedKey: envKey ? maskApiKey(envKey) : null,
      lastTestStatus: "unverified",
      lastTestMessage: null,
    };
  }
}

export function getGeminiTtsStatus(workspaceId: string): GeminiTtsStatus {
  const creds = getGeminiTtsCredentials(workspaceId);
  return {
    configured: Boolean(creds.apiKey),
    source: creds.source,
    model: creds.model,
    maskedKey: creds.maskedKey,
    lastTestStatus: creds.lastTestStatus,
    lastTestMessage: creds.lastTestMessage,
    voices: GEMINI_TTS_VOICES,
    models: GEMINI_TTS_MODELS,
  };
}

export function saveGeminiTtsSettings(params: {
  workspaceId: string;
  userId: string;
  apiKey?: string | null;
  model?: string;
  testStatus?: string;
  testMessage?: string | null;
}): GeminiTtsStatus {
  const db = getDb();
  const now = nowIso();
  const existing = db
    .prepare(
      `SELECT id, encrypted_api_key, masked_key, default_model, last_test_status, last_test_message, capabilities_json
       FROM provider_connections WHERE workspace_id = ? AND provider_key = ? LIMIT 1`
    )
    .get(params.workspaceId, GEMINI_PROVIDER_KEY) as
    | {
        id: string;
        encrypted_api_key: string | null;
        masked_key: string | null;
        default_model: string;
        last_test_status: string;
        last_test_message: string | null;
        capabilities_json: string | null;
      }
    | undefined;

  const explicitModelProvided = Boolean(params.model && isValidGeminiTtsModel(params.model));
  const nextModel = explicitModelProvided
    ? params.model!
    : existing?.default_model &&
      isValidGeminiTtsModel(existing.default_model) &&
      hasExplicitModelFlag(existing.capabilities_json)
    ? existing.default_model
    : DEFAULT_GEMINI_TTS_MODEL;

  const nextCapabilities = JSON.stringify({
    tts: true,
    modelExplicit: explicitModelProvided || hasExplicitModelFlag(existing?.capabilities_json),
  });

  let nextEncrypted = existing?.encrypted_api_key ?? null;
  let nextMasked = existing?.masked_key ?? null;
  if (params.apiKey !== undefined) {
    const clean = (params.apiKey || "").trim();
    if (clean) {
      nextEncrypted = encryptSecret(clean);
      nextMasked = maskApiKey(clean);
    } else {
      nextEncrypted = null;
      nextMasked = null;
    }
  }

  const nextTestStatus = params.testStatus ?? existing?.last_test_status ?? "unverified";
  const nextTestMessage =
    params.testMessage !== undefined ? params.testMessage : existing?.last_test_message ?? null;

  if (existing) {
    db.prepare(
      `UPDATE provider_connections
       SET encrypted_api_key = ?, masked_key = ?, default_model = ?,
           last_test_status = ?, last_test_message = ?, capabilities_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextEncrypted,
      nextMasked,
      nextModel,
      nextTestStatus,
      nextTestMessage,
      nextCapabilities,
      now,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO provider_connections (
        id, workspace_id, user_id, provider_key, display_name, base_url,
        encrypted_api_key, masked_key, default_model, enabled,
        consent_acknowledged, allow_fallback, last_test_status, last_test_message,
        capabilities_json, updated_at
      ) VALUES (?, ?, ?, ?, 'Google AI Studio (Gemini TTS)', ?, ?, ?, ?, 1, 1, 0, ?, ?, ?, ?)`
    ).run(
      uid("prov"),
      params.workspaceId,
      params.userId,
      GEMINI_PROVIDER_KEY,
      GEMINI_API_BASE,
      nextEncrypted,
      nextMasked,
      nextModel,
      nextTestStatus,
      nextTestMessage,
      nextCapabilities,
      now
    );
  }

  return getGeminiTtsStatus(params.workspaceId);
}

/* -------------------------------------------------------------------------- */
/* Gemini 3.8 TTS Interactions API (Unary + Real-Time SSE Audio Streaming)    */
/* -------------------------------------------------------------------------- */

export function buildGeminiTtsInteractionBody(params: {
  model: string;
  voiceName: string;
  preparedText: string;
  stream?: boolean;
}): Record<string, unknown> {
  return {
    model: params.model,
    input: [
      {
        type: "user_input",
        content: [
          {
            type: "text",
            text: params.preparedText,
          },
        ],
      },
    ],
    response_format: {
      type: "audio",
    },
    generation_config: {
      speech_config: [
        {
          voice: params.voiceName,
        },
      ],
    },
    store: false,
    ...(params.stream ? { stream: true } : {}),
  };
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function fetchGeminiInteractionsWithRetry(params: {
  apiKey: string;
  body: Record<string, unknown>;
  stream?: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<Response> {
  const doFetch = params.fetchImpl || fetch;
  const url = `${GEMINI_API_BASE}/interactions`;
  const requestBody = JSON.stringify(params.body);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Api-Revision": GEMINI_INTERACTIONS_REVISION,
    "x-goog-api-key": params.apiKey,
    ...(params.stream ? { Accept: "text/event-stream" } : {}),
  };

  let res: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    res = await doFetch(url, {
      method: "POST",
      headers,
      signal: params.signal,
      body: requestBody,
    });
    if (res.status !== 429 || attempt === 1) break;
    const retryHeader = Number(res.headers.get("retry-after"));
    const delayMs =
      Number.isFinite(retryHeader) && retryHeader > 0
        ? Math.min(5000, retryHeader * 1000)
        : 2200;
    await abortableDelay(delayMs, params.signal);
  }

  if (!res || !res.ok) {
    if (res?.status === 429) {
      throw new Error(
        "Google AI Studio rate limit reached. Wait a few seconds and click Listen again."
      );
    }
    const errJson = (await res?.json().catch(() => null)) as {
      error?: { message?: string; status?: string };
      message?: string;
    } | null;
    const detail =
      errJson?.error?.message || errJson?.message || `HTTP ${res?.status ?? 502}`;
    throw new Error(`Google AI Studio TTS error: ${detail}`);
  }

  return res;
}

interface InteractionResponseShape {
  status?: string;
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
  candidates?: Array<{
    content?: {
      parts?: Array<{
        inlineData?: { data?: string; mimeType?: string };
        inline_data?: { data?: string; mime_type?: string };
      }>;
    };
  }>;
}

function extractAudioFromInteractionResponse(data: InteractionResponseShape): {
  audio: Buffer;
  mimeType: string;
} {
  const chunks: Buffer[] = [];
  let mimeType = "audio/wav";

  if (Array.isArray(data.steps)) {
    for (const step of data.steps) {
      if (!Array.isArray(step.content)) continue;
      for (const item of step.content) {
        if ((item.type === "audio" || !item.type) && item.data) {
          chunks.push(Buffer.from(item.data, "base64"));
          const mt = item.mime_type || item.mimeType;
          if (mt) mimeType = mt;
        }
      }
    }
  }

  if (chunks.length === 0 && Array.isArray(data.candidates)) {
    mimeType = "audio/L16;rate=24000";
    for (const cand of data.candidates) {
      for (const part of cand.content?.parts || []) {
        const inline = part.inlineData || part.inline_data;
        if (inline?.data) {
          chunks.push(Buffer.from(inline.data, "base64"));
          const mt =
            ("mimeType" in inline ? inline.mimeType : undefined) ||
            ("mime_type" in inline ? inline.mime_type : undefined);
          if (mt) mimeType = mt;
        }
      }
    }
  }

  if (chunks.length === 0) {
    const errMsg = data.error?.message;
    throw new Error(
      errMsg
        ? `Google AI Studio TTS error: ${errMsg}`
        : "Google AI Studio TTS returned no audio data."
    );
  }

  return { audio: Buffer.concat(chunks), mimeType };
}

/**
 * Unary Gemini 3.8 TTS synthesis with two-tier caching (RAM + disk) and
 * ref-counted in-flight deduplication so prefetches and active plays never double-bill.
 */
export async function synthesizeWithGeminiTts(params: {
  text: string;
  voice?: string;
  model?: string;
  apiKey: string;
  signal?: AbortSignal;
  skipCache?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ audio: Buffer; contentType: string; backend: string }> {
  const preparedText = prepareTextForGeminiTts(params.text);
  if (!preparedText) {
    throw new Error("Text is required for Gemini TTS.");
  }
  const voiceName =
    (params.voice || DEFAULT_GEMINI_TTS_VOICE).trim() || DEFAULT_GEMINI_TTS_VOICE;
  const model =
    params.model && isValidGeminiTtsModel(params.model)
      ? params.model
      : DEFAULT_GEMINI_TTS_MODEL;

  const cacheKey = buildGeminiTtsCacheKey(model, voiceName, preparedText);

  if (!params.skipCache) {
    const cached = readCachedGeminiTtsWav(cacheKey);
    if (cached) {
      recordGeminiUsage({
        kind: "cached",
        mode: "unary",
        chars: preparedText.length,
        audioSeconds: wavSeconds(cached),
        model,
        voice: voiceName,
      });
      return {
        audio: cached,
        contentType: "audio/wav",
        backend: `gemini-cache:${model}`,
      };
    }
  }

  if (params.signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  // Coalesce identical concurrent requests (e.g. prefetch promoted to active playback)
  let entry = !params.skipCache ? cacheState.inflight.get(cacheKey) : undefined;
  if (!entry) {
    const abortCtrl = new AbortController();
    const runPromise = (async () => {
      const body = buildGeminiTtsInteractionBody({
        model,
        voiceName,
        preparedText,
        stream: false,
      });
      const res = await fetchGeminiInteractionsWithRetry({
        apiKey: params.apiKey,
        body,
        stream: false,
        signal: abortCtrl.signal,
        fetchImpl: params.fetchImpl,
      });
      const data = (await res.json()) as InteractionResponseShape;
      const extracted = extractAudioFromInteractionResponse(data);
      const wavAudio = convertPcmToWav(extracted.audio, extracted.mimeType);
      recordGeminiUsage({
        kind: "generated",
        mode: "unary",
        chars: preparedText.length,
        audioSeconds: wavSeconds(wavAudio),
        model,
        voice: voiceName,
      });
      if (!params.skipCache) {
        writeCachedGeminiTtsWav(cacheKey, wavAudio);
      }
      return {
        audio: wavAudio,
        contentType: "audio/wav",
        backend: `gemini:${model}`,
      };
    })();

    entry = { promise: runPromise, waiters: 0, abortCtrl };
    if (!params.skipCache) {
      cacheState.inflight.set(cacheKey, entry);
      runPromise
        .finally(() => {
          if (cacheState.inflight.get(cacheKey) === entry) {
            cacheState.inflight.delete(cacheKey);
          }
        })
        .catch(() => {});
    }
  }

  entry.waiters += 1;
  const currentEntry = entry;

  if (!params.signal) {
    try {
      return await currentEntry.promise;
    } finally {
      currentEntry.waiters = Math.max(0, currentEntry.waiters - 1);
    }
  }

  return new Promise<{ audio: Buffer; contentType: string; backend: string }>(
    (resolve, reject) => {
      let settled = false;
      const onCallerAbort = () => {
        if (settled) return;
        settled = true;
        currentEntry.waiters = Math.max(0, currentEntry.waiters - 1);
        if (currentEntry.waiters === 0) {
          currentEntry.abortCtrl.abort();
        }
        reject(new DOMException("Aborted", "AbortError"));
      };

      if (params.signal!.aborted) {
        onCallerAbort();
        return;
      }
      params.signal!.addEventListener("abort", onCallerAbort, { once: true });

      currentEntry.promise.then(
        (val) => {
          if (settled) return;
          settled = true;
          params.signal!.removeEventListener("abort", onCallerAbort);
          currentEntry.waiters = Math.max(0, currentEntry.waiters - 1);
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          params.signal!.removeEventListener("abort", onCallerAbort);
          currentEntry.waiters = Math.max(0, currentEntry.waiters - 1);
          reject(err);
        }
      );
    }
  );
}

interface InteractionSseEvent {
  event_type?: string;
  delta?: {
    type?: string;
    data?: string;
    mime_type?: string;
  };
  interaction?: {
    status?: string;
    error?: { message?: string };
  };
  error?: { message?: string };
}

/**
 * Parses an Interactions API SSE stream (`stream: true`) into 16-bit PCM byte chunks,
 * yielding audio immediately as `step.delta` frames arrive and caching the full WAV on completion.
 */
export function createGeminiPcmStreamFromSse(params: {
  sseBody: ReadableStream<Uint8Array>;
  onCompletePcm?: (pcm: Buffer, sampleRate: number) => void;
  signal?: AbortSignal;
}): ReadableStream<Uint8Array> {
  const reader = params.sseBody.getReader();
  const decoder = new TextDecoder();
  let lineBuffer = "";
  let carryByte: number | null = null;
  let chunkCount = 0;
  let detectedRate = 24000;
  let completedCleanly = false;
  const collectedPcm: Buffer[] = [];

  const emitAlignedPcm = (
    rawChunk: Buffer,
    controller: ReadableStreamDefaultController<Uint8Array>
  ) => {
    let payload = rawChunk;
    if (chunkCount === 0 && payload.length >= 44) {
      const stripped = extractPcmFromWav(payload);
      payload = stripped.pcm;
      detectedRate = stripped.sampleRate;
    }
    chunkCount += 1;
    if (payload.length === 0) return;

    let combined: Buffer;
    if (carryByte !== null) {
      combined = Buffer.allocUnsafe(payload.length + 1);
      combined[0] = carryByte;
      payload.copy(combined, 1);
      carryByte = null;
    } else {
      combined = payload;
    }

    let usable = combined.length;
    if (usable % 2 === 1) {
      carryByte = combined[usable - 1];
      usable -= 1;
    }
    if (usable < 2) return;

    const evenSlice = combined.subarray(0, usable);
    collectedPcm.push(Buffer.from(evenSlice));
    controller.enqueue(new Uint8Array(evenSlice.buffer, evenSlice.byteOffset, evenSlice.byteLength));
  };

  const processLine = (
    rawLine: string,
    controller: ReadableStreamDefaultController<Uint8Array>
  ) => {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith("data:")) return;
    const jsonStr = trimmed.slice(5).trim();
    if (!jsonStr || jsonStr === "[DONE]") {
      if (jsonStr === "[DONE]") completedCleanly = true;
      return;
    }

    let evt: InteractionSseEvent;
    try {
      evt = JSON.parse(jsonStr) as InteractionSseEvent;
    } catch {
      return;
    }

    if (evt.event_type === "error" || evt.interaction?.status === "failed") {
      const msg =
        evt.error?.message ||
        evt.interaction?.error?.message ||
        "Gemini TTS stream failed.";
      throw new Error(msg);
    }

    if (evt.event_type === "interaction.completed") {
      completedCleanly = true;
      return;
    }

    if (
      evt.event_type === "step.delta" &&
      evt.delta?.type === "audio" &&
      typeof evt.delta.data === "string" &&
      evt.delta.data.length > 0
    ) {
      if (evt.delta.mime_type) {
        detectedRate = parseAudioMimeType(evt.delta.mime_type).rate;
      }
      const decoded = Buffer.from(evt.delta.data, "base64");
      emitAlignedPcm(decoded, controller);
    }
  };

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (true) {
          if (params.signal?.aborted) {
            await reader.cancel().catch(() => {});
            controller.close();
            return;
          }
          const { done, value } = await reader.read();
          if (done) {
            lineBuffer += decoder.decode();
            if (lineBuffer.trim()) {
              for (const line of lineBuffer.split(/\r?\n/)) {
                processLine(line, controller);
              }
              lineBuffer = "";
            }
            if (completedCleanly && collectedPcm.length > 0 && !params.signal?.aborted) {
              params.onCompletePcm?.(Buffer.concat(collectedPcm), detectedRate);
            }
            controller.close();
            return;
          }

          lineBuffer += decoder.decode(value, { stream: true });
          const lines = lineBuffer.split(/\r?\n/);
          lineBuffer = lines.pop() ?? "";
          let enqueuedBefore = collectedPcm.length;
          for (const line of lines) {
            processLine(line, controller);
          }
          if (collectedPcm.length > enqueuedBefore) {
            return;
          }
        }
      } catch (err) {
        await reader.cancel().catch(() => {});
        controller.error(err);
      }
    },
    async cancel() {
      await reader.cancel().catch(() => {});
    },
  });
}

/**
 * Low-latency streaming Gemini 3.8 TTS via Interactions SSE (`stream: true`).
 * Emits headerless 24 kHz mono s16le PCM immediately (~0.6–1.0s time-to-first-audio
 * even on multi-page batches) and persists the completed WAV to RAM + disk cache.
 */
export async function streamSynthesizeWithGeminiTts(params: {
  text: string;
  voice?: string;
  model?: string;
  apiKey: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{
  stream: ReadableStream<Uint8Array>;
  sampleRate: number;
  backend: string;
}> {
  const preparedText = prepareTextForGeminiTts(params.text);
  if (!preparedText) {
    throw new Error("Text is required for Gemini TTS.");
  }
  const voiceName =
    (params.voice || DEFAULT_GEMINI_TTS_VOICE).trim() || DEFAULT_GEMINI_TTS_VOICE;
  const model =
    params.model && isValidGeminiTtsModel(params.model)
      ? params.model
      : DEFAULT_GEMINI_TTS_MODEL;

  const cacheKey = buildGeminiTtsCacheKey(model, voiceName, preparedText);
  const cachedWav = readCachedGeminiTtsWav(cacheKey);
  if (cachedWav) {
    const { pcm, sampleRate } = extractPcmFromWav(cachedWav);
    recordGeminiUsage({
      kind: "cached",
      mode: "stream",
      chars: preparedText.length,
      audioSeconds: pcm.length / 2 / Math.max(8000, sampleRate),
      model,
      voice: voiceName,
    });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
        controller.close();
      },
    });
    return {
      stream,
      sampleRate,
      backend: `gemini-cache:${model}`,
    };
  }

  const body = buildGeminiTtsInteractionBody({
    model,
    voiceName,
    preparedText,
    stream: true,
  });

  const res = await fetchGeminiInteractionsWithRetry({
    apiKey: params.apiKey,
    body,
    stream: true,
    signal: params.signal,
    fetchImpl: params.fetchImpl,
  });

  if (!res.body) {
    throw new Error("Google AI Studio TTS returned an empty stream.");
  }

  usageState.generatedRequests += 1;
  usageState.generatedChars += preparedText.length;
  const stream = createGeminiPcmStreamFromSse({
    sseBody: res.body,
    signal: params.signal,
    onCompletePcm: (fullPcm, rate) => {
      const wav = convertPcmToWav(fullPcm, `audio/L16;rate=${rate}`);
      writeCachedGeminiTtsWav(cacheKey, wav);
      recordGeminiUsage({
        kind: "generated",
        mode: "stream",
        chars: preparedText.length,
        audioSeconds: fullPcm.length / 2 / Math.max(8000, rate),
        model,
        voice: voiceName,
        countRequest: false,
      });
    },
  });

  return {
    stream,
    sampleRate: 24000,
    backend: `gemini-stream:${model}`,
  };
}
