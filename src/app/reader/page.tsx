"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Columns,
  Database,
  FileSpreadsheet,
  FileText,
  Folder,
  Globe,
  HardDrive,
  Headphones,
  Library,
  Loader2,
  Minimize2,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  PictureInPicture2,
  Search,
  Send,
  Sparkles,
  Sun,
  Upload,
  Video,
  X,
} from "lucide-react";
import AuthScreen from "@/components/AuthScreen";
import SpeechifyPdfReader, { type ReaderPageReferenceState } from "@/components/SpeechifyPdfReader";
import MarkdownContent from "@/components/MarkdownContent";
import CitationChip from "@/components/CitationChip";
import ReadAloudBar from "@/components/ReadAloudBar";
import ReaderNotesPane from "@/components/ReaderNotesPane";
import SelectionSpeechController from "@/components/SelectionSpeechController";
import LlcLogo from "@/components/LlcLogo";
import LuckyCatMascot from "@/components/LuckyCatMascot";
import FloatingAiShell from "@/components/FloatingAiShell";
import ResizeHandle, { usePersistentBoolean, usePersistentWidth } from "@/components/ResizeHandle";
import {
  persistReadingProgressToServer,
  resolveInitialBookPage,
  writeSavedBookPageLocal,
} from "@/lib/reading-progress";
import { cleanScreenCaptureText } from "@/lib/screen-capture";

interface DesktopEntry {
  name: string;
  fullPath: string;
  friendlyPath: string;
  kind: "directory" | "source_file" | "database_file";
  extension: string;
}

interface LibrarySourceItem {
  id: string;
  title: string;
  source_type: string;
  storage_key?: string | null;
  local_file_path?: string | null;
  friendly_local_path?: string | null;
  current_version: number;
  last_read_page?: number | null;
  status: string;
}

interface ReaderChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  scopeLabel?: string;
  citations?: Array<{
    evidenceId: string;
    sourceTitle: string;
    quote?: string;
    sectionHeading?: string | null;
    pageNumber: number | null;
  }>;
}

export default function SpeechifyStandaloneReaderPage() {
  const [libraryOpen, setLibraryOpen] = usePersistentBoolean("llc.reader.library.open", true);
  const [askOpen, setAskOpen] = usePersistentBoolean("llc.reader.ask.open", true);
  const [askFloating, setAskFloating] = usePersistentBoolean("llc.reader.ask.floating", false);
  const [companionTab, setCompanionTab] = useState<"notes" | "ask" | "both">("both");
  const [readerActiveNoteId, setReaderActiveNoteId] = useState<string | null>(null);
  const [readerActiveNotebookId, setReaderActiveNotebookId] = useState<string | null>(null);
  const [notesRefreshNonce, setNotesRefreshNonce] = useState(0);
  const [mobilePane, setMobilePane] = useState<"library" | "reader" | "notes" | "ask">("reader");
  const [isMobileViewport, setIsMobileViewport] = useState(false);

  const libraryPaneRef = useRef<HTMLElement | null>(null);
  const askPaneRef = useRef<HTMLDivElement | null>(null);
  const [libraryWidth, setLibraryWidth, resetLibraryWidth] = usePersistentWidth(
    "llc.reader.library",
    275,
    200,
    480
  );
  const [askWidth, setAskWidth, resetAskWidth] = usePersistentWidth(
    "llc.reader.ask",
    430,
    310,
    780
  );

  const [authRequired, setAuthRequired] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [canUseDesktop, setCanUseDesktop] = useState(false);
  const [authMeta, setAuthMeta] = useState({
    needsInitialSetup: false,
    allowSignup: true,
    requireInviteCode: false,
  });

  const [librarySources, setLibrarySources] = useState<LibrarySourceItem[]>([]);
  const [theme, setTheme] = useState<"dark" | "light">("light");
  const [defaultNotebookId, setDefaultNotebookId] = useState<string | null>(null);
  const [libraryFilter, setLibraryFilter] = useState("");
  const [activeLibrarySourceId, setActiveLibrarySourceId] = useState<string | null>(null);
  const [indexingNotice, setIndexingNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [docTitle, setDocTitle] = useState<string>("");
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfData, setPdfData] = useState<Uint8Array | null>(null);
  const [fallbackText, setFallbackText] = useState<string>("");
  const [jumpRequest, setJumpRequest] = useState<{ page: number; requestId: number } | null>(null);
  const [pageState, setPageState] = useState<ReaderPageReferenceState | null>(null);

  // Temporary screen-capture TTS state + native macOS Menu Bar bridge
  const [screenCaptureId, setScreenCaptureId] = useState<string | null>(null);
  const [autoPlayRequestId, setAutoPlayRequestId] = useState<number>(0);
  const [externalCommand, setExternalCommand] = useState<{
    action: "togglePause" | "stop" | "play";
    requestId: number;
  } | null>(null);
  const docTitleRef = useRef<string>("");
  const screenCaptureIdRef = useRef<string | null>(null);
  docTitleRef.current = docTitle;
  screenCaptureIdRef.current = screenCaptureId;

  // Desktop picker popover
  const [showDesktopPicker, setShowDesktopPicker] = useState(false);
  const [currentDir, setCurrentDir] = useState("");
  const [friendlyDir, setFriendlyDir] = useState("~/Desktop");
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [desktopEntries, setDesktopEntries] = useState<DesktopEntry[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Local AI Q&A state
  const gemmaModel = "qwen4:latest";
  const [scopeMode, setScopeMode] = useState<
    "current_page" | "page_range" | "whole_document" | "all_library"
  >("current_page");
  const [rangeStart, setRangeStart] = useState(1);
  const [rangeEnd, setRangeEnd] = useState(2);
  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [turns, setTurns] = useState<ReaderChatTurn[]>([]);
  const [openQuoteTurnIds, setOpenQuoteTurnIds] = useState<Record<string, boolean>>({});
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 4000);
  }, []);

  const pendingProgressRef = useRef<Record<string, { timer: number; page: number }>>({});

  useEffect(() => {
    return () => {
      const pending = pendingProgressRef.current;
      for (const [sid, entry] of Object.entries(pending)) {
        window.clearTimeout(entry.timer);
        void persistReadingProgressToServer(sid, entry.page);
      }
      pendingProgressRef.current = {};
    };
  }, []);

  const handleSaveReaderPageProgress = useCallback(
    (page: number) => {
      if (screenCaptureId) return;
      const cleanPage = Math.max(1, Math.floor(page));
      writeSavedBookPageLocal(activeLibrarySourceId, docTitle, cleanPage);
      if (!activeLibrarySourceId) return;
      const targetId = activeLibrarySourceId;
      setLibrarySources((prev) =>
        prev.map((s) => (s.id === targetId ? { ...s, last_read_page: cleanPage } : s))
      );
      const existing = pendingProgressRef.current[targetId];
      if (existing) window.clearTimeout(existing.timer);
      const timer = window.setTimeout(() => {
        delete pendingProgressRef.current[targetId];
        void persistReadingProgressToServer(targetId, cleanPage);
      }, 350);
      pendingProgressRef.current[targetId] = { timer, page: cleanPage };
    },
    [screenCaptureId, activeLibrarySourceId, docTitle]
  );

  const refreshLibrary = useCallback(async () => {
    try {
      const r = await fetch("/api/workspace?light=1", { cache: "no-store" });
      if (r.status === 401) {
        const metaRes = await fetch("/api/auth/me", { cache: "no-store" }).catch(() => null);
        const meta = metaRes ? await metaRes.json().catch(() => ({})) : {};
        setAuthMeta({
          needsInitialSetup: Boolean(meta.needsInitialSetup),
          allowSignup: meta.allowSignup !== false,
          requireInviteCode: Boolean(meta.requireInviteCode),
        });
        setLibrarySources([]);
        setCanUseDesktop(false);
        setAuthRequired(true);
        return;
      }
      const d = await r.json();
      if (!r.ok || d?.error) return;
      setAuthRequired(false);
      setCanUseDesktop(Boolean(d?.capabilities?.canUseDesktop));
      if (d?.workspace?.theme === "light" || d?.workspace?.theme === "dark") {
        setTheme(d.workspace.theme);
        document.documentElement.setAttribute("data-theme", d.workspace.theme);
      }
      if (Array.isArray(d?.notebooks) && d.notebooks.length > 0) {
        const lastActive = d?.workspace?.last_active_space_id;
        const matched = d.notebooks.find((n: { id: string }) => n.id === lastActive);
        setDefaultNotebookId(matched ? matched.id : d.notebooks[0].id);
      }
      if (Array.isArray(d?.sources)) {
        setLibrarySources(d.sources);
      }
    } catch {
      // ignore offline probe
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary]);

  const applyCaptureSeqRef = useRef(0);

  /** Loads a ⌥⌘X capture into the reader and reads exactly the highlighted text. */
  const applyScreenCapture = useCallback(
    async (payload: {
      id?: string;
      text: string;
      title?: string;
      autoPlay?: boolean;
      cleanedChars?: number;
    }) => {
      const rawInput =
        typeof payload?.text === "string" ? payload.text.replace(/\r\n?/g, "\n").trim() : "";
      if (!rawInput) return;

      const mySeq = ++applyCaptureSeqRef.current;
      const nowMs = Date.now();
      let finalText = "";
      let capId = payload.id || `cap_${nowMs}`;

      if (typeof payload.cleanedChars === "number") {
        // Already cleaned by /api/reader/capture
        finalText = rawInput;
      } else {
        // Raw OCR text injected by the native app: register it with the server (the app posts the
        // same capture too; the server treats both as one) and use its id + cleaned text.
        try {
          const res = await fetch("/api/reader/capture", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({
              text: rawInput,
              title: payload.title,
              autoPlay: payload.autoPlay !== false,
            }),
          });
          const data = await res.json().catch(() => null);
          if (res.ok && typeof data?.capture?.text === "string" && data.capture.text.trim()) {
            finalText = data.capture.text.replace(/\r\n?/g, "\n").trim();
            capId = data.capture.id || capId;
          } else if (res.status === 422) {
            if (mySeq === applyCaptureSeqRef.current) showToast("No readable text found in that selection.");
            return;
          }
        } catch {
          // Server unreachable: clean locally below
        }
        if (!finalText) finalText = cleanScreenCaptureText(rawInput).text;
      }
      if (mySeq !== applyCaptureSeqRef.current) return; // a newer capture arrived meanwhile
      if (!finalText) return;

      const timeLabel = new Date(nowMs).toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
      });
      setError("");
      setActiveLibrarySourceId(null);
      setPdfUrl(null);
      setPdfData(null);
      setTurns([]);
      setJumpRequest(null);
      setScreenCaptureId(capId);
      setDocTitle(payload.title?.trim() || `Screen Capture · ${timeLabel}`);
      setFallbackText(finalText);
      setMobilePane("reader");
      if (payload.autoPlay !== false) {
        setAutoPlayRequestId((n) => n + 1);
      }
      showToast("Reading highlighted text…");
    },
    [showToast]
  );

  const handlePlaybackStateChange = useCallback(
    (st: { playing: boolean; paused: boolean; generating: boolean }) => {
      try {
        const webkit = (
          window as unknown as {
            webkit?: {
              messageHandlers?: {
                llcReaderState?: { postMessage: (msg: unknown) => void };
              };
            };
          }
        ).webkit;
        webkit?.messageHandlers?.llcReaderState?.postMessage({
          playing: st.playing,
          paused: st.paused,
          generating: st.generating,
          title: docTitleRef.current || "",
          isScreenCapture: Boolean(screenCaptureIdRef.current),
        });
      } catch {
        // ignore outside native WKWebView
      }
    },
    []
  );

  // Wire global screen-capture receiver & native Menu Bar playback controls + load ?capture=<id> on navigation
  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as unknown as {
      __llcReceiveScreenCapture?: (payload: {
        id?: string;
        text: string;
        title?: string;
        autoPlay?: boolean;
      }) => void;
      __llcReaderControl?: (action: "togglePause" | "stop" | "play") => void;
    };

    win.__llcReceiveScreenCapture = (payload) => {
      void applyScreenCapture(payload);
    };
    win.__llcReaderControl = (action) => {
      setExternalCommand({ action, requestId: Date.now() + Math.random() });
    };

    return () => {
      delete win.__llcReceiveScreenCapture;
      delete win.__llcReaderControl;
      handlePlaybackStateChange({ playing: false, paused: false, generating: false });
    };
  }, [applyScreenCapture, handlePlaybackStateChange]);

  useEffect(() => {
    if (typeof window === "undefined" || !authChecked || authRequired) return;
    const params = new URLSearchParams(window.location.search);
    const captureParam = params.get("capture");
    if (captureParam) {
      void fetch("/api/reader/capture", { cache: "no-store" })
        .then((r) => r.json())
        .then((data) => {
          if (data?.capture?.text) {
            void applyScreenCapture(data.capture);
          }
        })
        .catch(() => {});
    }
  }, [authChecked, authRequired, applyScreenCapture]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 960px)");
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      if (e.key === "\\") {
        e.preventDefault();
        setLibraryOpen((v) => !v);
      } else if (e.key === "/") {
        e.preventDefault();
        setAskOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setLibraryOpen, setAskOpen]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [turns.length, sending]);

  const filteredLibrarySources = useMemo(() => {
    const q = libraryFilter.trim().toLowerCase();
    if (!q) return librarySources;
    return librarySources.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        s.source_type.toLowerCase().includes(q) ||
        (s.friendly_local_path || "").toLowerCase().includes(q)
    );
  }, [librarySources, libraryFilter]);

  async function openLibrarySource(src: LibrarySourceItem) {
    setError("");
    setAutoPlayRequestId(0);
    setScreenCaptureId(null);
    setActiveLibrarySourceId(src.id);
    setDocTitle(src.title);
    setTurns([]);
    setJumpRequest(null);
    setMobilePane("reader");

    const hasPdfBinary =
      src.source_type === "pdf" && Boolean(src.local_file_path || src.storage_key);

    setPdfData(null);
    if (hasPdfBinary) {
      setFallbackText("");
      setPdfUrl(
        `/api/sources/file?sourceId=${encodeURIComponent(src.id)}&v=${src.current_version}`
      );
      return;
    }

    setPdfUrl(null);
    setFallbackText("Loading document text…");
    try {
      const res = await fetch(`/api/sources?sourceId=${encodeURIComponent(src.id)}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (Array.isArray(data?.chunks)) {
        const extracted = (data.chunks as Array<{ content: string }>)
          .map((c) => c.content)
          .join("\n\n");
        setFallbackText(extracted || "No text passages extracted.");
      }
    } catch {
      setFallbackText("Could not load document passages.");
    }
  }

  async function browseDesktop(dir?: string) {
    try {
      const res = await fetch(dir ? `/api/desktop?dir=${encodeURIComponent(dir)}` : "/api/desktop");
      const data = await res.json();
      if (res.ok) {
        setCurrentDir(data.currentDir || "");
        setFriendlyDir(data.friendlyDir || "~/Desktop");
        setParentDir(data.parentDir || null);
        setDesktopEntries(
          (Array.isArray(data.entries) ? data.entries : []).filter(
            (e: DesktopEntry) =>
              e.kind === "directory" ||
              (e.kind === "source_file" &&
                [".pdf", ".md", ".markdown", ".txt", ".srt", ".vtt"].includes(e.extension))
          )
        );
      } else {
        setError(data.error || "Could not list Desktop files.");
      }
    } catch (err) {
      setError((err as Error).message || "Could not list Desktop files.");
    }
  }

  /**
   * Open local file immediately in the reader AND persist/index it into Library Files
   * (and the active LLC Studio notebook) just like uploading in LLC Studio.
   */
  async function handleOpenLocalFile(file?: File) {
    if (!file) return;
    setError("");
    const cleanTitle = file.name.replace(/\.[^.]+$/, "") || "Uploaded Document";
    const ext = file.name.split(".").pop()?.toLowerCase() || "";

    try {
      setAutoPlayRequestId(0);
      setScreenCaptureId(null);
      setDocTitle(cleanTitle);
      setTurns([]);
      setJumpRequest(null);
      setMobilePane("reader");

      // 1. Render immediately in the reader so the user never waits to start reading
      if (ext === "pdf" || file.type === "application/pdf") {
        const buf = new Uint8Array(await file.arrayBuffer());
        setPdfUrl(null);
        setFallbackText("");
        setPdfData(buf);
      } else {
        const txt = await file.text();
        setPdfUrl(null);
        setPdfData(null);
        setFallbackText(txt);
      }

      // 2. Upload & index into Library Files in the background (same pipeline as LLC Studio)
      setIndexingNotice(`Saving "${cleanTitle}" to Library…`);
      const form = new FormData();
      form.append("file", file);
      form.append("title", cleanTitle);
      if (defaultNotebookId) {
        form.append("spaceId", defaultNotebookId);
      }

      const res = await fetch("/api/sources", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Opened locally, but could not save to Library.");
      }

      if (data.sourceId) {
        setActiveLibrarySourceId(data.sourceId);
      }
      await refreshLibrary();
      showToast(
        data.deduplicated
          ? `"${cleanTitle}" is already in your Library (linked & ready).`
          : `Saved "${cleanTitle}" to Library (${data.chunkCount ?? 0} passages indexed).`
      );
    } catch (err) {
      setError((err as Error).message || "Could not open or save file.");
    } finally {
      setIndexingNotice(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  /**
   * Connect Desktop file into Library Files (no duplicate copy) and open in reader.
   */
  async function handleOpenDesktopEntry(entry: DesktopEntry) {
    setError("");
    setShowDesktopPicker(false);
    setAutoPlayRequestId(0);
    setScreenCaptureId(null);
    const existing = librarySources.find((s) => s.local_file_path === entry.fullPath);
    setActiveLibrarySourceId(existing ? existing.id : null);
    const cleanTitle = entry.name.replace(/\.[^.]+$/, "");
    setDocTitle(cleanTitle);
    setTurns([]);
    setJumpRequest(null);
    setMobilePane("reader");

    try {
      if (entry.extension === ".pdf") {
        setPdfData(null);
        setFallbackText("");
        setPdfUrl(`/api/sources/file?desktopPath=${encodeURIComponent(entry.fullPath)}`);
      } else {
        const fileRes = await fetch(
          `/api/sources/file?desktopPath=${encodeURIComponent(entry.fullPath)}`
        );
        if (fileRes.ok) {
          const txt = await fileRes.text();
          setPdfData(null);
          setPdfUrl(null);
          setFallbackText(txt);
        }
      }

      setIndexingNotice(`Connecting "${cleanTitle}" to Library…`);
      const res = await fetch("/api/desktop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "connect_source_file",
          filePath: entry.fullPath,
          title: cleanTitle,
          notebookId: defaultNotebookId || undefined,
        }),
      });
      const out = await res.json();
      if (res.ok && out.sourceId) {
        setActiveLibrarySourceId(out.sourceId);
        await refreshLibrary();
        showToast(`Connected "${cleanTitle}" to Library (${out.chunkCount ?? 0} passages).`);
      } else if (out.error) {
        setError(out.error);
      }
    } catch (err) {
      setError((err as Error).message || "Could not open Desktop file.");
    } finally {
      setIndexingNotice(null);
    }
  }

  async function askLocalAboutPages(
    customPrompt?: string,
    explicitStart?: number,
    explicitEnd?: number
  ) {
    const q = (customPrompt ?? prompt).trim();
    if (!q || (!pageState && scopeMode !== "whole_document" && scopeMode !== "all_library") || sending) return;

    setAskOpen(true);
    setMobilePane("ask");
    const effectiveScope =
      explicitStart !== undefined
        ? explicitStart === explicitEnd
          ? "current_page"
          : "page_range"
        : scopeMode;

    const sPage =
      explicitStart !== undefined
        ? explicitStart
        : effectiveScope === "current_page"
        ? pageState?.currentPage || 1
        : Math.max(1, Math.min(rangeStart, rangeEnd));
    const ePage =
      explicitEnd !== undefined
        ? explicitEnd
        : effectiveScope === "current_page"
        ? pageState?.currentPage || 1
        : Math.min(pageState?.totalPages || 1, Math.max(rangeStart, rangeEnd));

    setSending(true);
    setError("");
    if (!customPrompt) setPrompt("");

    const userTurn: ReaderChatTurn = {
      id: `u_${Date.now()}`,
      role: "user",
      content: q,
    };
    const priorHistory = turns.map((t) => ({ role: t.role, content: t.content }));
    setTurns((prev) => [...prev, userTurn]);

    try {
      const pagesText =
        effectiveScope === "whole_document" || effectiveScope === "all_library" || !pageState
          ? []
          : await pageState.extractPagesText(sPage, ePage);

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ask_reader_pages",
          modelId: gemmaModel,
          mode: "sources_explanation",
          scopeMode: effectiveScope,
          includeNotes: true,
          prompt: q,
          history: priorHistory,
          pageReference: {
            sourceId: activeLibrarySourceId || undefined,
            sourceTitle: docTitle || "Document",
            startPage: sPage,
            endPage: ePage,
            pagesText,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error)
        throw new Error(data.error || "Could not reach your local agent.");
      if (!data.ok)
        throw new Error(data.setupMessage || "Your local agent could not answer.");

      let cleaned = String(data.answer || "");
      const citations = Array.isArray(data.verifiedCitations) ? data.verifiedCitations : [];
      citations.forEach((c: { evidenceId: string }, idx: number) => {
        const esc = c.evidenceId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        cleaned = cleaned.replace(new RegExp(`\\[${esc}\\]`, "gi"), `[${idx + 1}]`);
      });

      setTurns((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          content: cleaned,
          scopeLabel: data.scopeLabel,
          citations,
        },
      ]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  function renderSourceIcon(src: LibrarySourceItem) {
    if (src.local_file_path)
      return <HardDrive size={14} style={{ color: "var(--sky)", flexShrink: 0 }} />;
    if (src.source_type === "youtube")
      return <Video size={14} style={{ color: "var(--berry)", flexShrink: 0 }} />;
    if (src.source_type === "webpage")
      return <Globe size={14} style={{ color: "var(--sky)", flexShrink: 0 }} />;
    if (src.source_type === "pdf")
      return <FileText size={14} style={{ color: "var(--coral)", flexShrink: 0 }} />;
    return <FileText size={14} style={{ color: "var(--mint)", flexShrink: 0 }} />;
  }

  async function toggleReaderTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_appearance", theme: next }),
    }).catch(() => {});
  }

  const hasOpenDocument = Boolean(pdfUrl || pdfData || fallbackText.trim());
  const activeLibrarySource = useMemo(
    () => librarySources.find((s) => s.id === activeLibrarySourceId) || null,
    [librarySources, activeLibrarySourceId]
  );
  const initialReaderPage = screenCaptureId
    ? 1
    : resolveInitialBookPage({
        explicitPage: jumpRequest?.page || null,
        sourceId: activeLibrarySourceId,
        title: docTitle,
        dbLastReadPage: activeLibrarySource?.last_read_page,
      });
  const currentPage = pageState?.currentPage || 1;
  const totalPages = pageState?.totalPages || 1;

  const renderReaderChatPanel = (modeLayout: "column" | "floating", embeddedInSplit = false) => (
    <aside className="gemma-chat-pane" aria-label="Ask Lucky about pages">
      {!embeddedInSplit && (
        <header className="gemma-chat-header">
          <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
            <LuckyCatMascot variant="avatar" size={22} />
            <strong style={{ whiteSpace: "nowrap" }}>Ask Lucky</strong>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <span className="badge show-phone-inline" title="Active local AI model">
              {gemmaModel}
            </span>
            <button
              type="button"
              className="btn-ghost btn-sm hide-narrow"
              onClick={() => setAskFloating((v) => !v)}
              title={
                modeLayout === "column"
                  ? "Pop AI out as floating window (leaves Notes full-height on the right)"
                  : "Dock AI back into right column"
              }
              aria-label={modeLayout === "column" ? "Float AI window" : "Dock AI as column"}
            >
              {modeLayout === "column" ? <PictureInPicture2 size={14} /> : <PanelRight size={14} />}
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm hide-narrow"
              onClick={() => setAskOpen(false)}
              title="Minimize Ask Lucky (⌘/)"
              aria-label="Minimize Ask Lucky"
            >
              {modeLayout === "floating" ? <Minimize2 size={14} /> : <ChevronRight size={15} />}
            </button>
          </div>
        </header>
      )}

      {!hasOpenDocument ? (
        <div className="studio-empty-state" style={{ flex: 1 }}>
          <LuckyCatMascot variant="greeting" />
          <p>
            Pick a file from your Library or upload a PDF so Lucky can read and explain pages with you.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center", marginTop: 6 }}>
            <button type="button" className="btn-primary btn-sm" onClick={() => setMobilePane("library")}>
              <Database size={13} /> Open Library ({librarySources.length})
            </button>
            <button type="button" className="btn-sm" onClick={() => fileInputRef.current?.click()}>
              <Upload size={13} /> Upload PDF
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="gemma-context-bar" style={{ flexWrap: "wrap" }}>
            <div className="gemma-page-ref-pills" style={{ flex: 1 }}>
              <button
                type="button"
                className={scopeMode === "current_page" ? "is-active" : ""}
                onClick={() => setScopeMode("current_page")}
              >
                <BookOpen size={12} /> Page {currentPage}
              </button>
              <button
                type="button"
                className={scopeMode === "page_range" ? "is-active" : ""}
                onClick={() => {
                  setRangeStart(currentPage);
                  setRangeEnd(Math.min(totalPages, currentPage + 2));
                  setScopeMode("page_range");
                }}
              >
                <FileSpreadsheet size={12} /> Range
              </button>
              {activeLibrarySourceId && (
                <button
                  type="button"
                  className={scopeMode === "whole_document" ? "is-active" : ""}
                  onClick={() => setScopeMode("whole_document")}
                  title="Search across the entire indexed document + notes"
                >
                  <Library size={12} /> Whole Book
                </button>
              )}
              <button
                type="button"
                className={scopeMode === "all_library" ? "is-active" : ""}
                onClick={() => setScopeMode("all_library")}
                title="Search across ALL books and notes in your entire studio"
              >
                <Database size={12} /> All Books &amp; Notes
              </button>
            </div>

            {scopeMode === "page_range" && (
              <div className="gemma-page-range-inputs" style={{ width: "100%" }}>
                <span>Pages</span>
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={rangeStart}
                  onChange={(e) => setRangeStart(Math.max(1, Number(e.target.value) || 1))}
                />
                <span>to</span>
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={rangeEnd}
                  onChange={(e) =>
                    setRangeEnd(Math.min(totalPages, Math.max(1, Number(e.target.value) || 1)))
                  }
                />
                <small>of {totalPages}</small>
              </div>
            )}
          </div>

      <div className="gemma-messages-stream">
        {turns.length === 0 && !sending && (
          <div className="gemma-empty-welcome">
            <LuckyCatMascot variant="greeting" />
            <p className="gemma-empty-sub">
              {scopeMode === "whole_document"
                ? `Lucky searches indexed chapters & passages across "${docTitle || "Document"}".`
                : `Lucky reads ${
                    scopeMode === "current_page"
                      ? `Page ${currentPage}`
                      : `Pages ${Math.min(rangeStart, rangeEnd)}–${Math.max(rangeStart, rangeEnd)}`
                  } right alongside you.`}
            </p>
            <div className="gemma-starter-chips">
              {(scopeMode === "whole_document"
                ? [
                    `What is "${docTitle || "this book"}" about? Give me a complete overview`,
                    `Summarize the key chapters and main concepts`,
                    `Create a study quiz from "${docTitle || "this document"}"`,
                  ]
                : [
                    `Summarize Page ${currentPage} clearly`,
                    `Explain the main terms on Page ${currentPage}`,
                    `Quiz me on Page ${currentPage}`,
                  ]
              ).map((chip) => (
                <button key={chip} type="button" onClick={() => void askLocalAboutPages(chip)}>
                  {chip}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((t) => {
          const quotesOpen = Boolean(openQuoteTurnIds[t.id]);
          return (
            <div
              key={t.id}
              className={`gemma-msg ${t.role === "user" ? "is-user" : "is-assistant"}`}
            >
              {t.role === "user" ? (
                <div className="gemma-user-bubble">{t.content}</div>
              ) : (
                <div className="gemma-assistant-card">
                  {t.scopeLabel && <div className="gemma-scope-badge">{t.scopeLabel}</div>}
                  <MarkdownContent content={t.content} />
                  {t.citations && t.citations.length > 0 && (
                    <div className="gemma-citations-block">
                      <div className="gemma-citations-header">
                        <span>Sources cited ({t.citations.length})</span>
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          style={{ padding: "1px 6px", fontSize: "0.72rem" }}
                          onClick={() =>
                            setOpenQuoteTurnIds((prev) => ({
                              ...prev,
                              [t.id]: !prev[t.id],
                            }))
                          }
                        >
                          {quotesOpen ? "Hide quotes" : "Inspect quotes"}
                        </button>
                      </div>
                      <div className="gemma-citations-row">
                        {t.citations.map((c, idx) => (
                          <CitationChip
                            key={`${t.id}-${c.evidenceId}`}
                            label={`[${idx + 1}] ${c.sourceTitle}${
                              c.pageNumber ? ` · p.${c.pageNumber}` : ""
                            }`}
                            quote={c.quote}
                            sectionHeading={c.sectionHeading}
                            onClick={() => {
                              if (c.pageNumber) {
                                setJumpRequest({ page: c.pageNumber, requestId: Date.now() });
                                setMobilePane("reader");
                              }
                            }}
                          />
                        ))}
                      </div>
                      {quotesOpen && (
                        <div className="gemma-evidence-drawer">
                          {t.citations.map((c, idx) => (
                            <div key={`q-${t.id}-${c.evidenceId}`} className="gemma-evidence-item">
                              <div className="gemma-evidence-top">
                                <strong>
                                  [{idx + 1}] {c.sourceTitle}
                                  {c.pageNumber ? ` · p.${c.pageNumber}` : ""}
                                </strong>
                                {c.pageNumber && (
                                  <button
                                    type="button"
                                    className="btn-ghost btn-sm"
                                    style={{ padding: "2px 6px", fontSize: "0.72rem", color: "var(--accent)" }}
                                    onClick={() => {
                                      setJumpRequest({
                                        page: c.pageNumber!,
                                        requestId: Date.now(),
                                      });
                                      setMobilePane("reader");
                                    }}
                                  >
                                    Jump to p.{c.pageNumber}
                                  </button>
                                )}
                              </div>
                              {c.quote && (
                                <blockquote className="gemma-evidence-quote">
                                  “{c.quote}”
                                </blockquote>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <div className="gemma-msg-actions">
                    <ReadAloudBar text={t.content} label="Listen" resetKey={t.id} />
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {sending && (
          <div className="gemma-thinking">
            <LuckyCatMascot variant="thinking" size={24} /> Lucky (<code>{gemmaModel}</code>) is reading{" "}
            {scopeMode === "whole_document"
              ? `"${docTitle || "Document"}"`
              : scopeMode === "current_page"
              ? `Page ${currentPage}`
              : `Pages ${Math.min(rangeStart, rangeEnd)}–${Math.max(rangeStart, rangeEnd)}`}
            …
          </div>
        )}

        {error && <div className="studio-alert studio-alert-error">{error}</div>}
        <div ref={chatBottomRef} />
      </div>

      <form
        className="gemma-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void askLocalAboutPages();
        }}
      >
        <textarea
          rows={2}
          placeholder={
            scopeMode === "whole_document"
              ? `Ask Lucky about "${docTitle || "this document"}"…`
              : scopeMode === "current_page"
              ? `Ask Lucky about Page ${currentPage}…`
              : `Ask Lucky about Pages ${Math.min(rangeStart, rangeEnd)}–${Math.max(
                  rangeStart,
                  rangeEnd
                )}…`
          }
          value={prompt}
          disabled={sending}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void askLocalAboutPages();
            }
          }}
        />
        <button
          type="submit"
          className="btn-primary gemma-send-btn"
          disabled={sending || !prompt.trim()}
          aria-label="Send question"
        >
          <Send size={15} />
        </button>
      </form>
        </>
      )}
    </aside>
  );

  if (authRequired) {
    return (
      <AuthScreen
        needsInitialSetup={authMeta.needsInitialSetup}
        allowSignup={authMeta.allowSignup}
        requireInviteCode={authMeta.requireInviteCode}
        onAuthenticated={async () => {
          setAuthRequired(false);
          await refreshLibrary();
        }}
      />
    );
  }

  return (
    <div
      className="studio-shell"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const droppedFile = e.dataTransfer.files?.[0];
        if (droppedFile) void handleOpenLocalFile(droppedFile);
      }}
    >
      <header className="studio-topbar">
        <div className="studio-topbar-left">
          <button
            type="button"
            className="btn-ghost btn-sm hide-narrow"
            onClick={() => setLibraryOpen((o) => !o)}
            title={libraryOpen ? "Hide library files (⌘\\)" : "Show library files (⌘\\)"}
            aria-label="Toggle library files"
          >
            {libraryOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          </button>

          <Link
            href="/"
            className="reader-back-studio-btn"
            title="Return to Notebook Studio"
            aria-label="Back to Studio"
          >
            <ArrowLeft size={14} />
            <LlcLogo size={18} />
            <span>
              <span className="hide-phone">Back to </span>Studio
            </span>
          </Link>
          <span className="studio-divider hide-phone">/</span>
          <strong
            className="reader-doc-title"
            style={{
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              maxWidth: 260,
              minWidth: 0,
            }}
          >
            {docTitle || "Follow-Along PDF Reader"}
          </strong>

          {indexingNotice && (
            <span className="status-pill hide-narrow" style={{ color: "var(--accent)" }}>
              <Loader2 size={12} className="llc-spin" />
              <span>{indexingNotice}</span>
            </span>
          )}
        </div>

        <div className="studio-topbar-right">
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.md,.markdown,.txt,.srt,.vtt"
            hidden
            onChange={(e) => void handleOpenLocalFile(e.target.files?.[0])}
          />
          {canUseDesktop && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => {
                const next = !showDesktopPicker;
                setShowDesktopPicker(next);
                if (next) void browseDesktop(currentDir || undefined);
              }}
              title="Connect Desktop File"
            >
              <HardDrive size={14} />
              <span className="hide-phone">Desktop</span>
            </button>
          )}
          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={() => fileInputRef.current?.click()}
            title="Upload PDF or text to your Library and open in reader"
          >
            <Upload size={14} />
            <span>Upload</span>
          </button>
          <div className="status-pill hide-narrow" title="Active local AI model">
            <span style={{ fontWeight: 550 }}>{gemmaModel}</span>
          </div>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => void toggleReaderTheme()}
            title={theme === "dark" ? "Switch to Sunny Paper mode" : "Switch to Cozy Starlight mode"}
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun size={15} style={{ color: "var(--sunny)" }} /> : <Moon size={15} style={{ color: "var(--accent)" }} />}
          </button>
          {!askOpen && (
            <button
              type="button"
              className="btn-primary btn-sm hide-narrow"
              onClick={() => setAskOpen(true)}
              title="Open Live Notes & Ask Lucky side pane (⌘/)"
            >
              <Columns size={14} /> Notes &amp; AI
            </button>
          )}
        </div>
      </header>

      {toast && (
        <div className="studio-toast" role="status">
          <CheckCircle2 size={15} style={{ color: "var(--green)" }} />
          <span>{toast}</span>
          <button type="button" className="btn-ghost btn-sm" onClick={() => setToast(null)}>
            <X size={13} />
          </button>
        </div>
      )}

      {canUseDesktop && showDesktopPicker && (
        <div
          className="studio-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowDesktopPicker(false);
          }}
        >
          <section
            className="studio-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Open file from Desktop"
          >
            <header className="studio-modal-header">
              <div>
                <h2>Connect PDF or text from your Desktop</h2>
                <p>
                  Connects directly into your Library Files (no duplicate file copies) and opens in
                  the follow-along reader.
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setShowDesktopPicker(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </header>
            <div className="desktop-browser-box">
              <div className="desktop-browser-bar">
                <code>{friendlyDir}</code>
                {parentDir && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => void browseDesktop(parentDir)}
                  >
                    <ArrowUp size={13} /> Up
                  </button>
                )}
              </div>
              <div className="desktop-browser-list">
                {desktopEntries.length === 0 && (
                  <div className="studio-empty-inline">
                    No PDF or text files in {friendlyDir}.
                  </div>
                )}
                {desktopEntries.map((entry) =>
                  entry.kind === "directory" ? (
                    <button
                      key={entry.fullPath}
                      type="button"
                      className="desktop-entry-row"
                      onClick={() => void browseDesktop(entry.fullPath)}
                    >
                      <Folder size={15} style={{ color: "var(--accent)" }} />
                      <span className="desktop-entry-name">{entry.name}/</span>
                    </button>
                  ) : (
                    <div key={entry.fullPath} className="desktop-entry-row is-file">
                      <FileText size={15} style={{ color: "var(--muted)" }} />
                      <span className="desktop-entry-name" style={{ flex: 1 }}>
                        {entry.name}
                      </span>
                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        onClick={() => void handleOpenDesktopEntry(entry)}
                      >
                        Connect & Open
                      </button>
                    </div>
                  )
                )}
              </div>
            </div>
          </section>
        </div>
      )}

      <div className="studio-columns">
        {/* Left Pane: Your Uploaded & Connected Library Files */}
        {(libraryOpen || isMobileViewport) && (
          <aside
            ref={libraryPaneRef}
            className={`sources-pane pane-animate ${mobilePane !== "library" ? "mobile-hidden" : ""}`}
            style={{ width: libraryWidth }}
            aria-label="Library files"
          >
            <div className="sources-pane-header">
              <div>
                <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Database size={14} style={{ color: "var(--accent)" }} /> Library Files
                </strong>
                <small>
                  {librarySources.length === 0
                    ? "No uploaded files yet"
                    : `${librarySources.length} ${
                        librarySources.length === 1 ? "file" : "files"
                      } synced with Studio`}
                </small>
              </div>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => fileInputRef.current?.click()}
                title="Upload PDF or text to Library"
              >
                <Upload size={13} /> Add
              </button>
            </div>

            {librarySources.length > 1 && (
              <div style={{ padding: "8px 8px 2px" }}>
                <div
                  className="source-reader-search"
                  style={{ marginBottom: 0, padding: "4px 9px" }}
                >
                  <Search size={13} style={{ color: "var(--muted)" }} />
                  <input
                    type="search"
                    placeholder="Filter library…"
                    value={libraryFilter}
                    onChange={(e) => setLibraryFilter(e.target.value)}
                    style={{ fontSize: "0.78rem" }}
                  />
                </div>
              </div>
            )}

            <div className="sources-list">
              {librarySources.length === 0 && (
                <div className="sources-empty">
                  <FileText size={22} style={{ color: "var(--muted)" }} />
                  <p>
                    {canUseDesktop
                      ? "Upload any PDF or connect a Desktop file—it saves directly to your Library and LLC Studio Notebooks."
                      : "Upload any PDF, Markdown, or text file—it saves directly to your personal Library and Studio Notebooks."}
                  </p>
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={13} /> Upload First PDF
                  </button>
                </div>
              )}

              {filteredLibrarySources.map((src) => {
                const isActive = activeLibrarySourceId === src.id;
                return (
                  <div
                    key={src.id}
                    className={`source-item-row ${isActive ? "is-inspecting" : ""}`}
                  >
                    <button
                      type="button"
                      className="source-item-open"
                      onClick={() => void openLibrarySource(src)}
                    >
                      {renderSourceIcon(src)}
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="source-item-title">{src.title}</div>
                        <div className="source-item-sub">
                          {src.friendly_local_path
                            ? src.friendly_local_path
                            : `${src.source_type.toUpperCase()} · Library`}
                          {src.last_read_page && src.last_read_page > 1 ? ` · p.${src.last_read_page}` : ""}
                        </div>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          </aside>
        )}

        {libraryOpen && (
          <ResizeHandle
            paneSide="left"
            paneRef={libraryPaneRef}
            width={libraryWidth}
            min={200}
            max={480}
            onResize={setLibraryWidth}
            onReset={resetLibraryWidth}
            onCollapse={() => setLibraryOpen(false)}
            label="Resize library pane"
            className="hide-narrow"
          />
        )}

        {/* Center: Speechify PDF Canvas & Word Hover Stage */}
        <main
          className={`center-studio ${dragActive ? "is-drop-target" : ""} ${
            mobilePane !== "reader" ? "mobile-hidden" : ""
          }`}
          style={{ flex: 1 }}
        >
          {!hasOpenDocument ? (
            <div className="studio-empty-state reader-hero-empty" style={{ flex: 1 }}>
              <div className="reader-hero-card">
                <img
                  src="/brand/studio-hero.jpg"
                  alt=""
                  className="reader-hero-banner"
                  aria-hidden="true"
                />
                <div className="reader-hero-content">
                  <div style={{ display: "flex", justifyContent: "center", marginBottom: 6 }}>
                    <LlcLogo size={52} variant="artwork" />
                  </div>
                  <h2>Follow-Along PDF Reader + Ask a Local</h2>
                  <p>
                    Pick any file from your <strong>Library</strong>, upload a PDF, or press{" "}
                    <strong>⌥⌘X</strong> from anywhere on your Mac to capture &amp; read screen text aloud.
                  </p>
                  <div
                    style={{
                      display: "flex",
                      gap: 10,
                      marginTop: 14,
                      flexWrap: "wrap",
                      justifyContent: "center",
                    }}
                  >
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={15} /> Upload PDF to Library
                    </button>
                    {librarySources.length > 0 && (
                      <button
                        type="button"
                        className="show-narrow-flex"
                        onClick={() => setMobilePane("library")}
                      >
                        <Database size={15} style={{ color: "var(--accent)" }} /> Browse Library ({librarySources.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowDesktopPicker(true);
                        void browseDesktop();
                      }}
                    >
                      <HardDrive size={15} /> Connect from Desktop
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <SpeechifyPdfReader
              key={activeLibrarySourceId || screenCaptureId || "ephemeral-reader"}
              title={docTitle || "Document"}
              pdfUrl={pdfUrl}
              pdfData={pdfData}
              fallbackText={fallbackText}
              screenCaptureMode={Boolean(screenCaptureId)}
              initialPage={initialReaderPage}
              externalJumpPage={jumpRequest}
              autoPlayRequestId={autoPlayRequestId}
              externalCommand={externalCommand}
              onPlaybackStateChange={handlePlaybackStateChange}
              onPageReferenceChange={(st) => setPageState(st)}
              onPageProgressChange={handleSaveReaderPageProgress}
              onQuickAskGemma={(q, sPage, ePage) => {
                setScopeMode(sPage === ePage ? "current_page" : "page_range");
                setRangeStart(sPage);
                setRangeEnd(ePage);
                setAskOpen(true);
                if (companionTab === "notes" && !askFloating) {
                  setCompanionTab("both");
                }
                void askLocalAboutPages(q, sPage, ePage);
              }}
            />
          )}
        </main>

        {/* Right: Docked Resizable Companion Column (Live Notes, Ask AI, or Notes + AI together!) */}
        {askOpen && (!askFloating || companionTab !== "ask") && (
          <ResizeHandle
            paneSide="right"
            paneRef={askPaneRef}
            width={askWidth}
            min={310}
            max={780}
            onResize={setAskWidth}
            onReset={resetAskWidth}
            onCollapse={() => setAskOpen(false)}
            label="Resize Notes & AI pane"
            className="hide-narrow"
          />
        )}
        {((askOpen && (!askFloating || companionTab !== "ask")) || isMobileViewport) && (
          <div
            ref={askPaneRef}
            className={`right-pane-wrap reader-companion-column pane-animate ${
              mobilePane !== "ask" && mobilePane !== "notes" ? "mobile-hidden" : ""
            }`}
            style={{ width: askWidth }}
          >
            {/* Desktop Companion Switcher: Notes | Ask AI | Both */}
            <div className="reader-companion-header hide-narrow">
              <div className="studio-tab-pills">
                <button
                  type="button"
                  className={companionTab === "notes" || askFloating ? "is-active" : ""}
                  onClick={() => setCompanionTab("notes")}
                >
                  <FileText size={13} style={{ color: "var(--sunny)" }} /> Notes
                </button>
                {!askFloating && (
                  <>
                    <button
                      type="button"
                      className={companionTab === "both" ? "is-active" : ""}
                      onClick={() => setCompanionTab("both")}
                      title="Work in your Notes on top and Ask Lucky AI below simultaneously"
                    >
                      <Columns size={13} style={{ color: "var(--accent)" }} /> Notes + AI
                    </button>
                    <button
                      type="button"
                      className={companionTab === "ask" ? "is-active" : ""}
                      onClick={() => setCompanionTab("ask")}
                    >
                      <Sparkles size={13} style={{ color: "var(--accent)" }} /> Ask AI
                    </button>
                  </>
                )}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => {
                    const nextFloat = !askFloating;
                    setAskFloating(nextFloat);
                    if (nextFloat) setCompanionTab("notes");
                  }}
                  title={
                    askFloating
                      ? "Dock AI back into right column"
                      : "Float AI window separately while keeping Notes docked beside the PDF"
                  }
                  aria-label="Toggle floating AI window"
                >
                  {askFloating ? <PanelRight size={14} /> : <PictureInPicture2 size={14} />}
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => setAskOpen(false)}
                  title="Hide side pane"
                  aria-label="Hide side pane"
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>

            {isMobileViewport ? (
              mobilePane === "notes" ? (
                <ReaderNotesPane
                  activeSourceId={activeLibrarySourceId}
                  activeSourceTitle={docTitle}
                  currentPage={hasOpenDocument ? currentPage : null}
                  preferredNotebookId={defaultNotebookId}
                  selectedNoteId={readerActiveNoteId}
                  onSelectedNoteChange={(nId, nbId) => {
                    setReaderActiveNoteId(nId);
                    setReaderActiveNotebookId(nbId);
                  }}
                  refreshNonce={notesRefreshNonce}
                />
              ) : (
                renderReaderChatPanel("column", true)
              )
            ) : askFloating || companionTab === "notes" ? (
              <ReaderNotesPane
                activeSourceId={activeLibrarySourceId}
                activeSourceTitle={docTitle}
                currentPage={hasOpenDocument ? currentPage : null}
                preferredNotebookId={defaultNotebookId}
                selectedNoteId={readerActiveNoteId}
                onSelectedNoteChange={(nId, nbId) => {
                  setReaderActiveNoteId(nId);
                  setReaderActiveNotebookId(nbId);
                }}
                refreshNonce={notesRefreshNonce}
              />
            ) : companionTab === "ask" ? (
              renderReaderChatPanel("column", true)
            ) : (
              <div className="reader-companion-split">
                <div className="reader-companion-split-top">
                  <ReaderNotesPane
                    activeSourceId={activeLibrarySourceId}
                    activeSourceTitle={docTitle}
                    currentPage={hasOpenDocument ? currentPage : null}
                    preferredNotebookId={defaultNotebookId}
                    selectedNoteId={readerActiveNoteId}
                    onSelectedNoteChange={(nId, nbId) => {
                      setReaderActiveNoteId(nId);
                      setReaderActiveNotebookId(nbId);
                    }}
                    refreshNonce={notesRefreshNonce}
                  />
                </div>
                <div className="reader-companion-split-bottom">
                  {renderReaderChatPanel("column", true)}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Space-Saving Floating Launcher & 2D Resizable AI Window in Reader (Desktop) */}
      {!isMobileViewport && hasOpenDocument && askFloating && (
        <div className="hide-narrow">
          <FloatingAiShell
            open={askFloating}
            onOpen={() => setAskFloating(true)}
            badgeText={scopeMode === "whole_document" ? "Book" : `p.${currentPage}`}
            storageKeyPrefix="llc.float.reader"
          >
            {renderReaderChatPanel("floating")}
          </FloatingAiShell>
        </div>
      )}

      {/* MOBILE BOTTOM SWITCHER FOR READER */}
      <nav className="mobile-bottom-bar" aria-label="Reader mobile view switcher">
        <button
          type="button"
          className={mobilePane === "library" ? "is-active" : ""}
          onClick={() => setMobilePane("library")}
        >
          <Database size={16} style={{ color: "var(--sky)" }} />
          <span>Library</span>
          <small className="mobile-nav-badge">{librarySources.length}</small>
        </button>
        <button
          type="button"
          className={mobilePane === "reader" ? "is-active" : ""}
          onClick={() => setMobilePane("reader")}
        >
          <Headphones size={16} style={{ color: "var(--coral)" }} />
          <span>Reader</span>
          {hasOpenDocument && <small className="mobile-nav-badge">p.{currentPage}</small>}
        </button>
        <button
          type="button"
          className={mobilePane === "notes" ? "is-active" : ""}
          onClick={() => setMobilePane("notes")}
        >
          <FileText size={16} style={{ color: "var(--sunny)" }} />
          <span>Notes</span>
        </button>
        <button
          type="button"
          className={mobilePane === "ask" ? "is-active" : ""}
          onClick={() => setMobilePane("ask")}
        >
          <LuckyCatMascot variant="avatar" size={18} />
          <span>Ask AI</span>
        </button>
      </nav>

      <SelectionSpeechController
        clipLabel={hasOpenDocument ? `Clip p. ${currentPage}` : "Clip to Note"}
        onClipSelection={async (quote) => {
          const res = await fetch("/api/workspace", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "clip_to_note",
              notebookId: readerActiveNotebookId || defaultNotebookId || undefined,
              noteId: readerActiveNoteId || undefined,
              quote,
              sourceTitle: docTitle || "Reader Excerpt",
              sourceId: activeLibrarySourceId || undefined,
              pageNumber: hasOpenDocument ? currentPage : undefined,
            }),
          });
          const result = await res.json();
          if (!res.ok || result.error) throw new Error(result.error || "Could not clip excerpt.");
          if (result.noteId) setReaderActiveNoteId(result.noteId);
          setNotesRefreshNonce((n) => n + 1);
          setAskOpen(true);
          if (companionTab === "ask" && !askFloating) {
            setCompanionTab("both");
          }
          showToast(`Clipped p. ${currentPage} straight into "${result.noteTitle}"!`);
        }}
        onAskSelection={(quote) => {
          setAskOpen(true);
          if (companionTab === "notes" && !askFloating) {
            setCompanionTab("both");
          }
          setMobilePane("ask");
          const loc = docTitle ? ` ("${docTitle}", p. ${currentPage})` : "";
          setPrompt(`Explain this highlighted passage clearly${loc}:\n\n> ${quote.slice(0, 1200)}`);
        }}
      />
    </div>
  );
}
