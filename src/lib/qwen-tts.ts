import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { prepareSpokenTextForNeuralTts } from "./read-aloud.ts";
import {
  assessSpeechTakeQuality,
  decodeWavBuffer,
  encodeWavBuffer,
  enhanceTtsWav,
  StreamingVocalDsp,
} from "./wav-dsp.ts";

const execFileAsync = promisify(execFile);

export interface QwenVoiceOption {
  id: string;
  label: string;
  description: string;
}

export const QWEN_TTS_VOICES: readonly QwenVoiceOption[] = Object.freeze([
  { id: "Ryan", label: "Ryan (English)", description: "Clear, articulate English male voice" },
  { id: "Aiden", label: "Aiden (English)", description: "Natural, crisp English male voice" },
  { id: "Vivian", label: "Vivian (Chinese)", description: "Bright, crisp Chinese female voice" },
  { id: "Serena", label: "Serena (Chinese)", description: "Warm, calm Chinese female voice" },
  { id: "Dylan", label: "Dylan (Chinese)", description: "Conversational Beijing Chinese male voice" },
  { id: "Eric", label: "Eric (Chinese)", description: "Steady Sichuan Chinese male voice" },
  { id: "Uncle_Fu", label: "Uncle Fu (Chinese)", description: "Deep, resonant Chinese male voice" },
]);

export const DEFAULT_QWEN_VOICE = "Ryan";
export const DEFAULT_QWEN_TTS_URL = "http://127.0.0.1:8000";
export const DEFAULT_QWEN_TTS_MODEL = "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-bf16";
export const QWEN_STUDIO_INSTRUCT = "Clear, articulate, steady narrator.";
export const QWEN_STUDIO_INSTRUCT_ZH = "清晰、平稳、自然的播音员语气。";

// Tuned for Qwen3-TTS-12Hz-1.7B CustomVoice: preserves full 15-codebook RVQ acoustic detail
// (avoiding the muffled/grainy artifacts of over-low temperature) while staying steady and clear.
const QWEN_SAMPLING_PRIMARY = Object.freeze({
  temperature: 0.76,
  top_p: 0.95,
  top_k: 50,
  repetition_penalty: 1.05,
});

const QWEN_SAMPLING_RETRY = Object.freeze({
  temperature: 0.68,
  top_p: 0.92,
  top_k: 45,
  repetition_penalty: 1.06,
});

export function getQwenTtsConfig(): {
  serverUrl: string;
  model: string;
  envDir: string;
  cliBin: string;
  serverBin: string;
  cliAvailable: boolean;
  serverBinAvailable: boolean;
} {
  const serverUrl = (process.env.QWEN_TTS_URL || DEFAULT_QWEN_TTS_URL).replace(/\/$/, "");
  const model = (process.env.QWEN_TTS_MODEL || DEFAULT_QWEN_TTS_MODEL).trim();
  const envDir = process.env.QWEN_TTS_ENV
    ? path.resolve(process.env.QWEN_TTS_ENV)
    : path.join(os.homedir(), "qwen-tts-env");
  const cliBin = path.join(envDir, "bin", "mlx_audio.tts.generate");
  const serverBin = path.join(envDir, "bin", "mlx_audio.server");
  return {
    serverUrl,
    model,
    envDir,
    cliBin,
    serverBin,
    cliAvailable: fs.existsSync(cliBin),
    serverBinAvailable: fs.existsSync(serverBin),
  };
}

export function isValidQwenVoice(voice: string): boolean {
  return QWEN_TTS_VOICES.some((v) => v.id === voice);
}

/** Qwen3-TTS language hint: Chinese if the text contains CJK characters, otherwise English. */
export function detectQwenLanguage(text: string): "chinese" | "english" {
  return /[\u3400-\u9fff\uf900-\ufaff]/.test(text) ? "chinese" : "english";
}

function getInstructForLanguage(langCode: "chinese" | "english"): string {
  return langCode === "chinese" ? QWEN_STUDIO_INSTRUCT_ZH : QWEN_STUDIO_INSTRUCT;
}

/**
 * Estimate a tight but safe ceiling for 12.5Hz speech codec tokens so Qwen3-TTS
 * never clips short technical phrases or spirals into runaway generation if EOS is missed.
 */
export function estimateMaxSpeechTokens(cleanText: string): number {
  const trimmed = cleanText.trim();
  const digitBonus = (trimmed.match(/\d/g)?.length || 0) * 3;
  const acronymBonus = (trimmed.match(/\b[A-Z]{2,}\b/g)?.join("").length || 0) * 2;
  const cjkBonus = (trimmed.match(/[\u3400-\u9fff\uf900-\ufaff]/g)?.length || 0) * 2.5;
  const effectiveUnits = trimmed.length + digitBonus + acronymBonus + cjkBonus;
  return Math.min(600, Math.max(56, Math.ceil(effectiveUnits * 1.85) + 40));
}

/* ------------------------------------------------------------------ */
/* Persistent server + serialized priority GPU queue + LRU WAV cache  */
/* ------------------------------------------------------------------ */

interface QueuedSynthJob<T> {
  priority: "now" | "prefetch";
  signal?: AbortSignal;
  internalAbort?: AbortController;
  run: (jobSignal?: AbortSignal) => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

interface QwenServerState {
  startPromise: Promise<boolean> | null;
  warmPromise: Promise<boolean> | null;
  warmedModel: string | null;
  activeGpuTask: boolean;
  activePrefetchAbort: AbortController | null;
  queue: Array<QueuedSynthJob<unknown>>;
  audioCache: Map<string, Buffer>;
  inflightByKey: Map<string, Promise<{ audio: Buffer; contentType: string; backend: "server" | "cli" | "cache" }>>;
}

const MAX_AUDIO_CACHE_ENTRIES = 96;

const globalForQwen = globalThis as typeof globalThis & { __llcQwenServerV6?: QwenServerState };
const serverState: QwenServerState =
  globalForQwen.__llcQwenServerV6 ||
  (globalForQwen.__llcQwenServerV6 = {
    startPromise: null,
    warmPromise: null,
    warmedModel: null,
    activeGpuTask: false,
    activePrefetchAbort: null,
    queue: [],
    audioCache: new Map(),
    inflightByKey: new Map(),
  });

function rememberCachedAudio(key: string, buf: Buffer): void {
  if (serverState.audioCache.has(key)) {
    serverState.audioCache.delete(key);
  }
  serverState.audioCache.set(key, buf);
  while (serverState.audioCache.size > MAX_AUDIO_CACHE_ENTRIES) {
    const oldest = serverState.audioCache.keys().next().value;
    if (oldest === undefined) break;
    serverState.audioCache.delete(oldest);
  }
}

function pumpGpuQueue(): void {
  if (serverState.activeGpuTask) return;

  // Purge any queued items whose client already aborted
  while (
    serverState.queue.length > 0 &&
    (serverState.queue[0].signal?.aborted || serverState.queue[0].internalAbort?.signal.aborted)
  ) {
    const cancelled = serverState.queue.shift()!;
    cancelled.reject(new DOMException("Aborted", "AbortError"));
  }

  const nextJob = serverState.queue.shift();
  if (!nextJob) return;

  serverState.activeGpuTask = true;
  if (nextJob.priority === "prefetch") {
    const ctrl = nextJob.internalAbort || new AbortController();
    nextJob.internalAbort = ctrl;
    serverState.activePrefetchAbort = ctrl;
  } else {
    serverState.activePrefetchAbort = null;
  }

  const combinedSignal =
    nextJob.signal && nextJob.internalAbort
      ? AbortSignal.any([nextJob.signal, nextJob.internalAbort.signal])
      : nextJob.signal || nextJob.internalAbort?.signal;

  nextJob
    .run(combinedSignal)
    .then(
      (val) => nextJob.resolve(val),
      (err) => nextJob.reject(err)
    )
    .finally(() => {
      if (nextJob.internalAbort && serverState.activePrefetchAbort === nextJob.internalAbort) {
        serverState.activePrefetchAbort = null;
      }
      serverState.activeGpuTask = false;
      pumpGpuQueue();
    });
}

function enqueueGpuTask<T>(
  priority: "now" | "prefetch",
  signal: AbortSignal | undefined,
  run: (jobSignal?: AbortSignal) => Promise<T>
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }
  return new Promise<T>((resolve, reject) => {
    const job: QueuedSynthJob<T> = {
      priority,
      signal,
      internalAbort: priority === "prefetch" ? new AbortController() : undefined,
      run,
      resolve,
      reject,
    };

    if (signal) {
      const onAbort = () => {
        const idx = serverState.queue.indexOf(job as QueuedSynthJob<unknown>);
        if (idx !== -1) {
          serverState.queue.splice(idx, 1);
          reject(new DOMException("Aborted", "AbortError"));
        }
      };
      signal.addEventListener("abort", onAbort, { once: true });
    }

    if (priority === "now") {
      // Pre-empt any currently-running background prefetch on mlx_audio.server so "now"
      // never waits 3-6 seconds behind a stale prefetch!
      if (serverState.activePrefetchAbort) {
        serverState.activePrefetchAbort.abort();
        serverState.activePrefetchAbort = null;
      }
      // Insert ahead of any queued background prefetch jobs
      const firstPrefetchIdx = serverState.queue.findIndex((q) => q.priority === "prefetch");
      if (firstPrefetchIdx === -1) {
        serverState.queue.push(job as QueuedSynthJob<unknown>);
      } else {
        serverState.queue.splice(firstPrefetchIdx, 0, job as QueuedSynthJob<unknown>);
      }
    } else {
      serverState.queue.push(job as QueuedSynthJob<unknown>);
    }

    pumpGpuQueue();
  });
}

async function pingServer(serverUrl: string, timeoutMs = 1200): Promise<boolean> {
  try {
    const res = await fetch(`${serverUrl}/`, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

function resetServerLifecycle(): void {
  serverState.startPromise = null;
  serverState.warmedModel = null;
}

/**
 * Make sure a local mlx_audio.server is listening. If not, spawn one detached in the
 * background (with MLX_AUDIO_TTS_MAX_BATCH_SIZE=1 so requests never degrade via padded batching).
 */
export function ensureQwenServer(forceRecheck = false): Promise<boolean> {
  if (forceRecheck) {
    serverState.startPromise = null;
  }
  if (serverState.startPromise) return serverState.startPromise;

  const cfg = getQwenTtsConfig();
  serverState.startPromise = (async () => {
    if (await pingServer(cfg.serverUrl)) return true;
    if (!cfg.serverBinAvailable) return false;

    let port = "8000";
    let host = "127.0.0.1";
    try {
      const u = new URL(cfg.serverUrl);
      port = u.port || "8000";
      host = u.hostname || host;
    } catch {
      // keep defaults
    }

    const logDir = path.join(process.cwd(), "data");
    let logFd: number | "ignore" = "ignore";
    try {
      fs.mkdirSync(logDir, { recursive: true });
      logFd = fs.openSync(path.join(logDir, "qwen-tts-server.log"), "a");
    } catch {
      logFd = "ignore";
    }

    const child = spawn(cfg.serverBin, ["--host", host, "--port", port], {
      detached: true,
      stdio: ["ignore", logFd, logFd],
      env: {
        ...process.env,
        PYTHONUNBUFFERED: "1",
        TOKENIZERS_PARALLELISM: "false",
        MLX_AUDIO_TTS_MAX_BATCH_SIZE: "1",
      },
    });
    child.on("error", () => {
      resetServerLifecycle();
    });
    child.unref();
    if (typeof logFd === "number") {
      try {
        fs.closeSync(logFd);
      } catch {
        // ignore
      }
    }

    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      if (await pingServer(cfg.serverUrl, 800)) return true;
      await new Promise((r) => setTimeout(r, 350));
    }
    return false;
  })().then((ok) => {
    if (!ok) serverState.startPromise = null;
    return ok;
  });

  return serverState.startPromise;
}

/**
 * Start the server (if needed), load the Qwen3-TTS model into memory, and run one tiny
 * synthesis so Metal kernels are compiled before the user presses Listen.
 */
export function warmQwenTts(model?: string): Promise<boolean> {
  const cfg = getQwenTtsConfig();
  const targetModel = (model || "").trim() || cfg.model;
  if (serverState.warmedModel === targetModel) return Promise.resolve(true);
  if (serverState.warmPromise) return serverState.warmPromise;

  serverState.warmPromise = enqueueGpuTask("prefetch", undefined, async () => {
    if (serverState.warmedModel === targetModel) return true;
    const up = await ensureQwenServer();
    if (!up) return false;
    try {
      const res = await fetch(`${cfg.serverUrl}/v1/audio/speech`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(90000),
        body: JSON.stringify({
          model: targetModel,
          input: "System ready for studio reading.",
          instruct: QWEN_STUDIO_INSTRUCT,
          voice: DEFAULT_QWEN_VOICE,
          lang_code: "english",
          ...QWEN_SAMPLING_PRIMARY,
          seed: 42,
          max_tokens: 64,
          response_format: "wav",
        }),
      });
      if (!res.ok) return false;
      await res.arrayBuffer();
      serverState.warmedModel = targetModel;
      return true;
    } catch {
      resetServerLifecycle();
      return false;
    }
  }).finally(() => {
    serverState.warmPromise = null;
  });

  return serverState.warmPromise;
}

export async function checkQwenTtsStatus(): Promise<{
  serverOnline: boolean;
  cliAvailable: boolean;
  modelWarm: boolean;
  serverUrl: string;
  model: string;
  message: string;
}> {
  const cfg = getQwenTtsConfig();
  const online = await pingServer(cfg.serverUrl, 1500);
  if (!online) {
    resetServerLifecycle();
  }
  const modelWarm = online && serverState.warmedModel === cfg.model;
  return {
    serverOnline: online,
    cliAvailable: cfg.cliAvailable,
    modelWarm,
    serverUrl: cfg.serverUrl,
    model: cfg.model,
    message: online
      ? modelWarm
        ? `QwenTTS ready (model warm) at ${cfg.serverUrl}.`
        : `QwenTTS server online at ${cfg.serverUrl}; model warms automatically.`
      : cfg.serverBinAvailable
      ? `QwenTTS server will auto-start from ${cfg.envDir}.`
      : `QwenTTS not found at ${cfg.envDir}.`,
  };
}

async function requestServerSpeechWav(params: {
  serverUrl: string;
  model: string;
  spokenText: string;
  voice: string;
  langCode: "chinese" | "english";
  sampling: typeof QWEN_SAMPLING_PRIMARY | typeof QWEN_SAMPLING_RETRY;
  seed: number;
  maxTokens: number;
  signal?: AbortSignal;
}): Promise<{ ok: true; wav: Buffer } | { ok: false; error: string; connectionFailed: boolean }> {
  const timeoutSignal = AbortSignal.timeout(65000);
  const combinedSignal = params.signal
    ? AbortSignal.any([params.signal, timeoutSignal])
    : timeoutSignal;

  // Passing `seed` routes mlx_audio.server onto its uncorrupted serial CustomVoice path
  // (full speech_tokenizer.decode + exact causal KVCache) instead of Qwen3TTSBatchSession,
  // and `instruct` keeps the 1.7B CustomVoice talker crisp, articulate, and steady.
  try {
    const res = await fetch(`${params.serverUrl}/v1/audio/speech`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: combinedSignal,
      body: JSON.stringify({
        model: params.model,
        input: params.spokenText,
        instruct: getInstructForLanguage(params.langCode),
        voice: params.voice,
        speed: 1.0,
        lang_code: params.langCode,
        ...params.sampling,
        seed: params.seed,
        max_tokens: params.maxTokens,
        response_format: "wav",
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return {
        ok: false,
        error: `HTTP ${res.status}: ${errText.slice(0, 200)}`,
        connectionFailed: res.status >= 502,
      };
    }

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength <= 44) {
      return { ok: false, error: "empty audio", connectionFailed: false };
    }
    return { ok: true, wav: Buffer.from(arrayBuf) };
  } catch (err) {
    if (params.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    return {
      ok: false,
      error: (err as Error).message || "fetch failed",
      connectionFailed: true,
    };
  }
}

export async function synthesizeWithQwenTts(params: {
  text: string;
  voice?: string;
  speed?: number;
  model?: string;
  priority?: "now" | "prefetch";
  signal?: AbortSignal;
}): Promise<{ audio: Buffer; contentType: string; backend: "server" | "cli" | "cache" }> {
  const spokenText = prepareSpokenTextForNeuralTts(params.text);
  if (!spokenText || !/[\p{L}\p{N}]/u.test(spokenText)) {
    throw new Error("Readable text is required for QwenTTS speech generation.");
  }
  if (spokenText.length > 1800) {
    throw new Error("Text chunk exceeds 1,800 characters.");
  }

  const cfg = getQwenTtsConfig();
  const voice = params.voice && isValidQwenVoice(params.voice) ? params.voice : DEFAULT_QWEN_VOICE;
  const model = (params.model || "").trim() || cfg.model;
  const priority = params.priority === "prefetch" ? "prefetch" : "now";
  // Playback speed is applied client-side with pitch preservation, so cache by model + voice + spokenText
  const cacheKey = `${model}|${voice}|${spokenText}`;

  // 0. Instant hit from in-memory LRU cache
  const cachedBuf = serverState.audioCache.get(cacheKey);
  if (cachedBuf) {
    rememberCachedAudio(cacheKey, cachedBuf);
    return { audio: cachedBuf, contentType: "audio/wav", backend: "cache" };
  }

  // Coalesce identical in-flight requests (e.g. a prefetch that just became the active chunk)
  const existingInflight = serverState.inflightByKey.get(cacheKey);
  if (existingInflight && priority !== "prefetch") {
    return existingInflight;
  }

  const langCode = detectQwenLanguage(spokenText);
  const maxTokens = estimateMaxSpeechTokens(spokenText);

  const taskPromise = enqueueGpuTask<{ audio: Buffer; contentType: string; backend: "server" | "cli" | "cache" }>(
    priority,
    params.signal,
    async (jobSignal) => {
      const effectiveSignal = jobSignal || params.signal;
      const againCached = serverState.audioCache.get(cacheKey);
      if (againCached) {
        return { audio: againCached, contentType: "audio/wav", backend: "cache" };
      }

      let serverUp = await ensureQwenServer();
      if (serverUp) {
        let primaryRes = await requestServerSpeechWav({
          serverUrl: cfg.serverUrl,
          model,
          spokenText,
          voice,
          langCode,
          sampling: QWEN_SAMPLING_PRIMARY,
          seed: 42,
          maxTokens,
          signal: effectiveSignal,
        });

        // Self-heal if persistent mlx_audio.server crashed or restarted since last check
        if (!primaryRes.ok && primaryRes.connectionFailed && !effectiveSignal?.aborted) {
          resetServerLifecycle();
          serverUp = await ensureQwenServer(true);
          if (serverUp) {
            primaryRes = await requestServerSpeechWav({
              serverUrl: cfg.serverUrl,
              model,
              spokenText,
              voice,
              langCode,
              sampling: QWEN_SAMPLING_PRIMARY,
              seed: 42,
              maxTokens,
              signal: effectiveSignal,
            });
          }
        }

        if (primaryRes.ok) {
          serverState.warmedModel = model;
          const enhanced1 = enhanceTtsWav(primaryRes.wav);
          const assessment1 = assessSpeechTakeQuality(spokenText, enhanced1.metrics, maxTokens);

          let chosenWav = enhanced1.buffer;

          // For immediate "now" requests, only block on a retry when genuinely broken
          // (silent, truncated, or severely stalled > 2.1x expected); prefetch jobs can be stricter.
          const shouldRetry =
            !assessment1.healthy &&
            !effectiveSignal?.aborted &&
            (priority === "prefetch" ||
              assessment1.reason === "silent" ||
              assessment1.reason === "truncated" ||
              enhanced1.metrics.durationSec > assessment1.expectedSec * 2.1 + 2.0);

          if (shouldRetry) {
            const retryMaxTokens =
              assessment1.reason === "truncated"
                ? Math.min(680, Math.ceil(maxTokens * 1.25))
                : maxTokens;
            const retryRes = await requestServerSpeechWav({
              serverUrl: cfg.serverUrl,
              model,
              spokenText,
              voice,
              langCode,
              sampling: QWEN_SAMPLING_RETRY,
              seed: 179,
              maxTokens: retryMaxTokens,
              signal: effectiveSignal,
            });
            if (retryRes.ok) {
              const enhanced2 = enhanceTtsWav(retryRes.wav);
              const assessment2 = assessSpeechTakeQuality(
                spokenText,
                enhanced2.metrics,
                retryMaxTokens
              );
              if (assessment2.score > assessment1.score) {
                chosenWav = enhanced2.buffer;
              }
            }
          }

          rememberCachedAudio(cacheKey, chosenWav);
          return {
            audio: chosenWav,
            contentType: "audio/wav",
            backend: "server",
          };
        }

        if (effectiveSignal?.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        if (!cfg.cliAvailable) {
          throw new Error(`QwenTTS server error: ${primaryRes.error}`);
        }
      } else if (!cfg.cliAvailable) {
        throw new Error(
          `Could not start local QwenTTS. Expected ${cfg.serverBin} (install mlx-audio[server] in ${cfg.envDir}).`
        );
      }

      // 2. Fallback: one-shot CLI
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "llc-qwentts-"));
      try {
        await execFileAsync(
          cfg.cliBin,
          [
            "--model",
            model,
            "--text",
            spokenText,
            "--voice",
            voice,
            "--speed",
            "1.0",
            "--lang_code",
            langCode,
            "--max_tokens",
            String(maxTokens),
            "--instruct",
            getInstructForLanguage(langCode),
            "--temperature",
            String(QWEN_SAMPLING_PRIMARY.temperature),
            "--top_k",
            String(QWEN_SAMPLING_PRIMARY.top_k),
            "--top_p",
            String(QWEN_SAMPLING_PRIMARY.top_p),
            "--output_path",
            tmpDir,
            "--file_prefix",
            "speech",
            "--audio_format",
            "wav",
            "--join_audio",
          ],
          {
            timeout: 90000,
            maxBuffer: 10 * 1024 * 1024,
            signal: params.signal,
          }
        );

        const produced = fs
          .readdirSync(tmpDir)
          .filter((f) => f.endsWith(".wav"))
          .sort();

        if (produced.length === 0) {
          throw new Error("QwenTTS finished without writing a WAV audio file.");
        }

        const rawAudio = fs.readFileSync(path.join(tmpDir, produced[0]));
        const enhanced = enhanceTtsWav(rawAudio).buffer;
        rememberCachedAudio(cacheKey, enhanced);
        return { audio: enhanced, contentType: "audio/wav", backend: "cli" };
      } catch (cliErr) {
        const rawMsg =
          (cliErr as Error & { stderr?: string }).stderr || (cliErr as Error).message || "";
        if (rawMsg.includes("No module named")) {
          const missing =
            rawMsg.match(/No module named '([^']+)'/)?.[1] || "a required Python package";
          throw new Error(
            `QwenTTS environment (${cfg.envDir}) is missing "${missing}". Install it with: ${cfg.envDir}/bin/pip install ${missing}`
          );
        }
        throw new Error(
          `QwenTTS local generation failed: ${rawMsg.slice(0, 240) || "Check your qwen-tts-env setup."}`
        );
      } finally {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup errors
        }
      }
    }
  );

  serverState.inflightByKey.set(cacheKey, taskPromise);
  taskPromise
    .finally(() => {
      if (serverState.inflightByKey.get(cacheKey) === taskPromise) {
        serverState.inflightByKey.delete(cacheKey);
      }
    })
    .catch(() => {});

  return taskPromise;
}

/**
 * Low-latency real-time streaming synthesis (~0.3s time-to-first-audio on Apple Silicon).
 * Streams 24 kHz mono signed 16-bit LE PCM enhanced through StreamingVocalDsp as Qwen3-TTS
 * generates each ~0.55s audio chunk, and caches the completed WAV in memory for instant replay.
 */
export async function streamSynthesizeWithQwenTts(params: {
  text: string;
  voice?: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<{
  stream: ReadableStream<Uint8Array>;
  sampleRate: number;
  backend: "server" | "cache";
}> {
  const spokenText = prepareSpokenTextForNeuralTts(params.text);
  if (!spokenText || !/[\p{L}\p{N}]/u.test(spokenText)) {
    throw new Error("Readable text is required for QwenTTS speech generation.");
  }
  if (spokenText.length > 1800) {
    throw new Error("Text chunk exceeds 1,800 characters.");
  }

  const cfg = getQwenTtsConfig();
  const voice = params.voice && isValidQwenVoice(params.voice) ? params.voice : DEFAULT_QWEN_VOICE;
  const model = (params.model || "").trim() || cfg.model;
  const cacheKey = `${model}|${voice}|${spokenText}`;

  // Instant hit from LRU WAV cache -> emit raw s16le PCM immediately
  const cachedBuf = serverState.audioCache.get(cacheKey);
  if (cachedBuf) {
    rememberCachedAudio(cacheKey, cachedBuf);
    const decoded = decodeWavBuffer(cachedBuf);
    if (decoded && decoded.samples.length > 0) {
      const pcmOut = Buffer.allocUnsafe(decoded.samples.length * 2);
      for (let i = 0; i < decoded.samples.length; i++) {
        const clamped = Math.max(-1, Math.min(1, decoded.samples[i]));
        const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
        pcmOut.writeInt16LE(Math.max(-32768, Math.min(32767, int16)), i * 2);
      }
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(pcmOut));
          controller.close();
        },
      });
      return { stream, sampleRate: decoded.sampleRate, backend: "cache" };
    }
  }

  const langCode = detectQwenLanguage(spokenText);
  const maxTokens = estimateMaxSpeechTokens(spokenText);

  // Acquire priority "now" GPU slot (immediately pre-empting any running prefetch)
  // and hold the slot open until the stream finishes or aborts.
  const streamCtrl = new AbortController();
  const onCallerAbort = () => streamCtrl.abort();
  params.signal?.addEventListener("abort", onCallerAbort, { once: true });

  const upstreamPromise = new Promise<{
    reader: ReadableStreamDefaultReader<Uint8Array>;
    releaseGpu: () => void;
  }>((resolveOuter, rejectOuter) => {
    void enqueueGpuTask<void>("now", streamCtrl.signal, async () => {
      let releaseGpu!: () => void;
      const donePromise = new Promise<void>((r) => {
        releaseGpu = r;
      });

      try {
        let serverUp = await ensureQwenServer();
        const doFetch = async () => {
          const timeoutSignal = AbortSignal.timeout(65000);
          const combined = AbortSignal.any([streamCtrl.signal, timeoutSignal]);
          return fetch(`${cfg.serverUrl}/v1/audio/speech`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: combined,
            body: JSON.stringify({
              model,
              input: spokenText,
              instruct: getInstructForLanguage(langCode),
              voice,
              speed: 1.0,
              lang_code: langCode,
              ...QWEN_SAMPLING_PRIMARY,
              seed: 42,
              max_tokens: maxTokens,
              stream: true,
              streaming_interval: 0.55,
              response_format: "pcm",
            }),
          });
        };

        let res: Response | null = null;
        if (serverUp) {
          try {
            res = await doFetch();
          } catch (err) {
            if (!streamCtrl.signal.aborted) {
              resetServerLifecycle();
              serverUp = await ensureQwenServer(true);
              if (serverUp) {
                res = await doFetch();
              } else {
                throw err;
              }
            } else {
              throw err;
            }
          }
        }

        if (!res || !res.ok || !res.body) {
          const errText = res ? await res.text().catch(() => "") : "QwenTTS server unavailable";
          throw new Error(`QwenTTS stream error: ${errText.slice(0, 200)}`);
        }

        serverState.warmedModel = model;
        const reader = res.body.getReader();
        resolveOuter({ reader, releaseGpu });
        await donePromise;
      } catch (err) {
        releaseGpu();
        rejectOuter(err);
      }
    }).catch((err) => {
      rejectOuter(err);
    });
  });

  const { reader, releaseGpu } = await upstreamPromise;
  const dsp = new StreamingVocalDsp(24000, 2.0);
  const collectedPcm: Buffer[] = [];
  let finished = false;
  const cleanup = () => {
    if (finished) return;
    finished = true;
    params.signal?.removeEventListener("abort", onCallerAbort);
    releaseGpu();
  };

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            // Cache complete enhanced audio as a WAV for instant replay later
            if (collectedPcm.length > 0 && !streamCtrl.signal.aborted) {
              const allPcm = Buffer.concat(collectedPcm);
              const n = allPcm.byteLength >> 1;
              if (n > 2400) {
                const floats = new Float64Array(n);
                for (let i = 0; i < n; i++) floats[i] = allPcm.readInt16LE(i * 2) / 32768;
                rememberCachedAudio(cacheKey, encodeWavBuffer(floats, 24000));
              }
            }
            cleanup();
            controller.close();
            return;
          }
          if (value && value.byteLength > 0) {
            const enhancedChunk = dsp.processChunk(value);
            if (enhancedChunk.byteLength > 0) {
              collectedPcm.push(enhancedChunk);
              controller.enqueue(new Uint8Array(enhancedChunk));
              return;
            }
          }
        }
      } catch (err) {
        cleanup();
        if (streamCtrl.signal.aborted) {
          try {
            controller.close();
          } catch {
            // already closed
          }
          return;
        }
        controller.error(err);
      }
    },
    cancel() {
      streamCtrl.abort();
      void reader.cancel().catch(() => {});
      cleanup();
    },
  });

  return { stream, sampleRate: 24000, backend: "server" };
}
