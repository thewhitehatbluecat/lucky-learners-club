"use client";

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Headphones,
  Loader2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import PopoverMenu from "./PopoverMenu";
import {
  alignSpanStepsToWavPauses,
  buildNeuralUtteranceSpan,
  buildPdfPageSpeechMap,
  buildTextPageSpeechMap,
  buildWeightedWordTimeline,
  detectWavSpeechBounds,
  encodePcm16ChunksToWavBuffer,
  findStepSeekFraction,
  findWordIndexAtChar,
  findWordIndexAtProgress,
  flattenPageSentencesWindow,
  GEMINI_FAST_START_CHARS,
  GEMINI_READER_BATCH_CHARS,
  GEMINI_READER_SOFT_MIN_CHARS,
  paginateTextForReader,
  type NeuralUtteranceSpan,
  type NeuralUtteranceStep,
  type PdfFontStyleLike,
  type PdfTextItemLike,
  type PdfViewportLike,
  type SpeechSentence,
  type WavSpeechBounds,
} from "@/lib/pdf-speechify";
import {
  ensureTerminalPunctuation,
  findBrowserVoice,
  getBrowserVoiceId,
  listWorkingBrowserVoices,
  markBrowserVoiceBroken,
} from "@/lib/read-aloud";
import { hashScreenCaptureText } from "@/lib/screen-capture";
import { GEMINI_VOICE_LIST, isNeuralVoice, QWEN_VOICE_LIST } from "@/lib/tts-voices";

export interface ReaderPageReferenceState {
  currentPage: number;
  totalPages: number;
  extractPagesText: (
    startPage: number,
    endPage: number
  ) => Promise<Array<{ pageNumber: number; text: string }>>;
}

interface SpeechifyPdfReaderProps {
  title: string;
  pdfUrl?: string | null;
  pdfData?: Uint8Array | null;
  fallbackText?: string;
  screenCaptureMode?: boolean;
  initialPage?: number;
  externalJumpPage?: { page: number; requestId: number } | null;
  autoPlayRequestId?: number;
  externalCommand?: { action: "togglePause" | "stop" | "play"; requestId: number } | null;
  onPlaybackStateChange?: (state: { playing: boolean; paused: boolean; generating: boolean }) => void;
  onPageReferenceChange?: (state: ReaderPageReferenceState) => void;
  onPageProgressChange?: (page: number) => void;
  onQuickAskGemma?: (prompt: string, startPage: number, endPage: number) => void;
}

interface PdfJsPage {
  getViewport: (scale: number) => PdfViewportLike;
  render: (params: {
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfViewportLike;
  }) => { promise?: Promise<void>; cancel?: () => void };
  getTextContent: (opts?: {
    normalizeWhitespace?: boolean;
    disableCombineTextItems?: boolean;
  }) => Promise<{
    items: PdfTextItemLike[];
    styles?: Record<string, PdfFontStyleLike>;
  }>;
}

interface PdfJsDocument {
  numPages: number;
  getPage: (pageNumber: number) => Promise<PdfJsPage>;
  destroy?: () => void;
}

interface PdfJsLib {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (src: string | { url?: string; data?: Uint8Array }) => {
    promise: Promise<PdfJsDocument>;
    then?: (onResolve: (doc: PdfJsDocument) => void, onReject: (err: unknown) => void) => void;
  };
}

declare global {
  interface Window {
    pdfjsLib?: PdfJsLib;
  }
}

let pdfJsLoadPromise: Promise<PdfJsLib> | null = null;
let measureCanvasCtx: CanvasRenderingContext2D | null = null;

function getBrowserTextWidthMeasurer(): ((text: string, fontCss: string) => number) | undefined {
  if (typeof document === "undefined") return undefined;
  return (text: string, fontCss: string): number => {
    if (!text) return 0;
    if (!measureCanvasCtx) {
      const offscreen = document.createElement("canvas");
      measureCanvasCtx = offscreen.getContext("2d");
    }
    if (!measureCanvasCtx) return 0;
    if (measureCanvasCtx.font !== fontCss) {
      measureCanvasCtx.font = fontCss;
    }
    return measureCanvasCtx.measureText(text).width;
  };
}

function ensurePdfJsLoaded(): Promise<PdfJsLib> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Browser required for PDF rendering."));
  }
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.js";
    return Promise.resolve(window.pdfjsLib);
  }
  if (pdfJsLoadPromise) return pdfJsLoadPromise;

  pdfJsLoadPromise = new Promise<PdfJsLib>((resolve, reject) => {
    const existing = document.querySelector(
      'script[data-pdfjs="local"]'
    ) as HTMLScriptElement | null;
    if (existing && window.pdfjsLib) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.js";
      resolve(window.pdfjsLib);
      return;
    }
    const script = document.createElement("script");
    script.src = "/pdfjs/pdf.js";
    script.async = true;
    script.dataset.pdfjs = "local";
    script.onload = () => {
      if (window.pdfjsLib) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.js";
        resolve(window.pdfjsLib);
      } else {
        pdfJsLoadPromise = null;
        reject(new Error("Could not initialize local PDF engine."));
      }
    };
    script.onerror = () => {
      pdfJsLoadPromise = null;
      reject(new Error("Could not load local /pdfjs/pdf.js script."));
    };
    document.head.appendChild(script);
  });

  return pdfJsLoadPromise;
}

interface RawPdfPageCacheEntry {
  baseWidth: number;
  baseHeight: number;
  items: PdfTextItemLike[];
  styles?: Record<string, PdfFontStyleLike>;
}

interface PageSpeechEntry {
  pageNumber: number;
  zoom: number;
  width: number;
  height: number;
  sentences: SpeechSentence[];
  plainText: string;
}

interface SynthesizedSpanEntry {
  cacheKey: string;
  voiceKey: string;
  /** Text/document the span's word positions belong to (never replay audio across different text). */
  docKey: string;
  span: NeuralUtteranceSpan;
  alignedSteps: NeuralUtteranceStep[];
  blobUrl: string;
  bounds: WavSpeechBounds | null;
}

interface ScrollablePdfPageCardProps {
  pdfDoc: PdfJsDocument;
  pageNumber: number;
  zoom: number;
  estWidth: number;
  estHeight: number;
  ensurePageSpeechAtZoom: (pageNumber: number, targetZoom: number) => Promise<PageSpeechEntry>;
  onPageMeasured: (pageNumber: number, baseWidth: number, baseHeight: number) => void;
  registerWordEl: (wordId: string, el: HTMLElement | null) => void;
  registerSentenceLineEl: (sentKey: string, lineIdx: number, el: HTMLElement | null) => void;
  onHoverSentenceKey: (sentKey: string | null) => void;
  onClickWord: (pageNumber: number, pageSentenceIdx: number, wordIdx: number) => void;
}

const ScrollablePdfPageCard = React.memo(function ScrollablePdfPageCard({
  pdfDoc,
  pageNumber,
  zoom,
  estWidth,
  estHeight,
  ensurePageSpeechAtZoom,
  onPageMeasured,
  registerWordEl,
  registerSentenceLineEl,
  onHoverSentenceKey,
  onClickWord,
}: ScrollablePdfPageCardProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pageSpeech, setPageSpeech] = useState<PageSpeechEntry | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({
    width: estWidth,
    height: estHeight,
  });

  useEffect(() => {
    let cancelled = false;
    let renderTask: { promise?: Promise<void>; cancel?: () => void } | null = null;

    (async () => {
      try {
        const [page, speechEntry] = await Promise.all([
          pdfDoc.getPage(pageNumber),
          ensurePageSpeechAtZoom(pageNumber, zoom),
        ]);
        if (cancelled) return;

        const baseVp = page.getViewport(1.0);
        if (Number.isFinite(baseVp.width) && baseVp.width > 0 && Number.isFinite(baseVp.height)) {
          onPageMeasured(pageNumber, baseVp.width, baseVp.height);
        }

        const viewport = page.getViewport(zoom);
        if (!Number.isFinite(viewport.width) || viewport.width <= 0) return;

        setSize({ width: viewport.width, height: viewport.height });
        setPageSpeech(speechEntry);

        const canvas = canvasRef.current;
        if (canvas) {
          const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${viewport.width}px`;
          canvas.style.height = `${viewport.height}px`;

          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            renderTask = page.render({ canvasContext: ctx, viewport });
            await (renderTask.promise ?? (renderTask as unknown as Promise<void>));
          }
        }
      } catch {
        // ignore cancelled render during fast scroll or zoom
      }
    })();

    return () => {
      cancelled = true;
      renderTask?.cancel?.();
    };
  }, [pdfDoc, pageNumber, zoom, ensurePageSpeechAtZoom, onPageMeasured]);

  const width = pageSpeech?.width || size.width || estWidth;
  const height = pageSpeech?.height || size.height || estHeight;
  const pageSentences = pageSpeech?.sentences || [];

  return (
    <div className="pdf-page-frame" style={{ width, height }}>
      <canvas ref={canvasRef} className="pdf-page-canvas" />

      <div
        className="pdf-word-overlay"
        style={{ width, height }}
        onPointerLeave={() => onHoverSentenceKey(null)}
      >
        {/* Layer 1: Continuous per-line section highlight ribbons */}
        {pageSentences.map((sentence) => {
          const sIdx = sentence.pageSentenceIndex ?? sentence.index;
          const sentKey = `${pageNumber}:${sIdx}`;
          return sentence.lines.map((line, lIdx) => (
            <span
              key={`sl_${pageNumber}_${sIdx}_${lIdx}`}
              ref={(el) => registerSentenceLineEl(sentKey, lIdx, el)}
              aria-hidden="true"
              className={`pdf-sentence-line${lIdx === 0 ? " is-first-line" : ""}`}
              style={{
                left: `${line.left - 3}px`,
                top: `${line.top - 1}px`,
                width: `${line.width + 6}px`,
                height: `${line.height + 2}px`,
              }}
            />
          ));
        })}

        {/* Layer 2: Gap-bridged pointer hitboxes + glyph-tight word highlighter ink */}
        {pageSentences.map((sentence) => {
          const sIdx = sentence.pageSentenceIndex ?? sentence.index;
          const sentKey = `${pageNumber}:${sIdx}`;
          return sentence.words.map((w) => {
            const hitLeft = w.hitLeft ?? w.left - 1.5;
            const hitWidth = w.hitWidth ?? w.width + 3;
            const inkOffsetLeft = Number((w.left - 1.5 - hitLeft).toFixed(2));
            const inkWidth = Number((w.width + 3).toFixed(2));
            return (
              <span
                key={w.id}
                ref={(el) => registerWordEl(w.id, el)}
                role="button"
                tabIndex={-1}
                aria-label={w.word}
                onPointerEnter={() => onHoverSentenceKey(sentKey)}
                onClick={() => onClickWord(pageNumber, sIdx, w.sentenceWordIndex)}
                className="pdf-word-box"
                style={{
                  left: `${hitLeft}px`,
                  top: `${w.top - 1}px`,
                  width: `${hitWidth}px`,
                  height: `${w.height + 2}px`,
                }}
              >
                <span
                  aria-hidden="true"
                  className="pdf-word-ink"
                  style={{
                    left: `${inkOffsetLeft}px`,
                    width: `${inkWidth}px`,
                  }}
                />
              </span>
            );
          });
        })}
      </div>

      <span className="pdf-page-badge" aria-hidden="true">
        {pageNumber}
      </span>
    </div>
  );
});

export default function SpeechifyPdfReader({
  title,
  pdfUrl,
  pdfData,
  fallbackText = "",
  screenCaptureMode = false,
  initialPage = 1,
  externalJumpPage,
  autoPlayRequestId = 0,
  externalCommand = null,
  onPlaybackStateChange,
  onPageReferenceChange,
  onPageProgressChange,
  onQuickAskGemma,
}: SpeechifyPdfReaderProps) {
  const onPageProgressChangeRef = useRef(onPageProgressChange);
  onPageProgressChangeRef.current = onPageProgressChange;
  const screenCaptureModeRef = useRef<boolean>(screenCaptureMode);
  screenCaptureModeRef.current = screenCaptureMode;

  const [pdfDoc, setPdfDoc] = useState<PdfJsDocument | null>(null);
  const [pdfMode, setPdfMode] = useState<boolean>(Boolean(pdfUrl || pdfData));
  const [loadingDoc, setLoadingDoc] = useState<boolean>(Boolean(pdfUrl || pdfData));
  const [pdfLoadNotice, setPdfLoadNotice] = useState<string>("");

  const virtualTextPages = useMemo(
    () => paginateTextForReader(fallbackText || "", screenCaptureMode ? 6000 : 1650),
    [fallbackText, screenCaptureMode]
  );
  // Cached audio spans store word POSITIONS, so they may only be replayed for the same text
  const textDocKey = useMemo(() => `txt:${hashScreenCaptureText(fallbackText || "")}`, [fallbackText]);
  const docKeyRef = useRef<string>(textDocKey);
  docKeyRef.current = pdfMode ? "pdf" : textDocKey;
  const lastFallbackTextRef = useRef<string | null>(null);

  const totalPages = pdfMode && pdfDoc ? pdfDoc.numPages : Math.max(1, virtualTextPages.length);
  const [currentPage, setCurrentPage] = useState<number>(Math.max(1, initialPage));
  const [pageInput, setPageInput] = useState<string>(String(Math.max(1, initialPage)));
  const pageInputFocusedRef = useRef<boolean>(false);
  const [zoom, setZoom] = useState<number>(1.22);
  const userZoomedRef = useRef<boolean>(false);
  const [defaultBaseSize, setDefaultBaseSize] = useState<{ width: number; height: number }>({
    width: 612,
    height: 792,
  });
  const basePageSizesRef = useRef<Map<number, { width: number; height: number }>>(new Map());
  const [, bumpBaseSizesVersion] = useState<number>(0);

  // Virtualized scrollable PDF window around viewport + active speaking page
  const [visibleRange, setVisibleRange] = useState<{ start: number; end: number }>(() => {
    const startPg = Math.max(1, initialPage);
    return { start: Math.max(1, startPg - 1), end: startPg + 3 };
  });
  const [speakingPage, setSpeakingPage] = useState<number>(Math.max(1, initialPage));

  // Playback & voice state
  const readerInstanceId = useId();
  const [googleVoices, setGoogleVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoice, setSelectedVoice] = useState<string>("qwen:Ryan");
  const [geminiModel, setGeminiModel] = useState<string>("gemini-3.8-flash-lite-tts");
  const [rate, setRate] = useState<number>(1.0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [paused, setPaused] = useState<boolean>(false);
  const [generatingAudio, setGeneratingAudio] = useState<boolean>(false);
  const [ttsError, setTtsError] = useState<string>("");
  const [hasReadableText, setHasReadableText] = useState<boolean>(true);

  const lastAutoPlayIdRef = useRef<number>(0);
  const lastExternalCmdIdRef = useRef<number>(0);
  const initialScrollDoneRef = useRef<boolean>(false);
  const programmaticScrollUntilRef = useRef<number>(0);
  const progressSaveTimerRef = useRef<number | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageSlotMapRef = useRef<Map<number, HTMLElement>>(new Map());
  const tickerWordRef = useRef<HTMLSpanElement | null>(null);

  // Direct DOM highlight maps (zero React re-renders during 60fps word & sentence sync)
  const wordElemMapRef = useRef<Map<string, HTMLElement>>(new Map());
  const sentenceLineMapRef = useRef<Map<string, HTMLElement[]>>(new Map());
  const textSentenceMapRef = useRef<Map<string, HTMLElement>>(new Map());
  const hoveredSentenceKeyRef = useRef<string | null>(null);
  const highlightedWordElRef = useRef<HTMLElement | null>(null);
  const highlightedWordIdRef = useRef<string | null>(null);
  const activeSentenceKeyDomRef = useRef<string | null>(null);

  // Reading cursor: (pageNumber, pageSentenceIdx, wordIdx)
  const cursorRef = useRef<{ page: number; sIdx: number; wIdx: number }>({
    page: Math.max(1, initialPage),
    sIdx: 0,
    wIdx: 0,
  });
  const userScrolledWhileIdleRef = useRef<boolean>(false);

  const playingRef = useRef<boolean>(false);
  const pausedRef = useRef<boolean>(false);
  const rateRef = useRef<number>(rate);
  const voiceRef = useRef<string>(selectedVoice);
  const geminiModelRef = useRef<string>(geminiModel);
  const currentPageRef = useRef<number>(currentPage);
  const totalPagesRef = useRef<number>(totalPages);
  const zoomRef = useRef<number>(zoom);
  const lastScrollAtRef = useRef<number>(0);
  const scrollRafRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const sessionRef = useRef<number>(0);

  // Per-page text & speech caches
  const rawPdfCacheRef = useRef<Map<number, Promise<RawPdfPageCacheEntry>>>(new Map());
  const pageSpeechCacheRef = useRef<Map<string, PageSpeechEntry>>(new Map());
  const pageTextCacheRef = useRef<Map<number, string>>(new Map());

  // Browser speech synthesis refs
  const googleUnitsPerSecRef = useRef<number>(17.5);
  const neuralUnitsPerSecRef = useRef<number>(18.2);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const speakDelayTimerRef = useRef<number | null>(null);
  const googlePauseStateRef = useRef<{ pausedAt: number | null; totalPausedMs: number }>({
    pausedAt: null,
    totalPausedMs: 0,
  });

  // Neural TTS audio, live PCM Web Audio streamer, prefetch & intra-span seek cache
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioSpanRef = useRef<SynthesizedSpanEntry | null>(null);
  const streamCtxRef = useRef<AudioContext | null>(null);
  const streamSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const preloadedAudioRef = useRef<{
    key: string;
    audio: HTMLAudioElement;
    entry: SynthesizedSpanEntry;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const prefetchAbortRef = useRef<AbortController | null>(null);
  const prefetchInflightKeyRef = useRef<string | null>(null);
  const prefetchCacheRef = useRef<
    Map<
      string,
      Promise<{
        blob: Blob;
        bounds: WavSpeechBounds | null;
      }>
    >
  >(new Map());
  const synthesizedSpansCacheRef = useRef<SynthesizedSpanEntry[]>([]);

  // Observed Gemini synthesis throughput (text chars per wall-clock second) for just-in-time prefetch
  const geminiGenCharsPerSecRef = useRef<number>(140);

  playingRef.current = playing;
  pausedRef.current = paused;
  rateRef.current = rate;
  voiceRef.current = selectedVoice;
  geminiModelRef.current = geminiModel;
  currentPageRef.current = currentPage;
  totalPagesRef.current = totalPages;
  zoomRef.current = zoom;

  const rememberSynthesizedSpan = useCallback((entry: SynthesizedSpanEntry) => {
    const list = synthesizedSpansCacheRef.current;
    const existingIdx = list.findIndex((e) => e.cacheKey === entry.cacheKey);
    if (existingIdx !== -1) {
      const prev = list[existingIdx];
      if (prev.blobUrl !== entry.blobUrl && activeAudioSpanRef.current?.blobUrl !== prev.blobUrl) {
        URL.revokeObjectURL(prev.blobUrl);
      }
      list.splice(existingIdx, 1);
    }
    list.push(entry);
    while (list.length > 14) {
      const oldest = list.shift()!;
      if (
        activeAudioSpanRef.current?.blobUrl !== oldest.blobUrl &&
        preloadedAudioRef.current?.entry.blobUrl !== oldest.blobUrl
      ) {
        URL.revokeObjectURL(oldest.blobUrl);
      }
    }
  }, []);

  const clearAllSynthesizedSpans = useCallback(() => {
    for (const item of synthesizedSpansCacheRef.current) {
      URL.revokeObjectURL(item.blobUrl);
    }
    synthesizedSpansCacheRef.current = [];
  }, []);

  // Restore & sync preferred voice, speed, and Gemini model across the app
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncPrefs = () => {
      try {
        const rawVoice = window.localStorage.getItem("llc.reader.voice");
        const normalizedVoice =
          rawVoice && rawVoice.startsWith("browser:")
            ? `google:${rawVoice.slice(8)}`
            : rawVoice;
        if (
          normalizedVoice &&
          (normalizedVoice.startsWith("qwen:") ||
            normalizedVoice.startsWith("gemini:") ||
            normalizedVoice.startsWith("google:")) &&
          !playingRef.current
        ) {
          setSelectedVoice(normalizedVoice);
          voiceRef.current = normalizedVoice;
        }
        const savedRate = Number(window.localStorage.getItem("llc.reader.rate"));
        if (Number.isFinite(savedRate) && savedRate >= 0.5 && savedRate <= 3 && !playingRef.current) {
          setRate(savedRate);
          rateRef.current = savedRate;
        }
      } catch {
        // ignore storage restrictions
      }
    };
    syncPrefs();
    window.addEventListener("llc:tts-prefs", syncPrefs);

    // Sync active Gemini TTS model tier from workspace status
    void fetch("/api/tts", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.gemini?.model) {
          setGeminiModel(String(d.gemini.model));
          geminiModelRef.current = String(d.gemini.model);
        }
      })
      .catch(() => {});

    return () => window.removeEventListener("llc:tts-prefs", syncPrefs);
  }, []);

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
    (
      audio as HTMLAudioElement & { webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean }
    ).webkitPreservesPitch = true;
    (audio as HTMLAudioElement & { mozPreservesPitch?: boolean }).mozPreservesPitch = true;
    audio.playbackRate = nextRate;
  }, []);

  const clearPreloadedAudio = useCallback(() => {
    if (preloadedAudioRef.current) {
      const { audio } = preloadedAudioRef.current;
      audio.pause();
      audio.removeAttribute("src");
      preloadedAudioRef.current = null;
    }
  }, []);

  const clearSyncLoop = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  const setHoveredSentenceDom = useCallback((nextKey: string | null) => {
    const prevKey = hoveredSentenceKeyRef.current;
    if (prevKey === nextKey) return;
    if (prevKey !== null) {
      const prevLines = sentenceLineMapRef.current.get(prevKey);
      if (prevLines) {
        for (const el of prevLines) if (el) el.classList.remove("is-sentence-hovered");
      }
    }
    hoveredSentenceKeyRef.current = nextKey;
    if (nextKey !== null) {
      const nextLines = sentenceLineMapRef.current.get(nextKey);
      if (nextLines) {
        for (const el of nextLines) if (el) el.classList.add("is-sentence-hovered");
      }
    }
  }, []);

  const setActiveSentenceDom = useCallback((nextKey: string | null) => {
    const prevKey = activeSentenceKeyDomRef.current;
    if (prevKey === nextKey) return;
    if (prevKey !== null) {
      const prevLines = sentenceLineMapRef.current.get(prevKey);
      if (prevLines) {
        for (const el of prevLines) if (el) el.classList.remove("is-sentence-active");
      }
      const prevTextSent = textSentenceMapRef.current.get(prevKey);
      if (prevTextSent) prevTextSent.classList.remove("is-sentence-active");
    }
    activeSentenceKeyDomRef.current = nextKey;
    if (nextKey !== null) {
      const nextLines = sentenceLineMapRef.current.get(nextKey);
      if (nextLines) {
        for (const el of nextLines) if (el) el.classList.add("is-sentence-active");
      }
      const nextTextSent = textSentenceMapRef.current.get(nextKey);
      if (nextTextSent) nextTextSent.classList.add("is-sentence-active");
    }
  }, []);

  const clearHighlightedWordDom = useCallback(() => {
    if (highlightedWordElRef.current) {
      highlightedWordElRef.current.classList.remove("is-word-active");
      highlightedWordElRef.current = null;
    }
    highlightedWordIdRef.current = null;
    setActiveSentenceDom(null);
    if (tickerWordRef.current) {
      tickerWordRef.current.textContent = "";
    }
  }, [setActiveSentenceDom]);

  const scheduleProgressSave = useCallback((page: number) => {
    if (progressSaveTimerRef.current !== null) {
      window.clearTimeout(progressSaveTimerRef.current);
    }
    progressSaveTimerRef.current = window.setTimeout(() => {
      progressSaveTimerRef.current = null;
      onPageProgressChangeRef.current?.(page);
    }, 260);
  }, []);

  const applyActiveWordDom = useCallback(
    (pageNumber: number, pageSentenceIdx: number, wIdx: number, highlightVisible: boolean) => {
      cursorRef.current = { page: pageNumber, sIdx: pageSentenceIdx, wIdx };
      userScrolledWhileIdleRef.current = false;

      if (pageNumber !== currentPageRef.current) {
        currentPageRef.current = pageNumber;
        setCurrentPage(pageNumber);
        setSpeakingPage(pageNumber);
        if (!pageInputFocusedRef.current) {
          setPageInput(String(pageNumber));
        }
        scheduleProgressSave(pageNumber);
      } else {
        setSpeakingPage((prev) => (prev === pageNumber ? prev : pageNumber));
      }

      if (!highlightVisible) {
        clearHighlightedWordDom();
        return;
      }

      const sentKey = `${pageNumber}:${pageSentenceIdx}`;
      setActiveSentenceDom(sentKey);

      const wordId = `p${pageNumber}_w_${pageSentenceIdx}_${wIdx}`;
      highlightedWordIdRef.current = wordId;
      const nextEl = wordElemMapRef.current.get(wordId) || null;

      if (highlightedWordElRef.current && highlightedWordElRef.current !== nextEl) {
        highlightedWordElRef.current.classList.remove("is-word-active");
      }
      if (nextEl && !nextEl.classList.contains("is-word-active")) {
        nextEl.classList.add("is-word-active");
      }
      highlightedWordElRef.current = nextEl;

      const cachedEntry = pageSpeechCacheRef.current.get(`${pageNumber}@${zoomRef.current}`);
      const wordText =
        cachedEntry?.sentences[pageSentenceIdx]?.words[wIdx]?.word ||
        nextEl?.getAttribute("aria-label") ||
        nextEl?.textContent ||
        "";
      if (tickerWordRef.current && wordText) {
        tickerWordRef.current.textContent = wordText;
      }

      // Smooth continuous auto-scroll across words and across page boundaries
      const now = performance.now();
      if (!pausedRef.current && now - lastScrollAtRef.current > 280) {
        const container = scrollContainerRef.current;
        const targetEl = nextEl || pageSlotMapRef.current.get(pageNumber) || null;
        if (container && targetEl) {
          const elRect = targetEl.getBoundingClientRect();
          const cRect = container.getBoundingClientRect();
          const topMargin = 88;
          const bottomMargin = 110;
          if (elRect.top < cRect.top + topMargin || elRect.bottom > cRect.bottom - bottomMargin) {
            lastScrollAtRef.current = now;
            programmaticScrollUntilRef.current = now + 520;
            targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        }
      }
    },
    [clearHighlightedWordDom, setActiveSentenceDom, scheduleProgressSave]
  );

  const registerWordEl = useCallback((wordId: string, el: HTMLElement | null) => {
    if (el) {
      wordElemMapRef.current.set(wordId, el);
      if (playingRef.current && highlightedWordIdRef.current === wordId) {
        if (highlightedWordElRef.current && highlightedWordElRef.current !== el) {
          highlightedWordElRef.current.classList.remove("is-word-active");
        }
        el.classList.add("is-word-active");
        highlightedWordElRef.current = el;
      }
    } else {
      wordElemMapRef.current.delete(wordId);
      if (highlightedWordElRef.current && highlightedWordIdRef.current === wordId) {
        highlightedWordElRef.current = null;
      }
    }
  }, []);

  const registerSentenceLineEl = useCallback(
    (sentKey: string, lineIdx: number, el: HTMLElement | null) => {
      if (el) {
        const arr = sentenceLineMapRef.current.get(sentKey) || [];
        arr[lineIdx] = el;
        sentenceLineMapRef.current.set(sentKey, arr);
        if (activeSentenceKeyDomRef.current === sentKey) {
          el.classList.add("is-sentence-active");
        }
        if (hoveredSentenceKeyRef.current === sentKey) {
          el.classList.add("is-sentence-hovered");
        }
      } else if (lineIdx === 0) {
        sentenceLineMapRef.current.delete(sentKey);
      }
    },
    []
  );

  const stopSpeech = useCallback(
    (resetCursor = false) => {
      sessionRef.current += 1;
      clearSyncLoop();
      clearHighlightedWordDom();
      googlePauseStateRef.current = { pausedAt: null, totalPausedMs: 0 };
      abortRef.current?.abort();
      abortRef.current = null;
      prefetchAbortRef.current?.abort();
      prefetchAbortRef.current = null;
      prefetchInflightKeyRef.current = null;
      clearPreloadedAudio();
      stopStreamPlayback();

      if (audioRef.current) {
        audioRef.current.ontimeupdate = null;
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
        audioRef.current = null;
      }
      activeAudioSpanRef.current = null;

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
      playingRef.current = false;
      pausedRef.current = false;
      setPlaying(false);
      setPaused(false);
      setGeneratingAudio(false);
      if (resetCursor) {
        cursorRef.current = { page: currentPageRef.current, sIdx: 0, wIdx: 0 };
      }
    },
    [clearSyncLoop, clearHighlightedWordDom, clearPreloadedAudio, stopStreamPlayback]
  );

  useEffect(() => {
    return () => {
      if (progressSaveTimerRef.current !== null) {
        window.clearTimeout(progressSaveTimerRef.current);
      }
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
      clearAllSynthesizedSpans();
    };
  }, [clearAllSynthesizedSpans]);

  // Load browser voices
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const loadVoices = () => {
      const voices = listWorkingBrowserVoices(window.speechSynthesis.getVoices());
      voices.sort((a, b) => {
        const aScore = /google/i.test(a.name) ? 2 : /samantha|ava|allison|alex|daniel/i.test(a.name) ? 1 : 0;
        const bScore = /google/i.test(b.name) ? 2 : /samantha|ava|allison|alex|daniel/i.test(b.name) ? 1 : 0;
        return bScore - aScore;
      });
      const visibleVoices = voices.slice(0, 12);
      setGoogleVoices(visibleVoices);

      if (voiceRef.current.startsWith("google:")) {
        const match = findBrowserVoice(visibleVoices, voiceRef.current.slice(7));
        if (match) {
          const canonical = `google:${getBrowserVoiceId(match)}`;
          setSelectedVoice(canonical);
          voiceRef.current = canonical;
        }
      }
    };
    loadVoices();
    window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
    window.addEventListener("llc:tts-voice-removed", loadVoices);
    return () => {
      stopSpeech();
      window.speechSynthesis.removeEventListener("voiceschanged", loadVoices);
      window.removeEventListener("llc:tts-voice-removed", loadVoices);
    };
  }, [stopSpeech]);

  useEffect(() => {
    const onVoiceRemoved = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; name: string }>).detail;
      const selectedId = voiceRef.current.replace(/^google:/, "");
      if (!voiceRef.current.startsWith("google:") || (selectedId !== detail.id && selectedId !== detail.name)) {
        return;
      }
      stopSpeech(false);
      setSelectedVoice("qwen:Ryan");
      voiceRef.current = "qwen:Ryan";
      setTtsError(`Browser voice “${detail.name}” was removed because it could not play. Switched to Ryan.`);
      try {
        window.localStorage.setItem("llc.reader.voice", "qwen:Ryan");
        window.dispatchEvent(new Event("llc:tts-prefs"));
      } catch {
        // ignore storage errors
      }
    };
    window.addEventListener("llc:tts-voice-removed", onVoiceRemoved);
    return () => window.removeEventListener("llc:tts-voice-removed", onVoiceRemoved);
  }, [stopSpeech]);

  // Pre-warm local QwenTTS when idle
  useEffect(() => {
    if (!selectedVoice.startsWith("qwen:") || autoPlayRequestId > 0) return;
    void fetch("/api/tts?warm=1", { cache: "no-store" }).catch(() => {});
  }, [selectedVoice, autoPlayRequestId]);

  const handlePageMeasured = useCallback((pageNum: number, baseW: number, baseH: number) => {
    const prev = basePageSizesRef.current.get(pageNum);
    if (prev && Math.abs(prev.width - baseW) < 0.5 && Math.abs(prev.height - baseH) < 0.5) {
      return;
    }
    basePageSizesRef.current.set(pageNum, { width: baseW, height: baseH });
    bumpBaseSizesVersion((v) => v + 1);
  }, []);

  const getRawPdfPageData = useCallback(
    (doc: PdfJsDocument, pageNumber: number): Promise<RawPdfPageCacheEntry> => {
      const existing = rawPdfCacheRef.current.get(pageNumber);
      if (existing) return existing;

      const promise = (async () => {
        const page = await doc.getPage(pageNumber);
        const vp1 = page.getViewport(1.0);
        const tc = await page.getTextContent({
          normalizeWhitespace: false,
          disableCombineTextItems: false,
        });
        const entry: RawPdfPageCacheEntry = {
          baseWidth: Number.isFinite(vp1.width) && vp1.width > 0 ? vp1.width : 612,
          baseHeight: Number.isFinite(vp1.height) && vp1.height > 0 ? vp1.height : 792,
          items: tc.items,
          styles: tc.styles,
        };
        handlePageMeasured(pageNumber, entry.baseWidth, entry.baseHeight);
        return entry;
      })();

      rawPdfCacheRef.current.set(pageNumber, promise);
      promise.catch(() => {
        rawPdfCacheRef.current.delete(pageNumber);
      });
      return promise;
    },
    [handlePageMeasured]
  );

  const ensurePageSpeechAtZoom = useCallback(
    async (pageNumber: number, targetZoom: number): Promise<PageSpeechEntry> => {
      const cacheKey = `${pageNumber}@${targetZoom}`;
      const cached = pageSpeechCacheRef.current.get(cacheKey);
      if (cached) return cached;

      if (pdfMode && pdfDoc) {
        const [page, rawData] = await Promise.all([
          pdfDoc.getPage(pageNumber),
          getRawPdfPageData(pdfDoc, pageNumber),
        ]);
        const vp = page.getViewport(targetZoom);
        const mapped = buildPdfPageSpeechMap(
          rawData.items,
          rawData.styles,
          vp,
          getBrowserTextWidthMeasurer(),
          pageNumber
        );
        pageTextCacheRef.current.set(pageNumber, mapped.plainText);
        const built: PageSpeechEntry = {
          pageNumber,
          zoom: targetZoom,
          width: vp.width,
          height: vp.height,
          sentences: mapped.sentences,
          plainText: mapped.plainText,
        };
        pageSpeechCacheRef.current.set(cacheKey, built);
        return built;
      }

      const rawPageText = virtualTextPages[pageNumber - 1] || "";
      const mapped = buildTextPageSpeechMap(rawPageText, pageNumber);
      pageTextCacheRef.current.set(pageNumber, mapped.plainText);
      const built: PageSpeechEntry = {
        pageNumber,
        zoom: targetZoom,
        width: 720,
        height: 900,
        sentences: mapped.sentences,
        plainText: mapped.plainText,
      };
      pageSpeechCacheRef.current.set(cacheKey, built);
      return built;
    },
    [pdfMode, pdfDoc, virtualTextPages, getRawPdfPageData]
  );
  // Playback callbacks are memoized once per reader, so they must reach the CURRENT text through a
  // ref; otherwise a new ⌥⌘X capture is spoken from the previous capture's text.
  const ensurePageSpeechAtZoomRef = useRef(ensurePageSpeechAtZoom);
  ensurePageSpeechAtZoomRef.current = ensurePageSpeechAtZoom;

  // Load PDF document whenever pdfUrl or pdfData changes
  useEffect(() => {
    stopSpeech(true);
    rawPdfCacheRef.current.clear();
    pageSpeechCacheRef.current.clear();
    pageTextCacheRef.current.clear();
    basePageSizesRef.current.clear();
    prefetchCacheRef.current.clear();
    clearAllSynthesizedSpans();
    wordElemMapRef.current.clear();
    sentenceLineMapRef.current.clear();
    textSentenceMapRef.current.clear();
    userZoomedRef.current = false;
    initialScrollDoneRef.current = false;

    if (!pdfUrl && !pdfData) {
      setPdfDoc(null);
      setPdfMode(false);
      setLoadingDoc(false);
      setPdfLoadNotice("");
      const startPg = Math.max(1, initialPage);
      setCurrentPage(startPg);
      setPageInput(String(startPg));
      setSpeakingPage(startPg);
      cursorRef.current = { page: startPg, sIdx: 0, wIdx: 0 };
      setVisibleRange({ start: Math.max(1, startPg - 1), end: startPg + 3 });
      return;
    }

    let cancelled = false;
    setLoadingDoc(true);
    setPdfLoadNotice("");

    (async () => {
      try {
        const pdfjs = await ensurePdfJsLoaded();
        const loadingTask = pdfData
          ? pdfjs.getDocument({ data: pdfData.slice() })
          : pdfjs.getDocument(pdfUrl!);

        const doc: PdfJsDocument = loadingTask.promise
          ? await loadingTask.promise
          : await new Promise<PdfJsDocument>((res, rej) => loadingTask.then!(res, rej));

        if (cancelled) {
          doc.destroy?.();
          return;
        }

        const startPg = Math.min(doc.numPages, Math.max(1, initialPage));
        const firstPage = await doc.getPage(startPg);
        const vp1 = firstPage.getViewport(1.0);
        const baseW = Number.isFinite(vp1.width) && vp1.width > 0 ? vp1.width : 612;
        const baseH = Number.isFinite(vp1.height) && vp1.height > 0 ? vp1.height : 792;
        basePageSizesRef.current.set(startPg, { width: baseW, height: baseH });
        setDefaultBaseSize({ width: baseW, height: baseH });

        const stageW =
          scrollContainerRef.current?.clientWidth ||
          (typeof window !== "undefined" ? window.innerWidth : 900);
        if (stageW > 0 && stageW < 780 && baseW > 0) {
          const fitScale = Math.max(
            0.4,
            Math.min(1.22, Number(((stageW - 24) / baseW).toFixed(2)))
          );
          setZoom(fitScale);
          zoomRef.current = fitScale;
        }

        if (cancelled) {
          doc.destroy?.();
          return;
        }

        setPdfDoc(doc);
        setPdfMode(true);
        setCurrentPage(startPg);
        setPageInput(String(startPg));
        setSpeakingPage(startPg);
        cursorRef.current = { page: startPg, sIdx: 0, wIdx: 0 };
        setVisibleRange({
          start: Math.max(1, startPg - 1),
          end: Math.min(doc.numPages, startPg + 3),
        });
      } catch {
        if (cancelled) return;
        setPdfDoc(null);
        setPdfMode(false);
        if (fallbackText.trim()) {
          setPdfLoadNotice("Showing scrollable text view (original PDF binary unavailable).");
        } else {
          setPdfLoadNotice("Could not render this PDF file.");
        }
      } finally {
        if (!cancelled) setLoadingDoc(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pdfUrl, pdfData]);

  // Clear text-mode speech cache when fallbackText changes (preserving synthesized audio cache for repeats)
  useEffect(() => {
    if (pdfMode) return;
    // New text: stop the old playback AND cancel in-flight synthesis/prefetch for it, otherwise
    // Gemini keeps generating (and billing) audio for a capture that will never be played.
    if (lastFallbackTextRef.current !== fallbackText) {
      if (lastFallbackTextRef.current !== null) stopSpeech(false);
      lastFallbackTextRef.current = fallbackText;
    }
    pageSpeechCacheRef.current.clear();
    pageTextCacheRef.current.clear();
    setHasReadableText(Boolean(fallbackText.trim()));
    if (screenCaptureMode) {
      setCurrentPage(1);
      setPageInput("1");
      currentPageRef.current = 1;
      cursorRef.current = { page: 1, sIdx: 0, wIdx: 0 };
      scrollContainerRef.current?.scrollTo({ top: 0, behavior: "auto" });
    }
  }, [pdfMode, fallbackText, screenCaptureMode]);

  // Scroll to initialPage once the scrollable stack mounts
  useEffect(() => {
    if (loadingDoc || initialScrollDoneRef.current) return;
    if (pdfMode && !pdfDoc) return;
    if (!pdfMode && initialPage > 1 && virtualTextPages.length === 0) return;

    const target = Math.min(totalPages, Math.max(1, initialPage));
    initialScrollDoneRef.current = true;
    if (target <= 1) return;

    setCurrentPage(target);
    setPageInput(String(target));
    cursorRef.current = { page: target, sIdx: 0, wIdx: 0 };
    setVisibleRange({
      start: Math.max(1, target - 1),
      end: Math.min(totalPages, target + 3),
    });

    requestAnimationFrame(() => {
      const slot = pageSlotMapRef.current.get(target);
      if (slot) {
        programmaticScrollUntilRef.current = performance.now() + 350;
        slot.scrollIntoView({ behavior: "auto", block: "start" });
      }
    });
  }, [loadingDoc, pdfMode, pdfDoc, virtualTextPages.length, totalPages, initialPage]);

  const scrollToPage = useCallback(
    (targetPage: number, behavior: ScrollBehavior = "smooth", keepReading = false) => {
      const clamped = Math.min(totalPagesRef.current, Math.max(1, targetPage));
      setVisibleRange({
        start: Math.max(1, clamped - 2),
        end: Math.min(totalPagesRef.current, clamped + 3),
      });
      currentPageRef.current = clamped;
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      scheduleProgressSave(clamped);

      if (!keepReading && !playingRef.current) {
        cursorRef.current = { page: clamped, sIdx: 0, wIdx: 0 };
      }

      requestAnimationFrame(() => {
        const slot = pageSlotMapRef.current.get(clamped);
        if (slot) {
          programmaticScrollUntilRef.current = performance.now() + 600;
          slot.scrollIntoView({ behavior, block: "start" });
        }
      });
    },
    [scheduleProgressSave]
  );

  // Respond to external citation jump requests
  useEffect(() => {
    if (!externalJumpPage || loadingDoc) return;
    const clamped = Math.min(totalPages, Math.max(1, externalJumpPage.page));
    stopSpeech(false);
    cursorRef.current = { page: clamped, sIdx: 0, wIdx: 0 };
    scrollToPage(clamped, "smooth", false);
  }, [externalJumpPage?.requestId, totalPages, loadingDoc]);

  // Passive scroll listener to update visible virtualized PDF pages & currentPage indicator
  const updateVisiblePagesFromScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const scrollTop = container.scrollTop;
    const viewH = container.clientHeight || 800;
    const readingLineY = scrollTop + viewH * 0.36;
    const renderMinY = scrollTop - 1100;
    const renderMaxY = scrollTop + viewH + 1400;

    let detectedPage = currentPageRef.current;
    let minDist = Infinity;
    let minVisible = Infinity;
    let maxVisible = -Infinity;

    for (let p = 1; p <= totalPagesRef.current; p++) {
      const el = pageSlotMapRef.current.get(p);
      if (!el) continue;
      const top = el.offsetTop;
      const bottom = top + el.offsetHeight;

      if (bottom >= renderMinY && top <= renderMaxY) {
        if (p < minVisible) minVisible = p;
        if (p > maxVisible) maxVisible = p;
      }

      if (readingLineY >= top && readingLineY <= bottom) {
        detectedPage = p;
        minDist = 0;
      } else if (minDist > 0) {
        const dist = readingLineY < top ? top - readingLineY : readingLineY - bottom;
        if (dist < minDist) {
          minDist = dist;
          detectedPage = p;
        }
      }
    }

    if (Number.isFinite(minVisible) && Number.isFinite(maxVisible)) {
      const nextStart = Math.max(1, minVisible - 1);
      const nextEnd = Math.min(totalPagesRef.current, maxVisible + 2);
      setVisibleRange((prev) =>
        prev.start === nextStart && prev.end === nextEnd
          ? prev
          : { start: nextStart, end: nextEnd }
      );
    }

    if (detectedPage !== currentPageRef.current) {
      const isUserManualScroll = performance.now() > programmaticScrollUntilRef.current;
      if (isUserManualScroll && !playingRef.current && !pausedRef.current) {
        userScrolledWhileIdleRef.current = true;
      }
      currentPageRef.current = detectedPage;
      setCurrentPage(detectedPage);
      if (!pageInputFocusedRef.current) {
        setPageInput(String(detectedPage));
      }
      scheduleProgressSave(detectedPage);
    }
  }, [scheduleProgressSave]);

  const handleStageScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      updateVisiblePagesFromScroll();
    });
  }, [updateVisiblePagesFromScroll]);

  const extractPagesText = useCallback(
    async (
      startPage: number,
      endPage: number
    ): Promise<Array<{ pageNumber: number; text: string }>> => {
      const lo = Math.max(1, Math.min(startPage, endPage));
      const hi = Math.min(totalPagesRef.current, Math.max(startPage, endPage));
      const pageNums: number[] = [];
      for (let p = lo; p <= hi; p++) pageNums.push(p);

      const results = await Promise.all(
        pageNums.map(async (p) => {
          const cached = pageTextCacheRef.current.get(p);
          if (cached !== undefined) return { pageNumber: p, text: cached };
          try {
            const entry = await ensurePageSpeechAtZoom(p, zoomRef.current);
            return { pageNumber: p, text: entry.plainText };
          } catch {
            return { pageNumber: p, text: "" };
          }
        })
      );
      return results.filter((r) => r.text.length > 0);
    },
    [ensurePageSpeechAtZoom]
  );

  useEffect(() => {
    onPageReferenceChange?.({
      currentPage,
      totalPages,
      extractPagesText,
    });
  }, [currentPage, totalPages, extractPagesText]);

  // Auto-play support (e.g. macOS Screen Capture TTS)
  useEffect(() => {
    if (loadingDoc) return;
    if (autoPlayRequestId > 0 && autoPlayRequestId !== lastAutoPlayIdRef.current) {
      if (!pdfMode && !fallbackText.trim()) return;
      lastAutoPlayIdRef.current = autoPlayRequestId;
      if (!pdfMode) {
        pageSpeechCacheRef.current.clear();
        currentPageRef.current = 1;
      }
      void speakFromPageWord(currentPageRef.current, 0, 0);
    }
  }, [loadingDoc, pdfMode, autoPlayRequestId, fallbackText]);

  // Notify parent (and native macOS Menu Bar bridge) when playback state changes
  useEffect(() => {
    onPlaybackStateChange?.({ playing, paused, generating: generatingAudio });
  }, [playing, paused, generatingAudio, onPlaybackStateChange]);

  // Handle external transport commands from the native macOS Menu Bar
  useEffect(() => {
    if (!externalCommand || externalCommand.requestId === lastExternalCmdIdRef.current) return;
    lastExternalCmdIdRef.current = externalCommand.requestId;
    if (externalCommand.action === "stop") {
      stopSpeech(false);
    } else if (externalCommand.action === "togglePause") {
      togglePlayPause();
    } else if (externalCommand.action === "play") {
      if (!playingRef.current) {
        const cur = cursorRef.current;
        void speakFromPageWord(cur.page, cur.sIdx, cur.wIdx);
      } else if (pausedRef.current) {
        togglePlayPause();
      }
    }
  }, [externalCommand]);

  /**
   * Load a contiguous multi-page window of sentences starting at `startPage`
   * so Gemini TTS can batch ~800 words (~4,600 chars) seamlessly across page boundaries.
   */
  const loadMultiPageSentenceWindow = useCallback(
    async (startPage: number, pagesAhead: number): Promise<SpeechSentence[]> => {
      const lo = Math.max(1, startPage);
      const hi = Math.min(totalPagesRef.current, lo + pagesAhead);
      const nums: number[] = [];
      for (let p = lo; p <= hi; p++) nums.push(p);

      const entries = await Promise.all(
        nums.map((p) => ensurePageSpeechAtZoomRef.current(p, zoomRef.current))
      );
      return flattenPageSentencesWindow(entries);
    },
    []
  );

  // Local QwenTTS uses tight chunks (~95 / ~245 chars) for low-latency local GPU synthesis.
  // Gemini 3.8 TTS batches ~4,600 chars (~800 words across 2–3 scrollable pages) for books,
  // while ephemeral ⌥⌘X screen captures use small paragraph-aligned Flash-Lite spans
  // (~700 chars first, then ≤1,100) and a just-in-time lookahead sized from measured Gemini
  // throughput, so stopping early only ever wastes a few seconds of generated audio.
  // A short remainder (≤450 chars) is folded into the last span instead of a separate call.
  const QWEN_FIRST_CHUNK_CHARS = 95;
  const QWEN_CHUNK_CHARS = 245;
  const SCREEN_CAPTURE_GEMINI_FIRST_CHARS = 700;
  const SCREEN_CAPTURE_GEMINI_NEXT_CHARS = 1100;
  const SCREEN_CAPTURE_TAIL_MERGE_CHARS = 450;

  function noteGeminiGenerationSpeed(chars: number, elapsedMs: number) {
    if (chars < 120 || elapsedMs < 150) return;
    const observed = Math.min(2000, Math.max(40, chars / (elapsedMs / 1000)));
    geminiGenCharsPerSecRef.current = geminiGenCharsPerSecRef.current * 0.6 + observed * 0.4;
  }

  /** Seconds before the end of a span to request the next one: generation time × 1.4 + 2.5s margin. */
  function getScreenCapturePrefetchHorizonSec(): number {
    const genSec = SCREEN_CAPTURE_GEMINI_NEXT_CHARS / Math.max(40, geminiGenCharsPerSecRef.current);
    return Math.min(14, Math.max(5, 2.5 + genSec * 1.4));
  }

  function getEffectiveGeminiModel(): string {
    return screenCaptureModeRef.current ? "gemini-3.8-flash-lite-tts" : geminiModelRef.current;
  }

  function getNeuralVoiceKey(rawVoice: string): string {
    return rawVoice.startsWith("gemini:")
      ? `${rawVoice}@${getEffectiveGeminiModel()}`
      : rawVoice.replace(/^qwen:/, "");
  }

  function getTtsApiVoiceParam(rawVoice: string): string {
    return rawVoice.startsWith("gemini:") ? rawVoice : rawVoice.replace(/^qwen:/, "");
  }

  function fetchNeuralAudioBlob(
    rawText: string,
    rawVoice: string,
    priority: "now" | "prefetch" = "now",
    signal?: AbortSignal
  ): Promise<{
    blob: Blob;
    bounds: WavSpeechBounds | null;
  }> {
    const cleanSpeech = ensureTerminalPunctuation(rawText);
    const voiceKey = getNeuralVoiceKey(rawVoice);
    const cacheKey = `${voiceKey}:${cleanSpeech}`;
    const cached = prefetchCacheRef.current.get(cacheKey);
    if (cached) return cached;

    const startedAt = performance.now();
    const promise = fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        text: cleanSpeech,
        voice: getTtsApiVoiceParam(rawVoice),
        ...(rawVoice.startsWith("gemini:") ? { model: getEffectiveGeminiModel() } : {}),
        speed: 1.0,
        priority,
      }),
    }).then(async (res) => {
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `TTS HTTP ${res.status}`);
      }
      const arrayBuf = await res.arrayBuffer();
      if ((res.headers.get("x-tts-backend") || "").startsWith("gemini:")) {
        noteGeminiGenerationSpeed(cleanSpeech.length, performance.now() - startedAt);
      }
      const bounds = detectWavSpeechBounds(arrayBuf);
      const contentType = res.headers.get("content-type") || "audio/wav";
      return { blob: new Blob([arrayBuf], { type: contentType }), bounds };
    });

    prefetchCacheRef.current.set(cacheKey, promise);
    // Bound the in-memory WAV promise cache (each span is several MB)
    while (prefetchCacheRef.current.size > 16) {
      const oldestKey = prefetchCacheRef.current.keys().next().value;
      if (oldestKey === undefined) break;
      prefetchCacheRef.current.delete(oldestKey);
    }
    promise.catch(() => {
      prefetchCacheRef.current.delete(cacheKey);
    });
    return promise;
  }

  function findSpanStepAtProgress(
    steps: NeuralUtteranceStep[],
    frac: number
  ): NeuralUtteranceStep | null {
    if (steps.length === 0) return null;
    if (frac <= 0) return steps[0];
    if (frac >= 1) return steps[steps.length - 1];
    let lo = 0;
    let hi = steps.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const st = steps[mid];
      if (frac < st.startFrac) hi = mid - 1;
      else if (frac >= st.endFrac) lo = mid + 1;
      else return st;
    }
    const idx = Math.min(steps.length - 1, Math.max(0, lo));
    if (idx > 0 && frac < steps[idx].startFrac) {
      return steps[idx - 1];
    }
    return steps[idx];
  }

  function computeNextSpanStartCursor(
    span: NeuralUtteranceSpan,
    windowSentences: SpeechSentence[]
  ): { page: number; sIdx: number; wIdx: number } | null {
    const endSent = windowSentences[span.endSentenceIdx];
    if (endSent && span.endWordExclusive < endSent.words.length) {
      return {
        page: span.endPageNumber,
        sIdx: span.endPageSentenceIdx,
        wIdx: span.endWordExclusive,
      };
    }
    const nextInWindow = windowSentences[span.endSentenceIdx + 1];
    if (nextInWindow) {
      return {
        page: nextInWindow.pageNumber ?? span.endPageNumber,
        sIdx: nextInWindow.pageSentenceIndex ?? 0,
        wIdx: 0,
      };
    }
    if (span.endPageNumber < totalPagesRef.current) {
      return {
        page: span.endPageNumber + 1,
        sIdx: 0,
        wIdx: 0,
      };
    }
    return null;
  }

  async function buildSpanAtCursor(
    page: number,
    pageSentenceIdx: number,
    wordIdx: number,
    maxChars: number,
    isGemini: boolean
  ): Promise<{ span: NeuralUtteranceSpan; windowSentences: SpeechSentence[] } | null> {
    let searchPage = page;
    let targetSentIdx = pageSentenceIdx;
    let targetWordIdx = wordIdx;

    while (searchPage <= totalPagesRef.current) {
      const windowSentences = await loadMultiPageSentenceWindow(
        searchPage,
        isGemini ? 4 : 1
      );
      if (windowSentences.length > 0) {
        let localStartIdx = windowSentences.findIndex(
          (s) =>
            (s.pageNumber ?? 1) > searchPage ||
            ((s.pageNumber ?? 1) === searchPage &&
              (s.pageSentenceIndex ?? s.index) >= targetSentIdx)
        );
        if (localStartIdx >= 0) {
          const matchedSent = windowSentences[localStartIdx];
          const effectiveW =
            (matchedSent.pageNumber ?? 1) === searchPage &&
            (matchedSent.pageSentenceIndex ?? matchedSent.index) === targetSentIdx
              ? targetWordIdx
              : 0;
          let spanMaxChars = maxChars;
          let paragraphSoftMin = GEMINI_READER_SOFT_MIN_CHARS;
          if (isGemini && screenCaptureModeRef.current) {
            // Paragraph-aligned spans: natural pauses + stable boundaries that re-captures reuse from cache
            paragraphSoftMin = Math.round(maxChars * 0.58);
            const lastSent = windowSentences[windowSentences.length - 1];
            if ((lastSent?.pageNumber ?? 1) >= totalPagesRef.current) {
              let remainingChars = 0;
              for (let k = localStartIdx; k < windowSentences.length; k++) {
                remainingChars += windowSentences[k].text.length + 2;
              }
              if (remainingChars <= maxChars + SCREEN_CAPTURE_TAIL_MERGE_CHARS) {
                spanMaxChars = remainingChars + 64;
              }
            }
          }
          const span = buildNeuralUtteranceSpan(
            windowSentences,
            localStartIdx,
            effectiveW,
            spanMaxChars,
            isGemini ? "paragraph_page" : "sentence",
            paragraphSoftMin
          );
          if (span && span.steps.length > 0) {
            return { span, windowSentences };
          }
        }
      }
      searchPage += isGemini ? 5 : 2;
      targetSentIdx = 0;
      targetWordIdx = 0;
    }

    return null;
  }

  function scheduleLookaheadPrefetch(
    currentSpan: NeuralUtteranceSpan,
    currentWindow: SpeechSentence[],
    rawVoice: string,
    sessionId: number
  ) {
    if (sessionId !== sessionRef.current) return;
    const nextCursor = computeNextSpanStartCursor(currentSpan, currentWindow);
    if (!nextCursor) return;

    const isGemini = rawVoice.startsWith("gemini:");
    const maxChars = isGemini
      ? screenCaptureModeRef.current
        ? SCREEN_CAPTURE_GEMINI_NEXT_CHARS
        : GEMINI_READER_BATCH_CHARS
      : QWEN_CHUNK_CHARS;

    const spanDocKey = docKeyRef.current;
    void (async () => {
      const built1 = await buildSpanAtCursor(
        nextCursor.page,
        nextCursor.sIdx,
        nextCursor.wIdx,
        maxChars,
        isGemini
      );
      if (!built1 || sessionId !== sessionRef.current) return;

      const voiceKey = getNeuralVoiceKey(rawVoice);
      const next1Key = `${voiceKey}:${ensureTerminalPunctuation(built1.span.text)}`;
      if (prefetchInflightKeyRef.current === next1Key || preloadedAudioRef.current?.key === next1Key) {
        return;
      }

      prefetchAbortRef.current?.abort();
      const pfCtrl = new AbortController();
      prefetchAbortRef.current = pfCtrl;
      prefetchInflightKeyRef.current = next1Key;

      try {
        const next1Loaded = await fetchNeuralAudioBlob(
          built1.span.text,
          rawVoice,
          "prefetch",
          pfCtrl.signal
        );
        if (sessionId !== sessionRef.current || pfCtrl.signal.aborted) return;

        const preUrl = URL.createObjectURL(next1Loaded.blob);
        const alignedSteps = alignSpanStepsToWavPauses(built1.span, next1Loaded.bounds);
        const spanEntry: SynthesizedSpanEntry = {
          cacheKey: next1Key,
          voiceKey,
          docKey: spanDocKey,
          span: built1.span,
          alignedSteps,
          blobUrl: preUrl,
          bounds: next1Loaded.bounds,
        };
        rememberSynthesizedSpan(spanEntry);

        clearPreloadedAudio();
        const preAudio = new Audio();
        preAudio.preload = "auto";
        preAudio.src = preUrl;
        applyPitchPreservingRate(preAudio, rateRef.current);
        preAudio.load();
        preloadedAudioRef.current = {
          key: next1Key,
          audio: preAudio,
          entry: spanEntry,
        };

        if (!isGemini) {
          const cursor2 = computeNextSpanStartCursor(built1.span, built1.windowSentences);
          if (cursor2) {
            const built2 = await buildSpanAtCursor(
              cursor2.page,
              cursor2.sIdx,
              cursor2.wIdx,
              QWEN_CHUNK_CHARS,
              false
            );
            if (built2 && sessionId === sessionRef.current && !pfCtrl.signal.aborted) {
              await fetchNeuralAudioBlob(built2.span.text, rawVoice, "prefetch", pfCtrl.signal);
            }
          }
        }
      } catch {
        // ignore cancelled background prefetch
      } finally {
        if (prefetchInflightKeyRef.current === next1Key) {
          prefetchInflightKeyRef.current = null;
        }
      }
    })();
  }

  function startAudioElementForSpanEntry(
    spanEntry: SynthesizedSpanEntry,
    windowSentences: SpeechSentence[],
    rawVoice: string,
    sessionId: number,
    seekFrac = 0,
    reusedAudio?: HTMLAudioElement
  ) {
    stopStreamPlayback();
    if (audioRef.current && audioRef.current !== reusedAudio) {
      audioRef.current.ontimeupdate = null;
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
    }

    const audio = reusedAudio || new Audio(spanEntry.blobUrl);
    audioRef.current = audio;
    activeAudioSpanRef.current = spanEntry;
    applyPitchPreservingRate(audio, rateRef.current);

    const bounds = spanEntry.bounds;
    const applySeekIfNeeded = () => {
      if (seekFrac <= 0) return;
      const dur =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : bounds?.durationSec || 0;
      if (dur > 0) {
        const speechStart = bounds ? bounds.startSec : 0;
        const speechEnd = bounds ? Math.min(dur, bounds.endSec) : dur;
        const speechSpan = Math.max(0.08, speechEnd - speechStart);
        audio.currentTime = Math.max(0, Math.min(dur - 0.02, speechStart + seekFrac * speechSpan - 0.015));
      }
    };

    if (seekFrac > 0) {
      if (audio.readyState >= 1) {
        applySeekIfNeeded();
      } else {
        audio.addEventListener("loadedmetadata", applySeekIfNeeded, { once: true });
      }
    }

    const isGeminiVoice = rawVoice.startsWith("gemini:");
    clearSyncLoop();
    let prefetchTriggered = false;

    const syncFrame = () => {
      if (sessionId !== sessionRef.current || audioRef.current !== audio) return;
      if (!audio.paused && !audio.ended) {
        const dur =
          Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : bounds?.durationSec || 0;
        if (dur > 0) {
          const speechStart = bounds ? bounds.startSec : 0;
          const speechEnd = bounds ? Math.min(dur, bounds.endSec) : dur;
          const speechSpan = Math.max(0.08, speechEnd - speechStart);
          const effectiveRate = Math.max(0.5, audio.playbackRate || 1);
          const leadSec = 0.065 * effectiveRate;
          const frac = Math.min(
            0.999,
            Math.max(0, (audio.currentTime + leadSec - speechStart) / speechSpan)
          );

          const remainingRealSec = Math.max(0, (dur - audio.currentTime) / effectiveRate);
          // ⌥⌘X captures prefetch just-in-time (time-based only) so stopping early wastes less audio
          const geminiPrefetchHorizonSec = screenCaptureModeRef.current
            ? getScreenCapturePrefetchHorizonSec()
            : 32;
          const geminiPrefetchFrac = screenCaptureModeRef.current ? 1.01 : 0.52;
          if (
            isGeminiVoice &&
            !prefetchTriggered &&
            (frac >= geminiPrefetchFrac || remainingRealSec <= geminiPrefetchHorizonSec)
          ) {
            prefetchTriggered = true;
            scheduleLookaheadPrefetch(spanEntry.span, windowSentences, rawVoice, sessionId);
          }

          const step = findSpanStepAtProgress(spanEntry.alignedSteps, frac);
          if (step) {
            const cur = cursorRef.current;
            if (
              step.pageNumber !== cur.page ||
              step.pageSentenceIdx !== cur.sIdx ||
              step.wIdx !== cur.wIdx
            ) {
              applyActiveWordDom(step.pageNumber, step.pageSentenceIdx, step.wIdx, true);
            }
          }
        }
      }
      rafIdRef.current = requestAnimationFrame(syncFrame);
    };

    audio.onended = () => {
      if (sessionId !== sessionRef.current) return;
      clearSyncLoop();
      if (bounds && spanEntry.span.totalWeight >= 25) {
        const spanSec = bounds.endSec - bounds.startSec;
        if (spanSec >= 1.5) {
          const observed = Math.min(32, Math.max(10, spanEntry.span.totalWeight / spanSec));
          neuralUnitsPerSecRef.current = neuralUnitsPerSecRef.current * 0.6 + observed * 0.4;
        }
      }
      const nextCursor = computeNextSpanStartCursor(spanEntry.span, windowSentences);
      if (nextCursor) {
        void speakNeuralAtCursor(
          nextCursor.page,
          nextCursor.sIdx,
          nextCursor.wIdx,
          sessionId,
          false
        );
      } else {
        stopSpeech(true);
      }
    };

    audio.onerror = () => {
      if (sessionId !== sessionRef.current) return;
      stopSpeech(false);
      setTtsError(
        isGeminiVoice
          ? "Audio playback error with Google AI Studio TTS."
          : "Audio playback error with QwenTTS."
      );
    };

    setGeneratingAudio(false);
    void audio
      .play()
      .then(() => {
        if (sessionId !== sessionRef.current) return;
        rafIdRef.current = requestAnimationFrame(syncFrame);
        if (!isGeminiVoice) {
          scheduleLookaheadPrefetch(spanEntry.span, windowSentences, rawVoice, sessionId);
        }
      })
      .catch((err) => {
        if (sessionId !== sessionRef.current || (err as Error).name === "AbortError") return;
        stopSpeech(false);
        setTtsError((err as Error).message || "Could not start audio playback.");
      });
  }

  /**
   * Instant 0ms intra-span seek when the user clicks a word or skips sentences
   * inside the currently playing or any already-synthesized audio span ($0 API cost).
   */
  function trySeekWithinCachedSpan(
    targetPage: number,
    targetSentIdx: number,
    targetWordIdx: number
  ): boolean {
    const rawVoice = voiceRef.current;
    if (!isNeuralVoice(rawVoice)) return false;
    const voiceKey = getNeuralVoiceKey(rawVoice);

    // 1. Fast path: seek directly inside the active <audio> element
    const activeSpan = activeAudioSpanRef.current;
    if (
      audioRef.current &&
      activeSpan &&
      activeSpan.voiceKey === voiceKey &&
      activeSpan.docKey === docKeyRef.current
    ) {
      const hit = findStepSeekFraction(
        activeSpan.alignedSteps,
        targetPage,
        targetSentIdx,
        targetWordIdx
      );
      if (hit) {
        const a = audioRef.current;
        const bounds = activeSpan.bounds;
        const dur =
          Number.isFinite(a.duration) && a.duration > 0 ? a.duration : bounds?.durationSec || 0;
        if (dur > 0) {
          const speechStart = bounds ? bounds.startSec : 0;
          const speechEnd = bounds ? Math.min(dur, bounds.endSec) : dur;
          const speechSpan = Math.max(0.08, speechEnd - speechStart);
          a.currentTime = Math.max(
            0,
            Math.min(dur - 0.02, speechStart + hit.startFrac * speechSpan - 0.015)
          );
          applyActiveWordDom(targetPage, targetSentIdx, targetWordIdx, true);
          if (pausedRef.current || a.paused) {
            pausedRef.current = false;
            setPaused(false);
            void a.play().catch(() => {});
          }
          playingRef.current = true;
          setPlaying(true);
          return true;
        }
      }
    }

    // 2. Check recently synthesized spans in memory (including a completed live stream!)
    for (let i = synthesizedSpansCacheRef.current.length - 1; i >= 0; i--) {
      const entry = synthesizedSpansCacheRef.current[i];
      if (entry.voiceKey !== voiceKey || entry.docKey !== docKeyRef.current) continue;
      const hit = findStepSeekFraction(
        entry.alignedSteps,
        targetPage,
        targetSentIdx,
        targetWordIdx
      );
      if (!hit) continue;

      sessionRef.current += 1;
      const mySession = sessionRef.current;
      abortRef.current?.abort();
      clearSyncLoop();
      stopStreamPlayback();
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("llc:tts-exclusive-start", { detail: readerInstanceId })
        );
      }
      setTtsError("");
      playingRef.current = true;
      pausedRef.current = false;
      setPlaying(true);
      setPaused(false);
      applyActiveWordDom(targetPage, targetSentIdx, targetWordIdx, true);

      void loadMultiPageSentenceWindow(entry.span.endPageNumber, rawVoice.startsWith("gemini:") ? 4 : 1).then(
        (win) => {
          if (mySession !== sessionRef.current) return;
          startAudioElementForSpanEntry(entry, win, rawVoice, mySession, hit.startFrac);
        }
      );
      return true;
    }

    return false;
  }

  /**
   * Stream neural TTS PCM in real time (~0.4–0.9s time-to-first-word) via Web Audio API
   * for BOTH Gemini 3.8 TTS (SSE audio/l16) and local QwenTTS at 1.0x speed.
   * Once all chunks arrive, locks word highlights to real PCM silence pauses and caches
   * a playable WAV Blob locally so seeking or changing speed costs 0 extra API calls.
   */
  async function tryStreamNeuralSpan(
    span: NeuralUtteranceSpan,
    windowSentences: SpeechSentence[],
    rawVoice: string,
    sessionId: number,
    signal: AbortSignal
  ): Promise<boolean> {
    if (typeof window === "undefined") return false;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    const cleanSpeech = ensureTerminalPunctuation(span.text);
    const spanDocKey = docKeyRef.current;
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
    setGeneratingAudio(true);

    try {
      const streamStartedAt = performance.now();
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          text: cleanSpeech,
          voice: getTtsApiVoiceParam(rawVoice),
          ...(rawVoice.startsWith("gemini:") ? { model: getEffectiveGeminiModel() } : {}),
          stream: true,
          priority: "now",
        }),
      });

      if (!res.ok || !res.body) {
        stopStreamPlayback();
        return false;
      }

      const isGeminiVoice = rawVoice.startsWith("gemini:");
      const sampleRate = Math.max(8000, Number(res.headers.get("x-audio-sample-rate")) || 24000);
      const reader = res.body.getReader();
      let carryByte: number | null = null;
      let startedAudio = false;
      let streamStartTime = 0;
      let nextScheduleTime = 0;
      let totalScheduledDur = 0;
      let streamFinished = false;
      let liveBounds: WavSpeechBounds | null = null;
      let activeSteps: NeuralUtteranceStep[] = span.steps;
      let prefetchTriggered = false;
      let lastSource: AudioBufferSourceNode | null = null;
      const receivedPcmChunks: Uint8Array[] = [];

      const estimatedTotalDur = Math.max(
        1.2,
        span.totalWeight / Math.max(10, neuralUnitsPerSecRef.current)
      );

      clearSyncLoop();
      const syncStreamFrame = () => {
        if (sessionId !== sessionRef.current || streamCtxRef.current !== ctx) return;
        if (startedAudio && !pausedRef.current) {
          const elapsed = Math.max(0, ctx.currentTime - streamStartTime);
          let frac: number;
          if (streamFinished && liveBounds) {
            const speechStart = liveBounds.startSec;
            const speechEnd = Math.min(totalScheduledDur, liveBounds.endSec);
            const speechSpan = Math.max(0.08, speechEnd - speechStart);
            frac = Math.min(0.999, Math.max(0, (elapsed + 0.06 - speechStart) / speechSpan));
          } else {
            const denom = streamFinished
              ? Math.max(0.15, totalScheduledDur)
              : Math.max(estimatedTotalDur, totalScheduledDur + 0.65);
            frac = Math.min(0.999, elapsed / denom);
          }

          const streamPrefetchHorizonSec = screenCaptureModeRef.current
            ? getScreenCapturePrefetchHorizonSec()
            : 32;
          const streamPrefetchFrac = screenCaptureModeRef.current ? 1.01 : 0.52;
          if (
            streamFinished &&
            isGeminiVoice &&
            !prefetchTriggered &&
            (frac >= streamPrefetchFrac || totalScheduledDur - elapsed <= streamPrefetchHorizonSec)
          ) {
            prefetchTriggered = true;
            scheduleLookaheadPrefetch(span, windowSentences, rawVoice, sessionId);
          }

          const step = findSpanStepAtProgress(activeSteps, frac);
          if (step) {
            const cur = cursorRef.current;
            if (
              step.pageNumber !== cur.page ||
              step.pageSentenceIdx !== cur.sIdx ||
              step.wIdx !== cur.wIdx
            ) {
              applyActiveWordDom(step.pageNumber, step.pageSentenceIdx, step.wIdx, true);
            }
          }
        }
        rafIdRef.current = requestAnimationFrame(syncStreamFrame);
      };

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

        const alignedSlice = raw.subarray(0, usable);
        receivedPcmChunks.push(new Uint8Array(alignedSlice));

        const numSamples = usable >> 1;
        const view = new DataView(alignedSlice.buffer, alignedSlice.byteOffset, usable);
        const audioBuf = ctx.createBuffer(1, numSamples, sampleRate);
        const ch = audioBuf.getChannelData(0);
        for (let i = 0; i < numSamples; i++) {
          ch[i] = view.getInt16(i * 2, true) / 32768;
        }

        const src = ctx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(ctx.destination);

        const startAt = Math.max(ctx.currentTime + 0.014, nextScheduleTime);
        src.start(startAt);
        nextScheduleTime = startAt + audioBuf.duration;
        totalScheduledDur += audioBuf.duration;
        streamSourcesRef.current.push(src);
        lastSource = src;

        if (!startedAudio) {
          startedAudio = true;
          streamStartTime = startAt;
          setGeneratingAudio(false);
          rafIdRef.current = requestAnimationFrame(syncStreamFrame);
        }
      }

      if (!startedAudio) {
        stopStreamPlayback();
        return false;
      }

      streamFinished = true;
      if ((res.headers.get("x-tts-backend") || "").startsWith("gemini-stream:")) {
        noteGeminiGenerationSpeed(cleanSpeech.length, performance.now() - streamStartedAt);
      }

      // Lock remaining multi-minute highlights onto actual waveform pauses & cache WAV locally!
      const encoded = encodePcm16ChunksToWavBuffer(receivedPcmChunks, sampleRate);
      liveBounds = encoded.bounds;
      activeSteps = alignSpanStepsToWavPauses(span, liveBounds);

      if (liveBounds && span.totalWeight >= 25) {
        const spanSec = liveBounds.endSec - liveBounds.startSec;
        if (spanSec >= 1.5) {
          const observed = Math.min(32, Math.max(10, span.totalWeight / spanSec));
          neuralUnitsPerSecRef.current = neuralUnitsPerSecRef.current * 0.6 + observed * 0.4;
        }
      }

      const voiceKey = getNeuralVoiceKey(rawVoice);
      const spanCacheKey = `${voiceKey}:${cleanSpeech}`;
      const wavBlob = new Blob([encoded.wavBuffer], { type: "audio/wav" });
      const blobUrl = URL.createObjectURL(wavBlob);
      rememberSynthesizedSpan({
        cacheKey: spanCacheKey,
        voiceKey,
        docKey: spanDocKey,
        span,
        alignedSteps: activeSteps,
        blobUrl,
        bounds: liveBounds,
      });

      if (!isGeminiVoice) {
        prefetchTriggered = true;
        scheduleLookaheadPrefetch(span, windowSentences, rawVoice, sessionId);
      }

      const advanceAfterStream = () => {
        if (sessionId !== sessionRef.current) return;
        clearSyncLoop();
        stopStreamPlayback();
        const nextCursor = computeNextSpanStartCursor(span, windowSentences);
        if (nextCursor) {
          void speakNeuralAtCursor(
            nextCursor.page,
            nextCursor.sIdx,
            nextCursor.wIdx,
            sessionId,
            false
          );
        } else {
          stopSpeech(true);
        }
      };

      if (lastSource && nextScheduleTime > ctx.currentTime + 0.01) {
        lastSource.onended = advanceAfterStream;
      } else {
        advanceAfterStream();
      }
      return true;
    } catch (err) {
      stopStreamPlayback();
      if (sessionId !== sessionRef.current || (err as Error).name === "AbortError") return true;
      return false;
    }
  }

  async function speakNeuralAtCursor(
    page: number,
    pageSentenceIdx: number,
    wordIdx: number,
    sessionId: number,
    isFirstChunk = true
  ) {
    if (sessionId !== sessionRef.current) return;

    const rawVoice = voiceRef.current;
    const isGeminiVoice = rawVoice.startsWith("gemini:");
    const canLiveStream = Math.abs(rateRef.current - 1.0) < 0.01;

    // At 1.0x speed, Gemini streams a full ~4,600-char (~800-word) multi-page batch in <1s!
    // At non-1.0x speed (HTMLAudio pitch-preserving), use a crisp ~1,150-char opening batch
    // on an uncached cold start while immediately prefetching 4,600-char batches behind it.
    const maxChars = isGeminiVoice
      ? screenCaptureModeRef.current
        ? isFirstChunk
          ? SCREEN_CAPTURE_GEMINI_FIRST_CHARS
          : SCREEN_CAPTURE_GEMINI_NEXT_CHARS
        : isFirstChunk && !canLiveStream
        ? GEMINI_FAST_START_CHARS
        : GEMINI_READER_BATCH_CHARS
      : isFirstChunk
      ? QWEN_FIRST_CHUNK_CHARS
      : QWEN_CHUNK_CHARS;

    const built = await buildSpanAtCursor(page, pageSentenceIdx, wordIdx, maxChars, isGeminiVoice);
    if (sessionId !== sessionRef.current) return;

    if (!built) {
      stopSpeech(true);
      return;
    }

    const { span, windowSentences } = built;
    const initialStep = span.steps[0];
    applyActiveWordDom(initialStep.pageNumber, initialStep.pageSentenceIdx, initialStep.wIdx, true);
    setTtsError("");

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const voiceKey = getNeuralVoiceKey(rawVoice);
      const spanCacheKey = `${voiceKey}:${ensureTerminalPunctuation(span.text)}`;

      // 1. Check preloaded gapless Audio element first
      if (
        preloadedAudioRef.current &&
        preloadedAudioRef.current.key === spanCacheKey &&
        preloadedAudioRef.current.entry.docKey === docKeyRef.current
      ) {
        const preloaded = preloadedAudioRef.current;
        preloadedAudioRef.current = null;
        startAudioElementForSpanEntry(
          preloaded.entry,
          windowSentences,
          rawVoice,
          sessionId,
          0,
          preloaded.audio
        );
        return;
      }

      // 2. Check client-side synthesized spans cache
      const existingCached = synthesizedSpansCacheRef.current.find(
        (e) => e.cacheKey === spanCacheKey && e.docKey === docKeyRef.current
      );
      if (existingCached) {
        startAudioElementForSpanEntry(existingCached, windowSentences, rawVoice, sessionId, 0);
        return;
      }

      const isAlreadyInflight = prefetchCacheRef.current.has(spanCacheKey);

      // 3. Stream live PCM (~0.4–0.9s to first word!) when at 1.0x speed and not already downloading unary WAV
      if (canLiveStream && (isFirstChunk || isGeminiVoice) && !isAlreadyInflight) {
        const streamedOk = await tryStreamNeuralSpan(
          span,
          windowSentences,
          rawVoice,
          sessionId,
          controller.signal
        );
        if (streamedOk) return;
        if (sessionId !== sessionRef.current || controller.signal.aborted) return;
      }

      // 4. Unary WAV fetch (instant if cached on server disk/RAM, or pitch-preserved at custom speed)
      clearPreloadedAudio();
      const pending = fetchNeuralAudioBlob(span.text, rawVoice, "now", controller.signal);
      const ready = await Promise.race([
        pending.then(() => true),
        new Promise<boolean>((r) => setTimeout(() => r(false), 35)),
      ]).catch(() => false);
      if (!ready && sessionId === sessionRef.current) setGeneratingAudio(true);

      const loaded = await pending;
      if (sessionId !== sessionRef.current) return;

      const blobUrl = URL.createObjectURL(loaded.blob);
      const alignedSteps = alignSpanStepsToWavPauses(span, loaded.bounds);
      const spanEntry: SynthesizedSpanEntry = {
        cacheKey: spanCacheKey,
        voiceKey,
        docKey: docKeyRef.current,
        span,
        alignedSteps,
        blobUrl,
        bounds: loaded.bounds,
      };
      rememberSynthesizedSpan(spanEntry);
      startAudioElementForSpanEntry(spanEntry, windowSentences, rawVoice, sessionId, 0);

      // When using the fast opening chunk at non-1.0x speed, kick off the 4,600-char prefetch right away
      if (isGeminiVoice && isFirstChunk && !canLiveStream) {
        scheduleLookaheadPrefetch(span, windowSentences, rawVoice, sessionId);
      }
    } catch (err) {
      if (sessionId !== sessionRef.current || (err as Error).name === "AbortError") return;
      stopSpeech(false);
      setTtsError((err as Error).message || "Speech generation failed.");
    }
  }

  async function speakBrowserAtCursor(
    page: number,
    pageSentenceIdx: number,
    startWordIdx: number,
    sessionId: number
  ) {
    if (sessionId !== sessionRef.current) return;

    let p = page;
    let sIdx = pageSentenceIdx;
    let wIdx = startWordIdx;
    let targetSentence: SpeechSentence | null = null;

    while (p <= totalPagesRef.current) {
      const entry = await ensurePageSpeechAtZoomRef.current(p, zoomRef.current);
      if (sessionId !== sessionRef.current) return;
      if (sIdx < entry.sentences.length && entry.sentences[sIdx].words.length > 0) {
        targetSentence = entry.sentences[sIdx];
        page = p;
        pageSentenceIdx = sIdx;
        break;
      }
      p += 1;
      sIdx = 0;
      wIdx = 0;
    }

    if (!targetSentence) {
      clearSyncLoop();
      stopSpeech(true);
      return;
    }

    const safeWordIdx = Math.min(Math.max(0, wIdx), Math.max(0, targetSentence.words.length - 1));
    const sliceOffset = targetSentence.words[safeWordIdx]?.charStart || 0;
    const utteranceText = sliceOffset > 0 ? targetSentence.text.slice(sliceOffset) : targetSentence.text;
    const requestedVoiceId = voiceRef.current.replace(/^google:/, "");
    const browserVoice = findBrowserVoice(window.speechSynthesis.getVoices(), requestedVoiceId);
    if (!browserVoice) {
      stopSpeech(false);
      setTtsError("That browser voice is no longer available. Please choose another voice.");
      return;
    }
    const timeline = buildWeightedWordTimeline(targetSentence, safeWordIdx);

    applyActiveWordDom(page, pageSentenceIdx, safeWordIdx, true);

    const utterance = new SpeechSynthesisUtterance(utteranceText);
    activeUtteranceRef.current = utterance;
    utterance.rate = rateRef.current;
    utterance.voice = browserVoice;
    utterance.lang = browserVoice.lang;
    const startupWatchdog = window.setTimeout(() => {
      if (sessionId === sessionRef.current) markBrowserVoiceBroken(browserVoice);
    }, 10000);
    const clearStartupWatchdog = () => window.clearTimeout(startupWatchdog);

    let boundarySeen = false;
    let speechStartedAt: number | null = null;
    let wasEverPaused = false;
    googlePauseStateRef.current = { pausedAt: null, totalPausedMs: 0 };

    const estUnitsPerSec = Math.max(8, googleUnitsPerSecRef.current * Math.max(0.5, rateRef.current));
    const estDurationMs = Math.max(350, (timeline.totalWeight / estUnitsPerSec) * 1000);

    clearSyncLoop();

    utterance.onstart = () => {
      clearStartupWatchdog();
      if (sessionId !== sessionRef.current) return;
      speechStartedAt = performance.now();

      const syncGoogleFrame = () => {
        if (sessionId !== sessionRef.current || boundarySeen || speechStartedAt === null) return;
        const pauseState = googlePauseStateRef.current;
        if (pauseState.pausedAt !== null) {
          wasEverPaused = true;
        } else {
          const elapsed = Math.max(0, performance.now() - speechStartedAt - pauseState.totalPausedMs);
          const frac = Math.min(0.995, elapsed / estDurationMs);
          const nextWordIdx = findWordIndexAtProgress(timeline, frac);
          if (nextWordIdx !== cursorRef.current.wIdx) {
            applyActiveWordDom(page, pageSentenceIdx, nextWordIdx, true);
          }
        }
        rafIdRef.current = requestAnimationFrame(syncGoogleFrame);
      };
      rafIdRef.current = requestAnimationFrame(syncGoogleFrame);
    };

    utterance.onboundary = (event) => {
      if (sessionId !== sessionRef.current) return;
      if (typeof event.charIndex === "number" && targetSentence) {
        boundarySeen = true;
        clearSyncLoop();
        const absChar = sliceOffset + event.charIndex;
        const nextWordIdx = findWordIndexAtChar(targetSentence, absChar);
        if (nextWordIdx !== cursorRef.current.wIdx) {
          applyActiveWordDom(page, pageSentenceIdx, nextWordIdx, true);
        }
      }
    };

    utterance.onend = () => {
      clearStartupWatchdog();
      if (sessionId !== sessionRef.current) return;
      clearSyncLoop();

      if (speechStartedAt !== null && !wasEverPaused && timeline.totalWeight >= 10) {
        const actualSec = (performance.now() - speechStartedAt) / 1000;
        if (actualSec >= 0.45 && actualSec <= 45) {
          const observedAt1x = timeline.totalWeight / actualSec / Math.max(0.5, rateRef.current);
          const clamped = Math.min(34, Math.max(9, observedAt1x));
          googleUnitsPerSecRef.current = googleUnitsPerSecRef.current * 0.55 + clamped * 0.45;
        }
      }

      void ensurePageSpeechAtZoomRef.current(page, zoomRef.current).then((entry) => {
        if (sessionId !== sessionRef.current) return;
        if (pageSentenceIdx + 1 < entry.sentences.length) {
          void speakBrowserAtCursor(page, pageSentenceIdx + 1, 0, sessionId);
        } else if (page < totalPagesRef.current) {
          void speakBrowserAtCursor(page + 1, 0, 0, sessionId);
        } else {
          stopSpeech(true);
        }
      });
    };

    utterance.onerror = (event) => {
      clearStartupWatchdog();
      if (sessionId !== sessionRef.current) return;
      clearSyncLoop();
      if (event.error !== "canceled" && event.error !== "interrupted") {
        markBrowserVoiceBroken(browserVoice);
      }
    };

    window.speechSynthesis.speak(utterance);
  }

  const speakFromPageWord = useCallback(
    async (pageNumber: number, pageSentenceIdx = 0, wordIdx = 0, allowCachedSeek = true) => {
      if (allowCachedSeek && trySeekWithinCachedSpan(pageNumber, pageSentenceIdx, wordIdx)) {
        return;
      }

      sessionRef.current += 1;
      const mySession = sessionRef.current;
      clearSyncLoop();
      stopStreamPlayback();
      abortRef.current?.abort();
      if (audioRef.current) {
        audioRef.current.ontimeupdate = null;
        audioRef.current.onended = null;
        audioRef.current.onerror = null;
        audioRef.current.pause();
        audioRef.current = null;
      }
      activeAudioSpanRef.current = null;

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("llc:tts-exclusive-start", { detail: readerInstanceId }));
        try {
          const rawVoice = window.localStorage.getItem("llc.reader.voice");
          const savedVoice =
            rawVoice && rawVoice.startsWith("browser:") ? `google:${rawVoice.slice(8)}` : rawVoice;
          if (
            savedVoice &&
            (savedVoice.startsWith("qwen:") ||
              savedVoice.startsWith("gemini:") ||
              savedVoice.startsWith("google:"))
          ) {
            voiceRef.current = savedVoice;
          }
          const savedRate = Number(window.localStorage.getItem("llc.reader.rate"));
          if (Number.isFinite(savedRate) && savedRate >= 0.5 && savedRate <= 3) {
            rateRef.current = savedRate;
          }
        } catch {
          // ignore
        }
      }

      if (speakDelayTimerRef.current !== null) {
        window.clearTimeout(speakDelayTimerRef.current);
        speakDelayTimerRef.current = null;
      }
      let cancelledSpeech = false;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
          cancelledSpeech = true;
        }
        window.speechSynthesis.resume();
      }

      setTtsError("");
      cursorRef.current = { page: pageNumber, sIdx: pageSentenceIdx, wIdx: wordIdx };
      userScrolledWhileIdleRef.current = false;
      playingRef.current = true;
      pausedRef.current = false;
      setPlaying(true);
      setPaused(false);

      if (isNeuralVoice(voiceRef.current)) {
        await speakNeuralAtCursor(pageNumber, pageSentenceIdx, wordIdx, mySession, true);
      } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
        if (cancelledSpeech) {
          speakDelayTimerRef.current = window.setTimeout(() => {
            speakDelayTimerRef.current = null;
            if (mySession === sessionRef.current) {
              void speakBrowserAtCursor(pageNumber, pageSentenceIdx, wordIdx, mySession);
            }
          }, 75);
        } else {
          await speakBrowserAtCursor(pageNumber, pageSentenceIdx, wordIdx, mySession);
        }
      }
    },
    [clearSyncLoop, stopStreamPlayback, readerInstanceId]
  );

  const handleClickWord = useCallback(
    (pageNumber: number, pageSentenceIdx: number, wordIdx: number) => {
      void speakFromPageWord(pageNumber, pageSentenceIdx, wordIdx, true);
    },
    [speakFromPageWord]
  );

  function togglePlayPause() {
    if (!playing) {
      if (userScrolledWhileIdleRef.current) {
        void speakFromPageWord(currentPageRef.current, 0, 0, true);
      } else {
        const cur = cursorRef.current;
        void speakFromPageWord(cur.page, cur.sIdx, cur.wIdx, true);
      }
      return;
    }
    if (isNeuralVoice(voiceRef.current)) {
      if (generatingAudio) {
        stopSpeech(false);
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
      if (googlePauseStateRef.current.pausedAt !== null) {
        googlePauseStateRef.current.totalPausedMs +=
          performance.now() - googlePauseStateRef.current.pausedAt;
        googlePauseStateRef.current.pausedAt = null;
      }
      window.speechSynthesis.resume();
      pausedRef.current = false;
      setPaused(false);
    } else {
      googlePauseStateRef.current.pausedAt = performance.now();
      window.speechSynthesis.pause();
      pausedRef.current = true;
      setPaused(true);
    }
  }

  const stepSentenceRelative = useCallback(
    async (delta: -1 | 1) => {
      const cur = cursorRef.current;
      const entry = await ensurePageSpeechAtZoomRef.current(cur.page, zoomRef.current);
      let nextPage = cur.page;
      let nextSent = cur.sIdx + delta;

      if (nextSent < 0) {
        if (cur.page <= 1) return;
        const prevEntry = await ensurePageSpeechAtZoomRef.current(cur.page - 1, zoomRef.current);
        nextPage = cur.page - 1;
        nextSent = Math.max(0, prevEntry.sentences.length - 1);
      } else if (nextSent >= entry.sentences.length) {
        if (cur.page >= totalPagesRef.current) return;
        nextPage = cur.page + 1;
        nextSent = 0;
      }

      cursorRef.current = { page: nextPage, sIdx: nextSent, wIdx: 0 };
      if (playingRef.current) {
        await speakFromPageWord(nextPage, nextSent, 0, true);
      } else {
        scrollToPage(nextPage, "smooth", false);
        cursorRef.current = { page: nextPage, sIdx: nextSent, wIdx: 0 };
      }
    },
    [ensurePageSpeechAtZoom, speakFromPageWord, scrollToPage]
  );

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
      if (streamCtxRef.current && playing && !paused) {
        const cur = cursorRef.current;
        // If the streamed span already finished downloading, trySeekWithinCachedSpan switches
        // to the locally cached WAV at `nextRate` in 0ms without any API call!
        void speakFromPageWord(cur.page, cur.sIdx, cur.wIdx, true);
        return;
      }
      if (audioRef.current) applyPitchPreservingRate(audioRef.current, nextRate);
      if (preloadedAudioRef.current) {
        applyPitchPreservingRate(preloadedAudioRef.current.audio, nextRate);
      }
      return;
    }
    if (playing && !paused) {
      const cur = cursorRef.current;
      void speakFromPageWord(cur.page, cur.sIdx, cur.wIdx, false);
    }
  }

  function handleZoomChange(nextZoom: number) {
    const clamped = Math.max(0.4, Math.min(2.2, Number(nextZoom.toFixed(2))));
    if (Math.abs(clamped - zoomRef.current) < 0.01) return;
    const anchorPage = currentPageRef.current;
    userZoomedRef.current = true;
    setZoom(clamped);
    zoomRef.current = clamped;
    requestAnimationFrame(() => {
      const slot = pageSlotMapRef.current.get(anchorPage);
      if (slot) {
        programmaticScrollUntilRef.current = performance.now() + 350;
        slot.scrollIntoView({ behavior: "auto", block: "start" });
      }
    });
  }

  // Stop reader speech if another TTS bar starts speaking
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onExclusiveStart = (ev: Event) => {
      const sender = (ev as CustomEvent<string>).detail;
      if (sender && sender !== readerInstanceId && playingRef.current) {
        stopSpeech(false);
      }
    };
    window.addEventListener("llc:tts-exclusive-start", onExclusiveStart);
    return () => window.removeEventListener("llc:tts-exclusive-start", onExclusiveStart);
  }, [readerInstanceId, stopSpeech]);

  // Hands-free reader keyboard shortcuts: Space = Play/Pause, [ / Alt+Left = Prev, ] / Alt+Right = Next
  const shortcutHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcutHandlerRef.current = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.tagName === "BUTTON" ||
        target.isContentEditable)
    ) {
      return;
    }
    if (e.code === "Space" && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      togglePlayPause();
      return;
    }
    if (e.key === "[" || (e.altKey && e.key === "ArrowLeft")) {
      e.preventDefault();
      void stepSentenceRelative(-1);
      return;
    }
    if (e.key === "]" || (e.altKey && e.key === "ArrowRight")) {
      e.preventDefault();
      void stepSentenceRelative(1);
    }
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const listener = (e: KeyboardEvent) => shortcutHandlerRef.current(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const shortVoiceLabel = selectedVoice.startsWith("qwen:")
    ? selectedVoice.slice(5).replace(/_/g, " ")
    : selectedVoice.startsWith("gemini:")
    ? selectedVoice.slice(7)
    : (() => {
        const raw = selectedVoice.replace(/^google:/, "");
        return raw.length > 12 ? `${raw.slice(0, 12)}…` : raw;
      })();

  const virtualTextMappedPages = useMemo(() => {
    if (pdfMode) return [];
    return virtualTextPages.map((txt, idx) => {
      const pageNum = idx + 1;
      const mapped = buildTextPageSpeechMap(txt, pageNum);
      return { pageNumber: pageNum, sentences: mapped.sentences };
    });
  }, [pdfMode, virtualTextPages]);

  const pageNumbersList = useMemo(() => {
    const out: number[] = [];
    for (let p = 1; p <= totalPages; p++) out.push(p);
    return out;
  }, [totalPages]);

  return (
    <div className="speechify-reader-root">
      {/* Top Speechify & Continuous Page Navigation Control Bar */}
      <div className="speechify-control-dock">
        <div className="speechify-transport">
          <button
            type="button"
            className="btn-ghost btn-sm"
            disabled={currentPage <= 1 && cursorRef.current.sIdx <= 0}
            onClick={() => void stepSentenceRelative(-1)}
            title="Previous sentence"
            aria-label="Previous sentence"
          >
            <SkipBack size={14} />
          </button>

          <button
            type="button"
            className="btn-primary speechify-play-btn"
            disabled={!pdfMode && !hasReadableText}
            onClick={togglePlayPause}
            title={
              generatingAudio
                ? "Click to cancel loading"
                : playing
                ? paused
                  ? "Resume"
                  : "Pause"
                : "Listen"
            }
          >
            {generatingAudio ? (
              <Loader2 size={15} className="llc-spin" />
            ) : playing && !paused ? (
              <Pause size={15} />
            ) : (
              <Play size={15} />
            )}
            {generatingAudio ? "Loading…" : playing ? (paused ? "Resume" : "Pause") : "Listen"}
          </button>

          {playing && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => stopSpeech(false)}
              title="Stop"
              aria-label="Stop reading"
            >
              <Square size={13} />
            </button>
          )}

          <button
            type="button"
            className="btn-ghost btn-sm"
            disabled={currentPage >= totalPages && !playing}
            onClick={() => void stepSentenceRelative(1)}
            title="Next sentence"
            aria-label="Next sentence"
          >
            <SkipForward size={14} />
          </button>

          <PopoverMenu
            trigger={
              <>
                <span>
                  {rate}x · {shortVoiceLabel}
                </span>
                <ChevronDown size={12} />
              </>
            }
            triggerClassName="btn-ghost btn-sm speechify-voice-trigger"
            triggerTitle="Change reading speed & voice"
            ariaLabel="Voice and reading speed"
            align="left"
            minWidth={245}
          >
            {() => (
              <div className="speechify-voice-panel">
                <label>
                  <span>Speed</span>
                  <select
                    aria-label="Reading speed"
                    className="select-sm"
                    value={rate}
                    onChange={(e) => handleRateChange(Number(e.target.value))}
                  >
                    {[0.75, 1, 1.25, 1.5, 1.75, 2, 2.5].map((r) => (
                      <option key={r} value={r}>
                        {r}x
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Voice</span>
                  <select
                    aria-label="Reader voice"
                    className="select-sm"
                    value={selectedVoice}
                    onChange={(e) => {
                      const next = e.target.value;
                      setSelectedVoice(next);
                      voiceRef.current = next;
                      try {
                        window.localStorage.setItem("llc.reader.voice", next);
                        window.dispatchEvent(new Event("llc:tts-prefs"));
                      } catch {
                        // ignore storage errors
                      }
                      if (playing && !paused) {
                        const cur = cursorRef.current;
                        void speakFromPageWord(cur.page, cur.sIdx, cur.wIdx, true);
                      }
                    }}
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
                    {googleVoices.length > 0 && (
                      <optgroup label="Instant Browser Voices">
                        {googleVoices.map((v) => (
                          <option
                            key={`google:${getBrowserVoiceId(v)}`}
                            value={`google:${getBrowserVoiceId(v)}`}
                          >
                            {v.name} ({v.lang})
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </label>

                {selectedVoice.startsWith("gemini:") && (
                  <label>
                    <span>Gemini Tier</span>
                    <select
                      aria-label="Gemini TTS model tier"
                      className="select-sm"
                      value={geminiModel}
                      onChange={(e) => {
                        const nextModel = e.target.value;
                        setGeminiModel(nextModel);
                        geminiModelRef.current = nextModel;
                        void fetch("/api/tts", {
                          method: "PUT",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "save", model: nextModel }),
                        }).catch(() => {});
                        if (playing && !paused) {
                          const cur = cursorRef.current;
                          void speakFromPageWord(cur.page, cur.sIdx, cur.wIdx, true);
                        }
                      }}
                    >
                      <option value="gemini-3.8-flash-lite-tts">
                        Flash-Lite (Fast & 33% Lower Cost)
                      </option>
                      <option value="gemini-3.8-flash-tts">Flash (Studio Expressive)</option>
                    </select>
                  </label>
                )}
              </div>
            )}
          </PopoverMenu>
        </div>

        {/* Continuous Scroll Page Jumper & Zoom */}
        <div className="speechify-page-controls">
          <button
            type="button"
            className="btn-ghost btn-sm"
            disabled={currentPage <= 1}
            onClick={() => scrollToPage(currentPage - 1, "smooth", playing)}
            aria-label="Scroll to previous page"
            title="Scroll to previous page"
          >
            <ChevronLeft size={15} />
          </button>

          <form
            className="speechify-page-form"
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseInt(pageInput, 10);
              if (Number.isFinite(parsed)) scrollToPage(parsed, "smooth", playing);
            }}
          >
            <input
              aria-label="Current page number"
              value={pageInput}
              onFocus={() => {
                pageInputFocusedRef.current = true;
              }}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={() => {
                pageInputFocusedRef.current = false;
                const parsed = parseInt(pageInput, 10);
                if (Number.isFinite(parsed)) scrollToPage(parsed, "smooth", playing);
                else setPageInput(String(currentPage));
              }}
            />
            <span>/ {totalPages}</span>
          </form>

          <button
            type="button"
            className="btn-ghost btn-sm"
            disabled={currentPage >= totalPages}
            onClick={() => scrollToPage(currentPage + 1, "smooth", playing)}
            aria-label="Scroll to next page"
            title="Scroll to next page"
          >
            <ChevronRight size={15} />
          </button>

          {pdfMode && (
            <div className="speechify-zoom-group">
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => handleZoomChange(zoom - 0.15)}
                title="Zoom out"
                aria-label="Zoom out"
              >
                <ZoomOut size={14} />
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                style={{ padding: "2px 6px", fontSize: "0.73rem" }}
                onClick={() => {
                  const stageW =
                    scrollContainerRef.current?.clientWidth ||
                    (typeof window !== "undefined" ? window.innerWidth : 800);
                  const baseW =
                    basePageSizesRef.current.get(currentPage)?.width ||
                    defaultBaseSize.width ||
                    612;
                  const fit = Math.max(
                    0.4,
                    Math.min(2.0, Number(((stageW - 28) / baseW).toFixed(2)))
                  );
                  handleZoomChange(fit);
                }}
                title="Fit page width to screen"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => handleZoomChange(zoom + 0.15)}
                title="Zoom in"
                aria-label="Zoom in"
              >
                <ZoomIn size={14} />
              </button>
            </div>
          )}
        </div>

        {/* Instant Ask Lucky About Current Page */}
        {onQuickAskGemma && (
          <div className="speechify-gemma-actions">
            <PopoverMenu
              trigger={
                <>
                  <Sparkles size={13} />
                  <span>Ask p.{currentPage}</span>
                  <ChevronDown size={12} />
                </>
              }
              triggerClassName="btn-ghost btn-sm speechify-ask-pill"
              triggerTitle={`Ask Lucky about Page ${currentPage}`}
              ariaLabel={`Ask Lucky about Page ${currentPage}`}
              align="right"
              minWidth={195}
            >
              {(close) => (
                <>
                  <button
                    type="button"
                    className="studio-popover-item"
                    role="menuitem"
                    onClick={() => {
                      close();
                      onQuickAskGemma(
                        `Explain the key concepts on Page ${currentPage} of "${title}" clearly.`,
                        currentPage,
                        currentPage
                      );
                    }}
                  >
                    <Sparkles size={13} /> Explain Page {currentPage}
                  </button>
                  <button
                    type="button"
                    className="studio-popover-item"
                    role="menuitem"
                    onClick={() => {
                      close();
                      onQuickAskGemma(
                        `Summarize Page ${currentPage} of "${title}" in concise bullet points.`,
                        currentPage,
                        currentPage
                      );
                    }}
                  >
                    <Sparkles size={13} /> Summarize Page {currentPage}
                  </button>
                </>
              )}
            </PopoverMenu>
          </div>
        )}
      </div>

      {/* Live Speechify Floating Word Tracker Pill */}
      {playing && (
        <div className="speechify-live-ticker" aria-live="off">
          <Headphones size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
          <span className="speechify-ticker-page">Page {currentPage}</span>
          <span ref={tickerWordRef} className="speechify-ticker-word" />
          <span className="speechify-ticker-hint hide-phone">Tap or click any word to jump</span>
        </div>
      )}

      {ttsError && (
        <div className="studio-alert studio-alert-error" style={{ borderRadius: 0 }} role="alert">
          {ttsError}
        </div>
      )}

      {pdfLoadNotice && <div className="speechify-notice">{pdfLoadNotice}</div>}

      {/* Main Continuously Scrollable Document Viewport */}
      <div
        ref={scrollContainerRef}
        onScroll={handleStageScroll}
        className="speechify-stage"
      >
        {loadingDoc ? (
          <div className="studio-empty-state">
            <p>Loading scrollable PDF pages…</p>
          </div>
        ) : pdfMode && pdfDoc ? (
          <div className="pdf-scroll-stack">
            {pageNumbersList.map((pageNum) => {
              const knownBase = basePageSizesRef.current.get(pageNum) || defaultBaseSize;
              const estW = Math.round(knownBase.width * zoom);
              const estH = Math.round(knownBase.height * zoom);
              const shouldRender =
                (pageNum >= visibleRange.start && pageNum <= visibleRange.end) ||
                (playing && (pageNum === speakingPage || pageNum === speakingPage + 1));

              return (
                <div
                  key={`pdf_slot_${pageNum}`}
                  data-page-number={pageNum}
                  ref={(el) => {
                    if (el) pageSlotMapRef.current.set(pageNum, el);
                    else pageSlotMapRef.current.delete(pageNum);
                  }}
                  className="pdf-page-slot"
                >
                  {shouldRender ? (
                    <ScrollablePdfPageCard
                      pdfDoc={pdfDoc}
                      pageNumber={pageNum}
                      zoom={zoom}
                      estWidth={estW}
                      estHeight={estH}
                      ensurePageSpeechAtZoom={ensurePageSpeechAtZoom}
                      onPageMeasured={handlePageMeasured}
                      registerWordEl={registerWordEl}
                      registerSentenceLineEl={registerSentenceLineEl}
                      onHoverSentenceKey={setHoveredSentenceDom}
                      onClickWord={handleClickWord}
                    />
                  ) : (
                    <div
                      className="pdf-page-frame is-placeholder"
                      style={{ width: estW, height: estH }}
                      aria-label={`Page ${pageNum}`}
                    >
                      <span className="pdf-page-placeholder-label">Page {pageNum}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : virtualTextMappedPages.length === 0 ? (
          <article className="speechify-text-page">
            <p style={{ color: "var(--muted)" }}>No readable text in this document.</p>
          </article>
        ) : (
          <div className="pdf-scroll-stack">
            {virtualTextMappedPages.map(({ pageNumber, sentences: pageSentences }) => (
              <article
                key={`txt_page_${pageNumber}`}
                data-page-number={pageNumber}
                ref={(el) => {
                  if (el) pageSlotMapRef.current.set(pageNumber, el);
                  else pageSlotMapRef.current.delete(pageNumber);
                }}
                className="speechify-text-page"
              >
                {totalPages > 1 && (
                  <div className="speechify-text-page-header" aria-hidden="true">
                    Section {pageNumber} of {totalPages}
                  </div>
                )}
                {pageSentences.length === 0 ? (
                  <p style={{ color: "var(--muted)" }}>No readable text in this section.</p>
                ) : (
                  <div className="speechify-text-flow">
                    {pageSentences.map((sentence) => {
                      const sIdx = sentence.pageSentenceIndex ?? sentence.index;
                      const sentKey = `${pageNumber}:${sIdx}`;
                      return (
                        <React.Fragment key={sentKey}>
                          {sentence.blockBreakBefore && sIdx > 0 && (
                            <span
                              aria-hidden="true"
                              style={{ display: "block", height: "0.7rem" }}
                            />
                          )}
                          <span
                            ref={(el) => {
                              if (el) {
                                textSentenceMapRef.current.set(sentKey, el);
                                if (activeSentenceKeyDomRef.current === sentKey) {
                                  el.classList.add("is-sentence-active");
                                }
                              } else {
                                textSentenceMapRef.current.delete(sentKey);
                              }
                            }}
                            className="speechify-text-sentence"
                          >
                            {sentence.words.map((w) => (
                              <React.Fragment key={w.id}>
                                <span
                                  ref={(el) => registerWordEl(w.id, el)}
                                  onClick={() =>
                                    handleClickWord(pageNumber, sIdx, w.sentenceWordIndex)
                                  }
                                  className="speechify-text-word"
                                  title="Click to read from here"
                                >
                                  {w.word}
                                </span>{" "}
                              </React.Fragment>
                            ))}
                          </span>
                        </React.Fragment>
                      );
                    })}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
