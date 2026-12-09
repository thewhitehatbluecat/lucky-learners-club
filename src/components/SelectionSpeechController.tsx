"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  BookmarkPlus,
  Check,
  Headphones,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Square,
  X,
} from "lucide-react";
import {
  cleanTextForTts,
  ensureTerminalPunctuation,
  findBrowserVoice,
  splitMarkdownForQwenSpeech,
  splitTextForSpeech,
} from "@/lib/read-aloud";
import {
  isNeuralVoice,
  readPreferredTtsRate,
  readPreferredTtsVoice,
} from "@/lib/tts-voices";

interface SelectionPopupState {
  text: string;
  top: number;
  left: number;
}

/**
 * Extracts currently highlighted text from either normal DOM text selections
 * (Notes Read/Split preview, Ask Lucky answers, Source passages, PDF text) or
 * active `<textarea>` / `<input>` selections.
 */
function readCurrentAppSelection(): SelectionPopupState | null {
  if (typeof window === "undefined") return null;

  const active = document.activeElement;
  if (
    active &&
    (active.tagName === "TEXTAREA" ||
      (active.tagName === "INPUT" &&
        ["text", "search", "url"].includes((active as HTMLInputElement).type)))
  ) {
    const inputEl = active as HTMLTextAreaElement | HTMLInputElement;
    const start = inputEl.selectionStart ?? 0;
    const end = inputEl.selectionEnd ?? 0;
    if (end > start) {
      const slice = inputEl.value.slice(start, end).trim();
      if (slice.length >= 3) {
        const rect = inputEl.getBoundingClientRect();
        return {
          text: slice,
          top: Math.max(58, Math.min(window.innerHeight - 56, rect.top + 10)),
          left: Math.max(110, Math.min(window.innerWidth - 130, rect.right - 90)),
        };
      }
    }
  }

  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const text = sel.toString().trim();
  if (text.length < 3) return null;

  const range = sel.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  if (!rect || (rect.width === 0 && rect.height === 0)) return null;

  const preferredTop = rect.top - 42;
  const top =
    preferredTop >= 54
      ? preferredTop
      : Math.min(window.innerHeight - 52, rect.bottom + 10);
  const left = Math.max(105, Math.min(window.innerWidth - 115, rect.left + rect.width / 2));

  return { text, top, left };
}

interface SelectionSpeechControllerProps {
  /** Optional 1-click clip handler to save the highlighted passage straight into a Note. */
  onClipSelection?: (text: string) => Promise<void> | void;
  /** Optional 1-click handler to send the highlighted passage to Ask Lucky / Qwen. */
  onAskSelection?: (text: string) => void;
  /** Optional concise button label for clipping (e.g. "Clip p. 42"). */
  clipLabel?: string;
}

/**
 * Global Highlight-to-Speak + Clip-to-Note controller for Local Learners Club.
 * - Shows a crisp floating action bar ("Speak ⌃⌘S", "Clip to Note", "Ask Lucky") whenever text is highlighted.
 * - Also listens for Ctrl+Cmd+S (or Alt+Shift+S in regular browsers) to immediately speak
 *   the highlighted text using your active Gemini 3.8 TTS / QwenTTS / Browser voice.
 */
export default function SelectionSpeechController({
  onClipSelection,
  onAskSelection,
  clipLabel = "Clip to Note",
}: SelectionSpeechControllerProps = {}) {
  const instanceId = useId();
  const [popup, setPopup] = useState<SelectionPopupState | null>(null);
  const [clipping, setClipping] = useState(false);
  const [clippedOk, setClippedOk] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [snippetPreview, setSnippetPreview] = useState("");
  const [error, setError] = useState("");

  const sessionRef = useRef(0);
  const chunksRef = useRef<string[]>([]);
  const chunkIdxRef = useRef(0);
  const speakingRef = useRef(false);
  const pausedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const streamCtxRef = useRef<AudioContext | null>(null);
  const streamSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const popupRef = useRef<HTMLDivElement | null>(null);

  const stopStreamPlayback = useCallback(() => {
    const sources = streamSourcesRef.current;
    streamSourcesRef.current = [];
    for (const src of sources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    if (streamCtxRef.current) {
      const ctx = streamCtxRef.current;
      streamCtxRef.current = null;
      void ctx.close().catch(() => {});
    }
  }, []);

  const stopPlayback = useCallback(() => {
    sessionRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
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
  }, [stopStreamPlayback]);

  // Stop if another ReadAloudBar or SpeechifyPdfReader starts
  useEffect(() => {
    const onExclusiveStart = (ev: Event) => {
      const sender = (ev as CustomEvent<string>).detail;
      if (sender && sender !== instanceId && speakingRef.current) {
        stopPlayback();
      }
    };
    window.addEventListener("llc:tts-exclusive-start", onExclusiveStart);
    return () => {
      window.removeEventListener("llc:tts-exclusive-start", onExclusiveStart);
      stopPlayback();
    };
  }, [instanceId, stopPlayback]);

  const speakChunkAt = useCallback(
    async (index: number, sessionId: number, voice: string, rate: number) => {
      if (sessionId !== sessionRef.current) return;
      const queue = chunksRef.current;
      if (index >= queue.length) {
        stopPlayback();
        return;
      }

      chunkIdxRef.current = index;
      const phrase = queue[index];

      if (!isNeuralVoice(voice)) {
        if (typeof window === "undefined" || !("speechSynthesis" in window)) {
          stopPlayback();
          return;
        }
        const browserVoice = findBrowserVoice(
          window.speechSynthesis.getVoices(),
          voice.replace(/^browser:/, "")
        );
        const u = new SpeechSynthesisUtterance(phrase);
        u.rate = rate;
        if (browserVoice) {
          u.voice = browserVoice;
          u.lang = browserVoice.lang;
        }
        u.onend = () => {
          if (sessionId === sessionRef.current) {
            void speakChunkAt(index + 1, sessionId, voice, rate);
          }
        };
        u.onerror = () => {
          if (sessionId === sessionRef.current) stopPlayback();
        };
        window.speechSynthesis.speak(u);
        return;
      }

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const isGeminiVoice = voice.startsWith("gemini:");
      const voiceParam = isGeminiVoice ? voice : voice.replace(/^qwen:/, "");

      try {
        // Low-latency live PCM streaming at 1.0x speed
        if (Math.abs(rate - 1.0) < 0.01 && typeof window !== "undefined") {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            if (ctx.state === "suspended") await ctx.resume().catch(() => {});
            if (ctx.state === "running" && sessionId === sessionRef.current) {
              stopStreamPlayback();
              streamCtxRef.current = ctx;
              setGenerating(true);

              const res = await fetch("/api/tts", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: ctrl.signal,
                body: JSON.stringify({
                  text: ensureTerminalPunctuation(phrase),
                  voice: voiceParam,
                  stream: true,
                  priority: "now",
                }),
              });

              if (res.ok && res.body) {
                const sampleRate = Math.max(
                  8000,
                  Number(res.headers.get("x-audio-sample-rate")) || 24000
                );
                const reader = res.body.getReader();
                let carry: number | null = null;
                let started = false;
                let nextTime = 0;
                let lastSrc: AudioBufferSourceNode | null = null;

                while (true) {
                  const { done, value } = await reader.read();
                  if (sessionId !== sessionRef.current || ctrl.signal.aborted) {
                    void reader.cancel().catch(() => {});
                    stopStreamPlayback();
                    return;
                  }
                  if (done) break;
                  if (!value || value.byteLength === 0) continue;

                  let raw = value;
                  if (carry !== null) {
                    const merged = new Uint8Array(value.byteLength + 1);
                    merged[0] = carry;
                    merged.set(value, 1);
                    carry = null;
                    raw = merged;
                  }
                  let usable = raw.byteLength;
                  if (usable % 2 === 1) {
                    carry = raw[usable - 1];
                    usable -= 1;
                  }
                  if (usable < 2) continue;

                  const samples = usable >> 1;
                  const view = new DataView(raw.buffer, raw.byteOffset, usable);
                  const buf = ctx.createBuffer(1, samples, sampleRate);
                  const ch = buf.getChannelData(0);
                  for (let i = 0; i < samples; i++) {
                    ch[i] = view.getInt16(i * 2, true) / 32768;
                  }
                  const src = ctx.createBufferSource();
                  src.buffer = buf;
                  src.connect(ctx.destination);
                  const startAt = Math.max(ctx.currentTime + 0.012, nextTime);
                  src.start(startAt);
                  nextTime = startAt + buf.duration;
                  streamSourcesRef.current.push(src);
                  lastSrc = src;

                  if (!started) {
                    started = true;
                    setGenerating(false);
                  }
                }

                if (started) {
                  const advance = () => {
                    if (sessionId !== sessionRef.current) return;
                    stopStreamPlayback();
                    void speakChunkAt(index + 1, sessionId, voice, rate);
                  };
                  if (lastSrc && nextTime > ctx.currentTime + 0.01) {
                    lastSrc.onended = advance;
                  } else {
                    advance();
                  }
                  return;
                }
              }
              stopStreamPlayback();
            } else {
              void ctx.close().catch(() => {});
            }
          }
        }

        // Unary WAV fallback (also used for custom playback speeds != 1.0x)
        setGenerating(true);
        const res = await fetch("/api/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: ctrl.signal,
          body: JSON.stringify({
            text: phrase,
            voice: voiceParam,
            speed: 1.0,
            priority: "now",
          }),
        });
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.error || `TTS HTTP ${res.status}`);
        }
        const blob = await res.blob();
        if (sessionId !== sessionRef.current) return;

        const nextUrl = URL.createObjectURL(blob);
        const audio = new Audio(nextUrl);
        audio.preservesPitch = true;
        audio.playbackRate = rate;

        if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = nextUrl;
        audioRef.current = audio;

        audio.onended = () => {
          if (sessionId === sessionRef.current) {
            void speakChunkAt(index + 1, sessionId, voice, rate);
          }
        };
        audio.onerror = () => {
          if (sessionId === sessionRef.current) {
            stopPlayback();
            setError("Could not play highlighted speech.");
          }
        };

        setGenerating(false);
        await audio.play();
      } catch (err) {
        if (sessionId !== sessionRef.current || (err as Error).name === "AbortError") return;
        stopPlayback();
        setError((err as Error).message || "Speech generation failed.");
      }
    },
    [stopPlayback, stopStreamPlayback]
  );

  const speakTextNow = useCallback(
    (rawText: string) => {
      const cleaned = rawText.trim();
      if (!cleaned) return;
      const voice = readPreferredTtsVoice();
      const rate = readPreferredTtsRate();
      const isGemini = voice.startsWith("gemini:");
      const queue = isGemini
        ? splitMarkdownForQwenSpeech(cleaned, 4600, 4600)
        : isNeuralVoice(voice)
        ? splitMarkdownForQwenSpeech(cleaned, 145, 240)
        : splitTextForSpeech(cleanTextForTts(cleaned), 240);

      if (queue.length === 0) return;

      stopPlayback();
      window.dispatchEvent(new CustomEvent("llc:tts-exclusive-start", { detail: instanceId }));

      const mySession = sessionRef.current;
      chunksRef.current = queue;
      chunkIdxRef.current = 0;
      speakingRef.current = true;
      pausedRef.current = false;
      setSpeaking(true);
      setPaused(false);
      setError("");
      setPopup(null);
      setSnippetPreview(
        cleaned.replace(/\s+/g, " ").slice(0, 68) + (cleaned.length > 68 ? "…" : "")
      );

      void speakChunkAt(0, mySession, voice, rate);
    },
    [instanceId, speakChunkAt, stopPlayback]
  );

  // Track text highlighting & wire Ctrl+Cmd+S / Alt+Shift+S shortcut inside the web app
  useEffect(() => {
    let debounceTimer: number | null = null;

    const refreshSelection = (ev?: Event) => {
      if (ev?.target && popupRef.current?.contains(ev.target as Node)) return;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        const next = readCurrentAppSelection();
        setPopup(next);
      }, 90);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const isSpeakShortcut =
        (e.ctrlKey && e.metaKey && !e.altKey && key === "s") ||
        (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && key === "s");

      if (!isSpeakShortcut) return;
      const current = readCurrentAppSelection();
      if (current?.text) {
        e.preventDefault();
        speakTextNow(current.text);
      }
    };

    const onScroll = () => setPopup(null);

    document.addEventListener("mouseup", refreshSelection);
    document.addEventListener("keyup", refreshSelection);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);

    return () => {
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      document.removeEventListener("mouseup", refreshSelection);
      document.removeEventListener("keyup", refreshSelection);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [speakTextNow]);

  function handleTogglePause() {
    if (!speaking) return;
    if (generating) {
      stopPlayback();
      return;
    }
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
    if (audioRef.current) {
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
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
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
  }

  return (
    <>
      {popup && (
        <div
          ref={popupRef}
          className="selection-speak-popover"
          style={{ top: popup.top, left: popup.left }}
          role="toolbar"
          aria-label="Highlighted text actions"
          onMouseDown={(e) => {
            // Preserve the user's highlight until click fires
            e.preventDefault();
          }}
        >
          <button
            type="button"
            className="selection-speak-btn"
            onClick={() => speakTextNow(popup.text)}
            title="Speak highlighted text aloud (⌃⌘S)"
          >
            <Headphones size={13} />
            <span>Speak</span>
            <kbd>⌃⌘S</kbd>
          </button>

          {onClipSelection && (
            <>
              <span className="selection-speak-sep" aria-hidden="true" />
              <button
                type="button"
                className="selection-speak-btn"
                disabled={clipping}
                onClick={async () => {
                  const quote = popup.text;
                  setClipping(true);
                  try {
                    await onClipSelection(quote);
                    setClippedOk(true);
                    setTimeout(() => {
                      setClippedOk(false);
                      setPopup(null);
                    }, 850);
                  } catch (err) {
                    setError((err as Error).message || "Could not clip selection to Note.");
                  } finally {
                    setClipping(false);
                  }
                }}
                title="Save highlighted passage as a cited blockquote in your Note"
              >
                {clipping ? (
                  <Loader2 size={13} className="llc-spin" />
                ) : clippedOk ? (
                  <Check size={13} style={{ color: "var(--accent)" }} />
                ) : (
                  <BookmarkPlus size={13} />
                )}
                <span>{clippedOk ? "Clipped!" : clipLabel}</span>
              </button>
            </>
          )}

          {onAskSelection && (
            <>
              <span className="selection-speak-sep" aria-hidden="true" />
              <button
                type="button"
                className="selection-speak-btn"
                onClick={() => {
                  const quote = popup.text;
                  setPopup(null);
                  onAskSelection(quote);
                }}
                title="Explain or analyze this highlighted passage with Qwen"
              >
                <MessageSquare size={13} />
                <span>Ask Qwen</span>
              </button>
            </>
          )}
        </div>
      )}

      {(speaking || error) && (
        <div className="selection-speak-dock" role="status" aria-live="polite">
          {speaking ? (
            <>
              {generating ? (
                <Loader2 size={14} className="llc-spin" style={{ color: "var(--accent)" }} />
              ) : (
                <Headphones size={14} style={{ color: "var(--accent)" }} />
              )}
              <span className="selection-speak-snippet" title={snippetPreview}>
                {generating ? "Preparing voice…" : paused ? `Paused · ${snippetPreview}` : snippetPreview}
              </span>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={handleTogglePause}
                aria-label={paused ? "Resume speaking selection" : "Pause speaking selection"}
              >
                {paused ? <Play size={13} /> : <Pause size={13} />}
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={stopPlayback}
                aria-label="Stop speaking selection"
              >
                <Square size={12} />
              </button>
            </>
          ) : (
            <>
              <span className="selection-speak-snippet" style={{ color: "var(--danger)" }}>
                {error}
              </span>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setError("")}
                aria-label="Dismiss speech error"
              >
                <X size={13} />
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
}
