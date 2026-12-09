"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, Headphones, Loader2, Pause, Play, SkipBack, SkipForward, Square, X } from "lucide-react";
import PopoverMenu from "./PopoverMenu";
import {
  cleanTextForTts,
  ensureTerminalPunctuation,
  findBrowserVoice,
  getBrowserVoiceId,
  listWorkingBrowserVoices,
  markBrowserVoiceBroken,
  splitMarkdownForQwenSpeech,
  splitTextForSpeech,
} from "@/lib/read-aloud";

import {
  fromStoredVoice,
  GEMINI_VOICE_LIST,
  isNeuralVoice,
  QWEN_VOICE_LIST,
  SPEED_OPTIONS,
  toStoredVoice,
} from "@/lib/tts-voices";

interface ReadAloudBarProps {
  text: string;
  label?: string;
  resetKey?: string | number;
}

export default function ReadAloudBar({
  text,
  label = "Read aloud",
  resetKey,
}: ReadAloudBarProps) {
  const instanceId = useId();
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoice, setSelectedVoice] = useState<string>("qwen:Ryan");
  const [rate, setRate] = useState<number>(1);
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const [chunkIdx, setChunkIdx] = useState(0);
  const [expanded, setExpanded] = useState(false);

  const isGemini = selectedVoice.startsWith("gemini:");
  const isQwen = isNeuralVoice(selectedVoice);
  const chunks = useMemo(() => {
    if (isGemini) {
      // Group large note/passage sections (~4,600 chars ≈ ~800 words) into 1 Gemini TTS call
      return splitMarkdownForQwenSpeech(text || "", 4600, 4600);
    }
    if (isQwen) {
      return splitMarkdownForQwenSpeech(text || "", 135, 235);
    }
    const cleaned = cleanTextForTts(text || "");
    return splitTextForSpeech(cleaned, 240);
  }, [text, isQwen, isGemini]);

  const chunksRef = useRef(chunks);
  const rateRef = useRef(rate);
  const voiceRef = useRef(selectedVoice);
  const speakingRef = useRef(speaking);
  const pausedRef = useRef(paused);
  const chunkIdxRef = useRef(chunkIdx);
  const sessionRef = useRef(0);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const speakDelayTimerRef = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const streamCtxRef = useRef<AudioContext | null>(null);
  const streamSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const preloadedAudioRef = useRef<{ key: string; url: string; audio: HTMLAudioElement } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const prefetchAbortRef = useRef<AbortController | null>(null);
  const prefetchCacheRef = useRef<Map<string, Promise<Blob>>>(new Map());

  chunksRef.current = chunks;
  rateRef.current = rate;
  voiceRef.current = selectedVoice;
  speakingRef.current = speaking;
  pausedRef.current = paused;
  chunkIdxRef.current = chunkIdx;

  const stopStreamPlayback = useCallback(() => {
    const sources = streamSourcesRef.current;
    streamSourcesRef.current = [];
    for (const src of sources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    }
    if (streamCtxRef.current) {
      const ctx = streamCtxRef.current;
      streamCtxRef.current = null;
      void ctx.close().catch(() => {});
    }
  }, []);

  const applyPitchPreservingRate = useCallback((audio: HTMLAudioElement, nextRate: number) => {
    audio.preservesPitch = true;
    (audio as HTMLAudioElement & { webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean }).webkitPreservesPitch = true;
    (audio as HTMLAudioElement & { mozPreservesPitch?: boolean }).mozPreservesPitch = true;
    audio.playbackRate = nextRate;
  }, []);

  const clearPreloadedAudio = useCallback(() => {
    if (preloadedAudioRef.current) {
      const { audio, url } = preloadedAudioRef.current;
      audio.pause();
      audio.removeAttribute("src");
      URL.revokeObjectURL(url);
      preloadedAudioRef.current = null;
    }
  }, []);

  // Restore & sync voice and speed preferences across the app
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncPrefs = () => {
      try {
        const mappedVoice = fromStoredVoice(window.localStorage.getItem("llc.reader.voice"));
        if (mappedVoice && !speakingRef.current) {
          setSelectedVoice(mappedVoice);
          voiceRef.current = mappedVoice;
        }
        const savedRate = Number(window.localStorage.getItem("llc.reader.rate"));
        if (Number.isFinite(savedRate) && savedRate >= 0.5 && savedRate <= 3 && !speakingRef.current) {
          setRate(savedRate);
          rateRef.current = savedRate;
        }
      } catch {
        // ignore storage errors
      }
    };
    syncPrefs();
    window.addEventListener("llc:tts-prefs", syncPrefs);
    return () => window.removeEventListener("llc:tts-prefs", syncPrefs);
  }, []);

  const stopPlayback = useCallback(
    (resetIndex = true) => {
      sessionRef.current += 1;
      abortRef.current?.abort();
      abortRef.current = null;
      prefetchAbortRef.current?.abort();
      prefetchAbortRef.current = null;
      prefetchCacheRef.current.clear();
      clearPreloadedAudio();
      stopStreamPlayback();

      if (audioRef.current) {
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
        audioRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
      if (speakDelayTimerRef.current !== null) {
        window.clearTimeout(speakDelayTimerRef.current);
        speakDelayTimerRef.current = null;
      }
      activeUtteranceRef.current = null;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
        }
      }
      speakingRef.current = false;
      pausedRef.current = false;
      setSpeaking(false);
      setPaused(false);
      setGenerating(false);
      if (resetIndex) {
        chunkIdxRef.current = 0;
        setChunkIdx(0);
      }
    },
    [clearPreloadedAudio, stopStreamPlayback]
  );

  // Stop automatically if another TTS bar or PDF reader begins speaking
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onExclusiveStart = (ev: Event) => {
      const sender = (ev as CustomEvent<string>).detail;
      if (sender && sender !== instanceId && speakingRef.current) {
        stopPlayback(false);
      }
    };
    window.addEventListener("llc:tts-exclusive-start", onExclusiveStart);
    return () => window.removeEventListener("llc:tts-exclusive-start", onExclusiveStart);
  }, [instanceId, stopPlayback]);

  // Reset playback when switching to a different item (resetKey), without killing live note edits
  const prevResetKeyRef = useRef(resetKey);
  useEffect(() => {
    if (resetKey !== undefined) {
      if (prevResetKeyRef.current !== resetKey) {
        prevResetKeyRef.current = resetKey;
        stopPlayback(true);
      } else if (!speakingRef.current) {
        setChunkIdx((prev) => Math.min(prev, Math.max(0, chunks.length - 1)));
      }
      return;
    }
    if (!speakingRef.current) {
      setChunkIdx(0);
    } else {
      stopPlayback(true);
    }
  }, [text, resetKey, chunks.length, stopPlayback]);

  useEffect(() => {
    if (!selectedVoice.startsWith("qwen:")) return;
    void fetch("/api/tts?warm=1", { cache: "no-store" }).catch(() => {});
  }, [selectedVoice]);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const updateVoices = () => {
      const allVoices = window.speechSynthesis.getVoices();
      const voices = listWorkingBrowserVoices(allVoices);
      voices.sort((a, b) => {
        const aScore = /google/i.test(a.name) ? 2 : /samantha|ava|allison|alex|daniel/i.test(a.name) ? 1 : 0;
        const bScore = /google/i.test(b.name) ? 2 : /samantha|ava|allison|alex|daniel/i.test(b.name) ? 1 : 0;
        return bScore - aScore;
      });
      const visibleVoices = voices.slice(0, 12);
      setBrowserVoices(visibleVoices);

      // Upgrade old name-only preferences to an exact voice URI when possible.
      if (voiceRef.current.startsWith("browser:")) {
        const match = findBrowserVoice(visibleVoices, voiceRef.current.slice(8));
        if (match) {
          const canonical = `browser:${getBrowserVoiceId(match)}`;
          setSelectedVoice(canonical);
          voiceRef.current = canonical;
        }
      }
    };
    updateVoices();
    window.speechSynthesis.addEventListener("voiceschanged", updateVoices);
    window.addEventListener("llc:tts-voice-removed", updateVoices);
    return () => {
      stopPlayback(true);
      window.speechSynthesis.removeEventListener("voiceschanged", updateVoices);
      window.removeEventListener("llc:tts-voice-removed", updateVoices);
    };
  }, [stopPlayback]);

  useEffect(() => {
    const onVoiceRemoved = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; name: string }>).detail;
      const selectedId = voiceRef.current.replace(/^browser:/, "");
      if (!voiceRef.current.startsWith("browser:") || (selectedId !== detail.id && selectedId !== detail.name)) {
        return;
      }
      stopPlayback(false);
      setSelectedVoice("qwen:Ryan");
      voiceRef.current = "qwen:Ryan";
      setError(`Browser voice “${detail.name}” was removed because it could not play. Switched to Ryan.`);
      try {
        window.localStorage.setItem("llc.reader.voice", "qwen:Ryan");
        window.dispatchEvent(new Event("llc:tts-prefs"));
      } catch {
        // ignore storage errors
      }
    };
    window.addEventListener("llc:tts-voice-removed", onVoiceRemoved);
    return () => window.removeEventListener("llc:tts-voice-removed", onVoiceRemoved);
  }, [stopPlayback]);

  function fetchQwenBlob(
    phrase: string,
    qwenVoiceId: string,
    priority: "now" | "prefetch",
    signal?: AbortSignal
  ): Promise<Blob> {
    const key = `${qwenVoiceId}|${ensureTerminalPunctuation(phrase)}`;
    const existing = prefetchCacheRef.current.get(key);
    if (existing) return existing;

    const promise = fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        text: phrase,
        voice: qwenVoiceId,
        speed: 1.0,
        priority,
      }),
    }).then(async (res) => {
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || `QwenTTS HTTP ${res.status}`);
      }
      return res.blob();
    });

    prefetchCacheRef.current.set(key, promise);
    promise.catch(() => {
      prefetchCacheRef.current.delete(key);
    });
    return promise;
  }

  function scheduleLookahead(index: number, qwenVoiceId: string, sessionId: number) {
    const queue = chunksRef.current;
    if (sessionId !== sessionRef.current || index + 1 >= queue.length) return;
    prefetchAbortRef.current?.abort();
    const pfCtrl = new AbortController();
    prefetchAbortRef.current = pfCtrl;
    const nextPhrase = queue[index + 1];
    const nextKey = `${qwenVoiceId}|${ensureTerminalPunctuation(nextPhrase)}`;
    void fetchQwenBlob(nextPhrase, qwenVoiceId, "prefetch", pfCtrl.signal)
      .then((nextBlob) => {
        if (sessionId !== sessionRef.current || pfCtrl.signal.aborted) return;
        clearPreloadedAudio();
        const preUrl = URL.createObjectURL(nextBlob);
        const preAudio = new Audio();
        preAudio.preload = "auto";
        preAudio.src = preUrl;
        applyPitchPreservingRate(preAudio, rateRef.current);
        preAudio.load();
        preloadedAudioRef.current = { key: nextKey, url: preUrl, audio: preAudio };

        if (!qwenVoiceId.startsWith("gemini:")) {
          const currentQueue = chunksRef.current;
          if (index + 2 < currentQueue.length) {
            return fetchQwenBlob(currentQueue[index + 2], qwenVoiceId, "prefetch", pfCtrl.signal);
          }
        }
      })
      .catch(() => {});
  }

  /**
   * Stream the initial QwenTTS chunk in real time (~0.45s time-to-first-word) via Web Audio API
   * when playing at 1.0x speed. Falls back cleanly to WAV playback if unavailable.
   */
  async function tryStreamFirstQwenChunk(
    index: number,
    phrase: string,
    qwenVoiceId: string,
    sessionId: number,
    signal: AbortSignal
  ): Promise<boolean> {
    if (typeof window === "undefined") return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    const cleanSpeech = ensureTerminalPunctuation(phrase);
    const ctx = new AudioCtx();
    try {
      if (ctx.state === "suspended") {
        await ctx.resume();
      }
      if (ctx.state !== "running") {
        void ctx.close().catch(() => {});
        return false;
      }
    } catch {
      void ctx.close().catch(() => {});
      return false;
    }

    if (sessionId !== sessionRef.current || signal.aborted) {
      void ctx.close().catch(() => {});
      return true;
    }

    stopStreamPlayback();
    streamCtxRef.current = ctx;
    setGenerating(true);

    try {
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          text: cleanSpeech,
          voice: qwenVoiceId,
          stream: true,
          priority: "now",
        }),
      });

      if (!res.ok || !res.body) {
        stopStreamPlayback();
        return false;
      }

      const sampleRate = Math.max(8000, Number(res.headers.get("x-audio-sample-rate")) || 24000);
      const reader = res.body.getReader();
      let carryByte: number | null = null;
      let startedAudio = false;
      let nextScheduleTime = 0;
      let lastSource: AudioBufferSourceNode | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (sessionId !== sessionRef.current || signal.aborted) {
          void reader.cancel().catch(() => {});
          stopStreamPlayback();
          return true;
        }
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        let raw: Uint8Array;
        if (carryByte !== null) {
          const merged = new Uint8Array(value.byteLength + 1);
          merged[0] = carryByte;
          merged.set(value, 1);
          carryByte = null;
          raw = merged;
        } else {
          raw = value;
        }

        let usable = raw.byteLength;
        if (usable % 2 === 1) {
          carryByte = raw[usable - 1];
          usable -= 1;
        }
        if (usable < 2) continue;

        const numSamples = usable >> 1;
        const view = new DataView(raw.buffer, raw.byteOffset, usable);
        const audioBuf = ctx.createBuffer(1, numSamples, sampleRate);
        const ch = audioBuf.getChannelData(0);
        for (let i = 0; i < numSamples; i++) {
          ch[i] = view.getInt16(i * 2, true) / 32768;
        }

        const src = ctx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(ctx.destination);

        const startTime = Math.max(ctx.currentTime + 0.012, nextScheduleTime);
        src.start(startTime);
        nextScheduleTime = startTime + audioBuf.duration;
        streamSourcesRef.current.push(src);
        lastSource = src;

        if (!startedAudio) {
          startedAudio = true;
          setGenerating(false);
        }
      }

      if (!startedAudio) {
        stopStreamPlayback();
        return false;
      }

      // Prefetch upcoming chunks (for long Gemini streams, defer until <=30s remain to avoid wasted calls)
      const remainingStreamSec = Math.max(0, nextScheduleTime - ctx.currentTime);
      if (!qwenVoiceId.startsWith("gemini:") || remainingStreamSec <= 32) {
        scheduleLookahead(index, qwenVoiceId, sessionId);
      } else {
        const delayMs = Math.max(200, (remainingStreamSec - 30) * 1000);
        window.setTimeout(() => {
          if (sessionId === sessionRef.current && speakingRef.current) {
            scheduleLookahead(index, qwenVoiceId, sessionId);
          }
        }, delayMs);
      }

      const advance = () => {
        if (sessionId !== sessionRef.current) return;
        stopStreamPlayback();
        void speakQwenAt(index + 1, sessionId, false);
      };

      if (lastSource && nextScheduleTime > ctx.currentTime + 0.01) {
        lastSource.onended = advance;
      } else {
        advance();
      }
      return true;
    } catch (err) {
      stopStreamPlayback();
      if (sessionId !== sessionRef.current || (err as Error).name === "AbortError") return true;
      return false;
    }
  }

  async function speakQwenAt(index: number, sessionId: number, isFirstChunk = true) {
    if (sessionId !== sessionRef.current) return;
    const queue = chunksRef.current;
    if (index >= queue.length) {
      stopPlayback(true);
      return;
    }

    chunkIdxRef.current = index;
    setChunkIdx(index);
    setError("");

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const isGeminiVoice = voiceRef.current.startsWith("gemini:");
    const neuralVoiceKey = isGeminiVoice
      ? voiceRef.current
      : voiceRef.current.replace(/^qwen:/, "");
    const phrase = queue[index];
    const cacheKey = `${neuralVoiceKey}|${ensureTerminalPunctuation(phrase)}`;

    try {
      const isAlreadyBuffered =
        (preloadedAudioRef.current && preloadedAudioRef.current.key === cacheKey) ||
        prefetchCacheRef.current.has(cacheKey);

      if ((isFirstChunk || isGeminiVoice) && !isAlreadyBuffered && Math.abs(rateRef.current - 1.0) < 0.01) {
        const streamedOk = await tryStreamFirstQwenChunk(
          index,
          phrase,
          neuralVoiceKey,
          sessionId,
          controller.signal
        );
        if (streamedOk) return;
        if (sessionId !== sessionRef.current || controller.signal.aborted) return;
      }

      let audio: HTMLAudioElement;
      let nextUrl: string;

      if (preloadedAudioRef.current && preloadedAudioRef.current.key === cacheKey) {
        audio = preloadedAudioRef.current.audio;
        nextUrl = preloadedAudioRef.current.url;
        preloadedAudioRef.current = null;
      } else {
        clearPreloadedAudio();
        const pending = fetchQwenBlob(phrase, neuralVoiceKey, "now", controller.signal);
        const alreadyCached = await Promise.race([
          pending.then(() => true),
          new Promise<boolean>((r) => setTimeout(() => r(false), 35)),
        ]).catch(() => false);
        if (!alreadyCached && sessionId === sessionRef.current) {
          setGenerating(true);
        }

        const blob = await pending;
        if (sessionId !== sessionRef.current) return;
        nextUrl = URL.createObjectURL(blob);
        audio = new Audio(nextUrl);
      }

      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = nextUrl;
      audioRef.current = audio;
      applyPitchPreservingRate(audio, rateRef.current);
      audio.onended = () => {
        if (sessionId === sessionRef.current) void speakQwenAt(index + 1, sessionId, false);
      };
      audio.onerror = () => {
        if (sessionId === sessionRef.current) {
          stopPlayback(false);
          setError("Could not play QwenTTS audio.");
        }
      };

      let geminiPrefetchTriggered = false;
      if (isGeminiVoice) {
        audio.ontimeupdate = () => {
          if (
            geminiPrefetchTriggered ||
            sessionId !== sessionRef.current ||
            !Number.isFinite(audio.duration) ||
            audio.duration <= 0
          ) {
            return;
          }
          const remSec = (audio.duration - audio.currentTime) / Math.max(0.5, audio.playbackRate || 1);
          if (audio.currentTime / audio.duration >= 0.52 || remSec <= 30) {
            geminiPrefetchTriggered = true;
            scheduleLookahead(index, neuralVoiceKey, sessionId);
          }
        };
      }

      setGenerating(false);
      await audio.play();

      if (sessionId === sessionRef.current && !isGeminiVoice) {
        scheduleLookahead(index, neuralVoiceKey, sessionId);
      }
    } catch (err) {
      if (sessionId !== sessionRef.current || (err as Error).name === "AbortError") return;
      stopPlayback(false);
      setError((err as Error).message || "QwenTTS generation failed.");
    }
  }

  function speakBrowserAt(index: number, sessionId: number) {
    if (sessionId !== sessionRef.current) return;
    const queue = chunksRef.current;
    if (index >= queue.length) {
      stopPlayback(true);
      return;
    }
    const requestedId = voiceRef.current.replace(/^browser:/, "");
    const voice = findBrowserVoice(window.speechSynthesis.getVoices(), requestedId);
    if (!voice) {
      stopPlayback(false);
      setError("That browser voice is no longer available. Please choose another voice.");
      return;
    }

    const u = new SpeechSynthesisUtterance(queue[index]);
    activeUtteranceRef.current = u;
    u.rate = rateRef.current;
    u.voice = voice;
    u.lang = voice.lang;
    const startupWatchdog = window.setTimeout(() => {
      if (sessionId === sessionRef.current) markBrowserVoiceBroken(voice);
    }, 10000);
    const clearStartupWatchdog = () => window.clearTimeout(startupWatchdog);

    u.onstart = () => {
      clearStartupWatchdog();
      if (sessionId === sessionRef.current) {
        chunkIdxRef.current = index;
        setChunkIdx(index);
      }
    };
    u.onend = () => {
      clearStartupWatchdog();
      speakBrowserAt(index + 1, sessionId);
    };
    u.onerror = (ev) => {
      clearStartupWatchdog();
      if (sessionId === sessionRef.current && ev.error !== "canceled" && ev.error !== "interrupted") {
        markBrowserVoiceBroken(voice);
      }
    };
    window.speechSynthesis.speak(u);
  }

  function startAt(targetIndex: number) {
    const activeChunks = chunksRef.current;
    if (!activeChunks.length) return;
    const clamped = Math.max(0, Math.min(activeChunks.length - 1, targetIndex));
    const wasBrowserSpeaking =
      typeof window !== "undefined" &&
      "speechSynthesis" in window &&
      (window.speechSynthesis.speaking || window.speechSynthesis.pending);
    stopPlayback(false);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("llc:tts-exclusive-start", { detail: instanceId }));
    }
    const mySession = sessionRef.current;
    setError("");
    chunkIdxRef.current = clamped;
    setChunkIdx(clamped);
    speakingRef.current = true;
    pausedRef.current = false;
    setSpeaking(true);
    setPaused(false);
    setExpanded(true);

    if (isNeuralVoice(voiceRef.current)) {
      void speakQwenAt(clamped, mySession, true);
    } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.resume();
      if (wasBrowserSpeaking) {
        speakDelayTimerRef.current = window.setTimeout(() => {
          speakDelayTimerRef.current = null;
          if (mySession === sessionRef.current) {
            speakBrowserAt(clamped, mySession);
          }
        }, 75);
      } else {
        speakBrowserAt(clamped, mySession);
      }
    }
  }

  function handleStart() {
    startAt(chunkIdx < chunks.length ? chunkIdx : 0);
  }

  function handleRateChange(nextRate: number) {
    setRate(nextRate);
    rateRef.current = nextRate;
    try {
      window.localStorage.setItem("llc.reader.rate", String(nextRate));
      window.dispatchEvent(new Event("llc:tts-prefs"));
    } catch {
      // ignore storage errors
    }
    if (isNeuralVoice(voiceRef.current)) {
      if (streamCtxRef.current && speaking && !paused) {
        startAt(chunkIdxRef.current);
        return;
      }
      if (audioRef.current) applyPitchPreservingRate(audioRef.current, nextRate);
      if (preloadedAudioRef.current) applyPitchPreservingRate(preloadedAudioRef.current.audio, nextRate);
      return;
    }
    if (speaking && !paused) {
      startAt(chunkIdxRef.current);
    }
  }

  function handleTogglePause() {
    if (!speaking) return;
    if (generating) {
      stopPlayback(false);
      return;
    }
    if (isNeuralVoice(voiceRef.current)) {
      if (streamCtxRef.current) {
        if (paused) {
          void streamCtxRef.current.resume();
          pausedRef.current = false;
          setPaused(false);
        } else {
          void streamCtxRef.current.suspend();
          pausedRef.current = true;
          setPaused(true);
        }
        return;
      }
      if (!audioRef.current) return;
      if (paused) {
        void audioRef.current.play();
        pausedRef.current = false;
        setPaused(false);
      } else {
        audioRef.current.pause();
        pausedRef.current = true;
        setPaused(true);
      }
      return;
    }
    if (paused) {
      window.speechSynthesis.resume();
      pausedRef.current = false;
      setPaused(false);
    } else {
      window.speechSynthesis.pause();
      pausedRef.current = true;
      setPaused(true);
    }
  }

  if (!chunks.length) return null;

  return (
    <div className="read-aloud-bar">
      {!speaking && !expanded ? (
        <button
          type="button"
          className="btn-ghost btn-sm"
          onClick={handleStart}
          title="Listen with local QwenTTS or instant system voices"
        >
          <Headphones size={14} /> {label}
        </button>
      ) : (
        <div className="read-aloud-controls">
          <Headphones size={14} style={{ color: "var(--accent)", flexShrink: 0 }} />
          {!speaking ? (
            <button type="button" className="btn-primary btn-sm" onClick={handleStart}>
              <Play size={13} /> Play
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={chunkIdx <= 0}
                onClick={() => startAt(chunkIdx - 1)}
                title="Previous sentence"
                aria-label="Previous sentence"
              >
                <SkipBack size={12} />
              </button>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={handleTogglePause}
                title={generating ? "Click to cancel loading" : paused ? "Resume" : "Pause"}
              >
                {generating ? (
                  <Loader2 size={13} className="llc-spin" />
                ) : paused ? (
                  <Play size={13} />
                ) : (
                  <Pause size={13} />
                )}
                {generating ? "Loading…" : paused ? "Resume" : "Pause"}
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={chunkIdx >= chunks.length - 1}
                onClick={() => startAt(chunkIdx + 1)}
                title="Next sentence"
                aria-label="Next sentence"
              >
                <SkipForward size={12} />
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => stopPlayback(true)}
                title="Stop reading"
              >
                <Square size={12} /> Stop
              </button>
            </>
          )}

          <PopoverMenu
            trigger={
              <>
                <span>{rate}x</span>
                <ChevronDown size={11} />
              </>
            }
            triggerClassName="btn-ghost btn-sm"
            triggerTitle="Audio speed and voice"
            ariaLabel="Audio speed and voice"
            align="left"
            minWidth={225}
          >
            {() => (
              <div className="speechify-voice-panel">
                <label>
                  <span>Speed</span>
                  <select
                    aria-label="Playback speed"
                    value={rate}
                    onChange={(e) => handleRateChange(Number(e.target.value))}
                    className="select-sm"
                  >
                    {SPEED_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}x
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Voice</span>
                  <select
                    aria-label="Voice"
                    value={selectedVoice}
                    onChange={(e) => {
                      const next = e.target.value;
                      const wasSpeaking = speaking;
                      const resumeIdx = chunkIdx;
                      setSelectedVoice(next);
                      voiceRef.current = next;
                      try {
                        window.localStorage.setItem("llc.reader.voice", toStoredVoice(next));
                        window.dispatchEvent(new Event("llc:tts-prefs"));
                      } catch {
                        // ignore storage errors
                      }
                      if (wasSpeaking) {
                        setTimeout(() => startAt(resumeIdx), 0);
                      }
                    }}
                    className="select-sm"
                  >
                    <optgroup label="QwenTTS (Local Neural)">
                      {QWEN_VOICE_LIST.map((v) => (
                        <option key={`qwen:${v.id}`} value={`qwen:${v.id}`}>
                          Qwen · {v.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Google AI Studio (Gemini 3.8 TTS)">
                      {GEMINI_VOICE_LIST.map((v) => (
                        <option key={`gemini:${v.id}`} value={`gemini:${v.id}`}>
                          Gemini · {v.label}
                        </option>
                      ))}
                    </optgroup>
                    {browserVoices.length > 0 && (
                      <optgroup label="Instant Browser Voices">
                        {browserVoices.map((v) => (
                          <option key={`browser:${getBrowserVoiceId(v)}`} value={`browser:${getBrowserVoiceId(v)}`}>
                            {v.name} ({v.lang})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>
              </div>
            )}
          </PopoverMenu>

          {speaking && (
            <span className="read-aloud-progress">
              {chunkIdx + 1}/{chunks.length}
            </span>
          )}

          {error && (
            <span style={{ fontSize: "0.73rem", color: "var(--red)" }} title={error}>
              {error.slice(0, 65)}
            </span>
          )}

          {!speaking && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => setExpanded(false)}
              title="Close audio controls"
              aria-label="Close audio controls"
            >
              <X size={12} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
