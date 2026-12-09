"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  Columns,
  Download,
  FileText,
  Globe,
  GraduationCap,
  HardDrive,
  Headphones,
  LogOut,
  Mic,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Pencil,
  Play,
  Plus,
  Radio,
  Search,
  Settings,
  Shield,
  Sun,
  Trash2,
  User,
  Users,
  Video,
  X,
} from "lucide-react";
import AuthScreen from "@/components/AuthScreen";
import PopoverMenu from "@/components/PopoverMenu";
import AddSourceModal from "@/components/AddSourceModal";
import AudioOverviewModal from "@/components/AudioOverviewModal";
import MeetingTranscribeManager from "@/components/MeetingTranscribeManager";
import ResizeHandle, { usePersistentBoolean, usePersistentWidth } from "@/components/ResizeHandle";
import FloatingAiShell from "@/components/FloatingAiShell";
import SourceReader, { type StudioChunk, type StudioSource } from "@/components/SourceReader";
import type { ReaderPageReferenceState } from "@/components/SpeechifyPdfReader";
import NoteEditor, { type StudioCitation, type StudioNote } from "@/components/NoteEditor";
import type { NotesLayoutMode } from "@/components/NotesDatabaseView";
import type { NoteStatusId } from "@/lib/note-properties";
import StudyQuizPanel, { type StudioAttempt, type StudioQuestion } from "@/components/StudyQuizPanel";
import GemmaChatPanel, { type ChatConversation, type ChatMessageRow } from "@/components/GemmaChatPanel";
import SelectionSpeechController from "@/components/SelectionSpeechController";
import StudioSettingsModal, { type SettingsModalTab } from "@/components/StudioSettingsModal";
import WorkspaceSearch from "@/components/WorkspaceSearch";
import LlcLogo from "@/components/LlcLogo";
import LuckyCatMascot from "@/components/LuckyCatMascot";
import { persistReadingProgressToServer, writeSavedBookPageLocal } from "@/lib/reading-progress";
import { summarizeReviewStats } from "@/lib/spaced-repetition";
import type { SearchResult } from "@/lib/workspace-search";
import type { PersonalizationProfile } from "@/types/personalization";

interface NotebookItem {
  id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

interface StudioPayload {
  user: {
    id: string;
    name: string;
    email: string;
    timezone: string;
    role: "admin" | "member";
    workspaceId: string;
  };
  capabilities?: {
    canUseDesktop: boolean;
    isAdmin: boolean;
  };
  personalization?: PersonalizationProfile;
  mobileAccessUrl?: string | null;
  workspace?: {
    id: string;
    theme?: "dark" | "light";
    sidebar_collapsed?: number;
    last_active_space_id?: string | null;
  };
  dbConnection: {
    dbPath: string;
    friendlyPath: string;
    isDefault: boolean;
  };
  gemma: {
    baseUrl: string;
    defaultModel: string;
    status: string;
    statusMessage: string | null;
    models: string[];
  };
  notebooks: NotebookItem[];
  pages: StudioNote[];
  sources: StudioSource[];
  sourceChunks: StudioChunk[];
  sourceSpaceLinks: Array<{ source_id: string; space_id: string }>;
  citations: StudioCitation[];
  conversations: ChatConversation[];
  messages: ChatMessageRow[];
  questions: StudioQuestion[];
  attempts: StudioAttempt[];
}

export default function NotebookStudioApp() {
  const [data, setData] = useState<StudioPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [showIntroSplash, setShowIntroSplash] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [authMeta, setAuthMeta] = useState({
    needsInitialSetup: false,
    allowSignup: true,
    requireInviteCode: false,
  });
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = usePersistentBoolean("llc.pane.ask.open", true);
  const [aiFloating, setAiFloating] = usePersistentBoolean("llc.pane.ask.floating", false);
  const [mobilePane, setMobilePane] = useState<"sources" | "studio" | "gemma">("studio");
  const [isMobileViewport, setIsMobileViewport] = useState(false);

  const [activeNotebookId, setActiveNotebookId] = useState<string | null>(null);
  const [centerTab, setCenterTab] = useState<"notes" | "read_notes" | "study" | "source">("notes");
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [notesLayoutMode, setNotesLayoutMode] = useState<NotesLayoutMode>("table");
  const splitBookPaneRef = useRef<HTMLDivElement | null>(null);
  const [splitBookWidth, setSplitBookWidth, resetSplitBookWidth] = usePersistentWidth(
    "llc.pane.readNotesBook",
    520,
    300,
    980
  );
  const [readerPlayback, setReaderPlayback] = useState<{
    playing: boolean;
    paused: boolean;
    generating: boolean;
  }>({ playing: false, paused: false, generating: false });
  const [readerExtCmd, setReaderExtCmd] = useState<{
    action: "togglePause" | "stop" | "play";
    requestId: number;
  } | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("llc.notes.layout");
      if (saved === "table" || saved === "status" || saved === "editor") {
        setNotesLayoutMode(saved);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleNotesLayoutChange = useCallback((next: NotesLayoutMode) => {
    setNotesLayoutMode(next);
    try {
      window.localStorage.setItem("llc.notes.layout", next);
    } catch {
      // ignore
    }
  }, []);
  const [inspectedSource, setInspectedSource] = useState<{
    sourceId: string;
    evidenceId?: string | null;
  } | null>(null);
  const [jumpToPageRequest, setJumpToPageRequest] = useState<{
    page: number;
    requestId: number;
  } | null>(null);
  const [readerPageState, setReaderPageState] = useState<ReaderPageReferenceState | null>(null);
  const [quickPageAskRequest, setQuickPageAskRequest] = useState<{
    id: number;
    prompt: string;
    startPage: number;
    endPage: number;
  } | null>(null);
  const [quickDraftRequest, setQuickDraftRequest] = useState<{
    id: number;
    text: string;
  } | null>(null);

  const [selectedSourceIdsByNotebook, setSelectedSourceIdsByNotebook] = useState<
    Record<string, string[]>
  >({});
  const [activeConversationByNotebook, setActiveConversationByNotebook] = useState<
    Record<string, string | null>
  >({});

  // Modals & inline notebook controls
  const [addSourceOpen, setAddSourceOpen] = useState(false);
  const [audioOverviewOpen, setAudioOverviewOpen] = useState(false);
  const [transcribeOpen, setTranscribeOpen] = useState(false);
  const [transcribeActive, setTranscribeActive] = useState(false);
  const [settingsModal, setSettingsModal] = useState<{
    open: boolean;
    tab: SettingsModalTab;
  }>({ open: false, tab: "account" });
  const [searchOpen, setSearchOpen] = useState(false);
  const [newNotebookOpen, setNewNotebookOpen] = useState(false);
  const [newNotebookName, setNewNotebookName] = useState("");
  const [renamingNotebook, setRenamingNotebook] = useState(false);
  const [renameText, setRenameText] = useState("");
  const [linkExistingId, setLinkExistingId] = useState("");
  const [toast, setToast] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState("");

  // Resizable columns (widths remembered per pane)
  const leftPaneRef = useRef<HTMLElement | null>(null);
  const rightPaneRef = useRef<HTMLDivElement | null>(null);
  const [leftWidth, setLeftWidth, resetLeftWidth] = usePersistentWidth("llc.pane.sources", 280, 200, 520);
  const [rightWidth, setRightWidth, resetRightWidth] = usePersistentWidth("llc.pane.ask", 390, 300, 720);

  const initialProbeDone = useRef(false);
  const themeInitialized = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 3800);
  }, []);

  const resetClientWorkspaceState = useCallback(() => {
    setData(null);
    setActiveNotebookId(null);
    setSelectedNoteId(null);
    setInspectedSource(null);
    setSelectedSourceIdsByNotebook({});
    setActiveConversationByNotebook({});
    setAddSourceOpen(false);
    setAudioOverviewOpen(false);
    setTranscribeOpen(false);
    setSearchOpen(false);
    setSettingsModal({ open: false, tab: "account" });
    themeInitialized.current = false;
    initialProbeDone.current = false;
  }, []);

  const loadAuthMeta = useCallback(async () => {
    try {
      const r = await fetch("/api/auth/me", { cache: "no-store" });
      const meta = await r.json().catch(() => ({}));
      setAuthMeta({
        needsInitialSetup: Boolean(meta.needsInitialSetup),
        allowSignup: meta.allowSignup !== false,
        requireInviteCode: Boolean(meta.requireInviteCode),
      });
    } catch {
      // ignore transient auth metadata lookup error
    }
  }, []);

  const refreshStudio = useCallback(async () => {
    try {
      const res = await fetch("/api/workspace?light=1", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (res.status === 401) {
        resetClientWorkspaceState();
        await loadAuthMeta();
        setAuthRequired(true);
        setShowIntroSplash(false);
        setLoadError("");
        return;
      }
      if (!res.ok || json.error) {
        throw new Error(json.error || "Failed to load workspace.");
      }
      const payload = json as StudioPayload;
      setAuthRequired(false);
      setAuthNotice(null);
      setData(payload);
      setLoadError("");

      if (!themeInitialized.current) {
        themeInitialized.current = true;
        setTheme(payload.workspace?.theme === "light" ? "light" : "dark");
        setLeftOpen(payload.workspace?.sidebar_collapsed !== 1);
      }

      setActiveNotebookId((curr) => {
        if (curr && payload.notebooks.some((nb) => nb.id === curr)) return curr;
        const saved = payload.workspace?.last_active_space_id;
        if (saved && payload.notebooks.some((nb) => nb.id === saved)) return saved;
        return payload.notebooks[0]?.id || null;
      });
    } catch (err) {
      setLoadError((err as Error).message || "Could not load Notebook Studio.");
    } finally {
      setLoading(false);
    }
  }, [resetClientWorkspaceState, loadAuthMeta]);

  const handleSignOut = useCallback(
    async (notice?: string) => {
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      resetClientWorkspaceState();
      setAuthNotice(notice || "You have signed out.");
      setAuthRequired(true);
      setShowIntroSplash(false);
      setLoadError("");
      await loadAuthMeta();
    },
    [resetClientWorkspaceState, loadAuthMeta]
  );

  useEffect(() => {
    void refreshStudio();
  }, [refreshStudio]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (window.sessionStorage.getItem("llc.splash.seen") === "1") {
        setShowIntroSplash(false);
        return;
      }
      window.sessionStorage.setItem("llc.splash.seen", "1");
    } catch {
      // ignore sessionStorage restrictions
    }
    const timer = window.setTimeout(() => setShowIntroSplash(false), 3600);
    return () => window.clearTimeout(timer);
  }, []);

  // Silently probe local Ollama once on startup so Gemma status badge updates automatically
  useEffect(() => {
    if (!data || initialProbeDone.current) return;
    initialProbeDone.current = true;
    void fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "test_gemma" }),
    })
      .then(() => refreshStudio())
      .catch(() => {});
  }, [data, refreshStudio]);

  useEffect(() => {
    if (!authRequired) {
      document.documentElement.setAttribute("data-theme", theme);
    }
  }, [theme, authRequired]);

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
      const key = e.key.toLowerCase();
      if (key === "k") {
        e.preventDefault();
        setSearchOpen(true);
      } else if (key === "\\") {
        // ⌘\ → toggle Sources pane
        e.preventDefault();
        setLeftOpen((v) => !v);
      } else if (key === "/") {
        // ⌘/ → toggle Ask a local pane
        e.preventDefault();
        setRightOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const activeNotebook = useMemo(() => {
    if (!data) return null;
    return data.notebooks.find((n) => n.id === activeNotebookId) || data.notebooks[0] || null;
  }, [data, activeNotebookId]);

  const notebookSources = useMemo(() => {
    if (!data || !activeNotebook) return [];
    const linkedSet = new Set(
      data.sourceSpaceLinks
        .filter((l) => l.space_id === activeNotebook.id)
        .map((l) => l.source_id)
    );
    return data.sources.filter((s) => linkedSet.has(s.id));
  }, [data, activeNotebook]);

  const visibleNotebookSources = useMemo(() => {
    const q = sourceFilter.trim().toLowerCase();
    if (!q) return notebookSources;
    return notebookSources.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        (s.friendly_local_path || "").toLowerCase().includes(q) ||
        s.source_type.toLowerCase().includes(q)
    );
  }, [notebookSources, sourceFilter]);

  const unlinkedSources = useMemo(() => {
    if (!data || !activeNotebook) return [];
    const linkedIds = new Set(notebookSources.map((s) => s.id));
    return data.sources.filter((s) => !linkedIds.has(s.id));
  }, [data, activeNotebook, notebookSources]);

  const notebookNotes = useMemo(() => {
    if (!data || !activeNotebook) return [];
    return data.pages.filter((p) => p.space_id === activeNotebook.id);
  }, [data, activeNotebook]);

  const notebookQuestionCount = useMemo(() => {
    if (!data || !activeNotebook) return 0;
    return data.questions.filter((q) => q.space_id === activeNotebook.id).length;
  }, [data, activeNotebook]);

  // Default all ready sources in a notebook to checked unless user customized selection
  const selectedSourceIds = useMemo(() => {
    if (!activeNotebook) return [];
    const availableIds = notebookSources.map((s) => s.id);
    const custom = selectedSourceIdsByNotebook[activeNotebook.id];
    if (!custom) return availableIds;
    return custom.filter((id) => availableIds.includes(id));
  }, [activeNotebook, notebookSources, selectedSourceIdsByNotebook]);

  const checkedSources = useMemo(
    () =>
      notebookSources
        .filter((s) => selectedSourceIds.includes(s.id))
        .map((s) => ({ id: s.id, title: s.title })),
    [notebookSources, selectedSourceIds]
  );

  function selectOnlySource(sourceId: string) {
    if (!activeNotebook) return;
    setSelectedSourceIdsByNotebook((prev) => ({
      ...prev,
      [activeNotebook.id]: [sourceId],
    }));
  }

  function selectAllNotebookSources() {
    if (!activeNotebook) return;
    setSelectedSourceIdsByNotebook((prev) => ({
      ...prev,
      [activeNotebook.id]: notebookSources.map((s) => s.id),
    }));
  }

  function toggleSourceChecked(sourceId: string) {
    if (!activeNotebook) return;
    const current = new Set(selectedSourceIds);
    if (current.has(sourceId)) current.delete(sourceId);
    else current.add(sourceId);
    setSelectedSourceIdsByNotebook((prev) => ({
      ...prev,
      [activeNotebook.id]: Array.from(current),
    }));
  }

  function toggleAllSources() {
    if (!activeNotebook) return;
    const allIds = notebookSources.map((s) => s.id);
    const next = selectedSourceIds.length === allIds.length ? [] : allIds;
    setSelectedSourceIdsByNotebook((prev) => ({
      ...prev,
      [activeNotebook.id]: next,
    }));
  }

  async function switchNotebook(notebookId: string) {
    setActiveNotebookId(notebookId);
    setSelectedNoteId(null);
    setInspectedSource(null);
    setCenterTab("notes");
    setRenamingNotebook(false);
    await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_appearance", lastActiveSpaceId: notebookId }),
    }).catch(() => {});
  }

  async function handleCreateNotebook(e: React.FormEvent) {
    e.preventDefault();
    if (!newNotebookName.trim()) return;
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create_notebook", name: newNotebookName.trim() }),
    });
    const out = await res.json();
    if (res.ok && out.notebookId) {
      setNewNotebookName("");
      setNewNotebookOpen(false);
      await refreshStudio();
      setActiveNotebookId(out.notebookId);
      setSelectedNoteId(out.noteId || null);
      setCenterTab("notes");
      showToast("Notebook created.");
    }
  }

  async function handleRenameNotebook(e: React.FormEvent) {
    e.preventDefault();
    if (!activeNotebook || !renameText.trim()) return;
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update_notebook",
        notebookId: activeNotebook.id,
        name: renameText.trim(),
      }),
    });
    if (res.ok) {
      setRenamingNotebook(false);
      await refreshStudio();
      showToast("Notebook renamed.");
    }
  }

  async function handleDeleteNotebook() {
    if (!activeNotebook || !data || data.notebooks.length <= 1) return;
    if (!window.confirm(`Delete notebook "${activeNotebook.name}"?`)) return;
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete_notebook", notebookId: activeNotebook.id }),
    });
    if (res.ok) {
      setActiveNotebookId(null);
      await refreshStudio();
      showToast("Notebook removed.");
    }
  }

  async function handleCreateNote(opts?: { status?: NoteStatusId; category?: string }) {
    if (!activeNotebook) return;
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create_note",
        notebookId: activeNotebook.id,
        title: "Untitled Note",
        content: "",
        status: opts?.status,
        category: opts?.category,
      }),
    });
    const out = await res.json();
    if (res.ok && out.noteId) {
      await refreshStudio();
      setSelectedNoteId(out.noteId);
      setCenterTab("notes");
      handleNotesLayoutChange("editor");
    }
  }

  async function handleUpdateNoteMeta(
    noteId: string,
    patch: { title?: string; status?: NoteStatusId; category?: string; noteDate?: string | null }
  ) {
    // Optimistic UI update so Kanban drag-and-drop and inline table edits feel instantaneous
    setData((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        pages: prev.pages.map((p) =>
          p.id === noteId
            ? {
                ...p,
                title: patch.title !== undefined ? patch.title : p.title,
                status: patch.status !== undefined ? patch.status : p.status,
                category: patch.category !== undefined ? patch.category : p.category,
                note_date: patch.noteDate !== undefined ? patch.noteDate : p.note_date,
                updated_at: new Date().toISOString(),
              }
            : p
        ),
      };
    });

    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update_note_meta",
        noteId,
        ...patch,
      }),
    });
    if (!res.ok) {
      await refreshStudio();
      showToast("Could not update note properties.");
    }
  }

  async function handleDeleteNote(noteId: string) {
    await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "delete_note", noteId }),
    });
    if (selectedNoteId === noteId) setSelectedNoteId(null);
    await refreshStudio();
  }

  async function handleExportNotebook() {
    if (!activeNotebook) return;
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "export_notebook_markdown", notebookId: activeNotebook.id }),
    });
    const out = await res.json();
    if (res.ok && typeof out.markdown === "string") {
      const blob = new Blob([out.markdown], { type: "text/markdown" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${activeNotebook.name.replace(/[^a-z0-9_-]+/gi, "_")}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("Exported notebook as Markdown.");
    }
  }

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

  const handleSaveReadingProgress = useCallback((sourceId: string, page: number) => {
    const cleanPage = Math.max(1, Math.floor(page));
    setData((prev) => {
      if (!prev) return prev;
      const target = prev.sources.find((s) => s.id === sourceId);
      writeSavedBookPageLocal(sourceId, target?.title, cleanPage);
      return {
        ...prev,
        sources: prev.sources.map((s) =>
          s.id === sourceId ? { ...s, last_read_page: cleanPage } : s
        ),
      };
    });

    const existing = pendingProgressRef.current[sourceId];
    if (existing) window.clearTimeout(existing.timer);
    const timer = window.setTimeout(() => {
      delete pendingProgressRef.current[sourceId];
      void persistReadingProgressToServer(sourceId, cleanPage);
    }, 350);
    pendingProgressRef.current[sourceId] = { timer, page: cleanPage };
  }, []);

  function openSourceReader(sourceId: string, evidenceId?: string | null, pageNumber?: number | null) {
    setInspectedSource({ sourceId, evidenceId });
    if (pageNumber && pageNumber >= 1) {
      setJumpToPageRequest({ page: pageNumber, requestId: Date.now() });
    } else {
      setJumpToPageRequest(null);
    }
    setCenterTab((curr) => (curr === "read_notes" ? "read_notes" : "source"));
    setMobilePane("studio");
  }

  async function handleToggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_appearance", theme: next }),
    }).catch(() => {});
  }

  async function handleToggleLeft() {
    const next = !leftOpen;
    setLeftOpen(next);
    await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "update_appearance", sidebarCollapsed: !next }),
    }).catch(() => {});
  }

  function sourceTypeIcon(src: StudioSource) {
    if (src.local_file_path)
      return <HardDrive size={14} style={{ color: "var(--sky)", flexShrink: 0 }} />;
    if (src.source_type === "youtube")
      return <Video size={14} style={{ color: "var(--berry)", flexShrink: 0 }} />;
    if (src.source_type === "transcript")
      return <Mic size={14} style={{ color: "var(--accent)", flexShrink: 0 }} />;
    if (src.origin_url?.startsWith("note://"))
      return <Pencil size={14} style={{ color: "var(--sunny)", flexShrink: 0 }} />;
    if (src.source_type === "webpage")
      return <Globe size={14} style={{ color: "var(--sky)", flexShrink: 0 }} />;
    if (src.source_type === "pdf")
      return <FileText size={14} style={{ color: "var(--coral)", flexShrink: 0 }} />;
    return <FileText size={14} style={{ color: "var(--mint)", flexShrink: 0 }} />;
  }

  if (authRequired) {
    return (
      <AuthScreen
        needsInitialSetup={authMeta.needsInitialSetup}
        allowSignup={authMeta.allowSignup}
        requireInviteCode={authMeta.requireInviteCode}
        initialNotice={authNotice}
        onAuthenticated={async () => {
          setAuthRequired(false);
          setAuthNotice(null);
          setLoading(true);
          await refreshStudio();
        }}
      />
    );
  }

  if ((loading && !data) || (showIntroSplash && !loadError)) {
    return (
      <div className="studio-loading-screen">
        <div className="studio-loading-card has-video">
          <div className="studio-loading-video-wrap">
            <video
              src="/brand/loading-lucky.mp4"
              autoPlay
              loop
              muted
              playsInline
              preload="auto"
              className="studio-loading-video"
              onError={() => setShowIntroSplash(false)}
            />
          </div>
          <div className="studio-loading-footer">
            <h2>Opening Local Learners Club…</h2>
            <p>
              {data
                ? "Your study studio is ready."
                : "Connecting your local notebooks, sources, and local AI models."}
            </p>
            {!data ? (
              <div className="studio-loading-bar" aria-hidden="true" />
            ) : (
              <button
                type="button"
                className="btn-primary btn-sm"
                style={{ marginTop: 12 }}
                onClick={() => setShowIntroSplash(false)}
              >
                Enter Studio
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (loadError || !data || !activeNotebook) {
    return (
      <div className="studio-loading-screen">
        <div className="studio-loading-card">
          <h2>Could not open workspace</h2>
          <p>{loadError || "Unknown error"}</p>
          <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 12, flexWrap: "wrap" }}>
            <button type="button" className="btn-primary" onClick={() => void refreshStudio()}>
              Retry
            </button>
            {data?.capabilities?.canUseDesktop && (
              <button
                type="button"
                onClick={async () => {
                  await fetch("/api/desktop", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ action: "connect_database", dbPath: null }),
                  });
                  await refreshStudio();
                }}
              >
                Reset to Default Studio DB
              </button>
            )}
            <button type="button" className="btn-ghost" onClick={() => void handleSignOut()}>
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const canUseDesktop = Boolean(data.capabilities?.canUseDesktop);
  const isAdmin = data.user.role === "admin";
  const activeInspectedSource = inspectedSource
    ? data.sources.find((s) => s.id === inspectedSource.sourceId) || null
    : null;

  const activeLocalModel = "qwen4:latest";
  const nonEmptyNotebookNotes = notebookNotes
    .filter((n) => (n.markdown || n.plain_text || "").trim().length > 0)
    .map((n) => ({ id: n.id, title: n.title, category: n.category }));
  const totalNonEmptyWorkspaceNotes = data.pages.filter(
    (p) => (p.markdown || p.plain_text || "").trim().length > 0
  ).length;
  const totalReadyWorkspaceBooks = data.sources.filter(
    (s) => s.status === "ready" && !s.origin_url?.startsWith("note://")
  ).length;
  const activeNotebookQuestions = data.questions.filter((q) => q.space_id === activeNotebook.id);
  const dueReviewCount = summarizeReviewStats(activeNotebookQuestions).dueCount;
  const currentSelectedNote =
    notebookNotes.find((n) => n.id === selectedNoteId) || notebookNotes[0] || null;
  const profileIncomplete =
    !data.personalization ||
    (!data.personalization.about?.trim() &&
      !data.personalization.goals?.trim() &&
      !data.personalization.preferences?.trim());

  const openNoteById = (noteId: string) => {
    const target = data.pages.find((p) => p.id === noteId);
    if (target?.space_id && target.space_id !== activeNotebook.id) {
      setActiveNotebookId(target.space_id);
    }
    setSelectedNoteId(noteId);
    setCenterTab((curr) => (curr === "read_notes" ? "read_notes" : "notes"));
    handleNotesLayoutChange("editor");
    setMobilePane("studio");
  };

  const isBookVisible = centerTab === "source" || centerTab === "read_notes";

  const enterReadAndNotesMode = () => {
    if (!activeInspectedSource && notebookSources.length > 0) {
      // Pick the most recently read PDF/book in this notebook, or first ready source
      const preferred =
        notebookSources.find((s) => s.source_type === "pdf" && (s.last_read_page || 0) > 1) ||
        notebookSources.find((s) => s.source_type === "pdf") ||
        notebookSources[0];
      if (preferred) {
        setInspectedSource({ sourceId: preferred.id, evidenceId: null });
      }
    }
    // On standard laptop screens, collapse the left file list automatically when
    // Book + Notes + Docked AI are all open so all three columns stay spacious
    if (
      typeof window !== "undefined" &&
      window.innerWidth < 1520 &&
      leftOpen &&
      rightOpen &&
      !aiFloating
    ) {
      setLeftOpen(false);
    }
    setCenterTab("read_notes");
    setMobilePane("studio");
  };

  const renderNoteEditor = (compactSplitMode: boolean) => (
    <NoteEditor
      notebookId={activeNotebook.id}
      notes={notebookNotes}
      selectedNoteId={selectedNoteId}
      layoutMode={notesLayoutMode}
      onLayoutModeChange={handleNotesLayoutChange}
      citations={data.citations}
      sources={data.sources}
      compactSplit={compactSplitMode}
      activeBookRef={
        activeInspectedSource
          ? {
              sourceId: activeInspectedSource.id,
              title: activeInspectedSource.title,
              page: readerPageState?.currentPage ?? activeInspectedSource.last_read_page ?? 1,
            }
          : null
      }
      onSelectNote={(id) => setSelectedNoteId(id)}
      onCreateNote={handleCreateNote}
      onDeleteNote={handleDeleteNote}
      onUpdateNoteMeta={handleUpdateNoteMeta}
      onAddNoteAsSource={async ({ id, title, content }) => {
        const res = await fetch("/api/sources", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "add_note_as_source",
            noteId: id,
            spaceId: activeNotebook.id,
            title,
            content,
          }),
        });
        const result = await res.json();
        if (!res.ok || result.error) {
          showToast(result.error || "Could not add note as source.");
          return;
        }
        await refreshStudio();
        if (result.sourceId) {
          setSelectedSourceIdsByNotebook((prev) => {
            const existing = prev[activeNotebook.id];
            if (!existing) return prev;
            return {
              ...prev,
              [activeNotebook.id]: Array.from(new Set([...existing, result.sourceId])),
            };
          });
        }
        showToast(
          result.statusMessage || `Added note "${title}" as a source for your local models.`
        );
      }}
      onOpenCitation={(sourceId, evidenceId, pageNumber) =>
        openSourceReader(sourceId, evidenceId, pageNumber)
      }
      onSaved={refreshStudio}
    />
  );

  const renderStudioChatPanel = (layoutMode: "column" | "floating") => (
    <GemmaChatPanel
      notebookId={activeNotebook.id}
      notebookName={activeNotebook.name}
      selectedSourceIds={selectedSourceIds}
      checkedSources={checkedSources}
      totalNotebookSources={notebookSources.length}
      notebookNotes={nonEmptyNotebookNotes}
      allWorkspaceBooksCount={totalReadyWorkspaceBooks}
      allWorkspaceNotesCount={totalNonEmptyWorkspaceNotes}
      activeGemmaModel={activeLocalModel}
      conversations={data.conversations}
      messages={data.messages}
      activeConversationId={activeConversationByNotebook[activeNotebook.id] ?? null}
      onSelectConversation={(nextConvId) =>
        setActiveConversationByNotebook((prev) => ({
          ...prev,
          [activeNotebook.id]: nextConvId,
        }))
      }
      activeReaderSource={
        isBookVisible && activeInspectedSource && readerPageState
          ? {
              sourceId: activeInspectedSource.id,
              sourceTitle: activeInspectedSource.title,
              pageState: readerPageState,
            }
          : null
      }
      quickPageAskRequest={quickPageAskRequest}
      quickDraftRequest={quickDraftRequest}
      profileIncomplete={profileIncomplete}
      onOpenProfileSettings={() => setSettingsModal({ open: true, tab: "profile" })}
      layoutMode={layoutMode}
      onToggleLayoutMode={() => {
        if (layoutMode === "column") {
          setAiFloating(true);
        } else {
          setAiFloating(false);
          setRightOpen(true);
        }
      }}
      onSelectAllSources={selectAllNotebookSources}
      onOpenCitation={(sourceId, evidenceId, pageNumber) =>
        openSourceReader(sourceId, evidenceId, pageNumber)
      }
      onOpenNote={openNoteById}
      onSavedAsNote={(noteId) => {
        setSelectedNoteId(noteId);
        setCenterTab("notes");
        handleNotesLayoutChange("editor");
        setMobilePane("studio");
        showToast("Saved response as a Note.");
      }}
      onRefresh={refreshStudio}
      onCollapse={() => setRightOpen(false)}
    />
  );

  return (
    <div className="studio-shell">
      {/* QUIET TOP HEADER */}
      <header className="studio-topbar">
        <div className="studio-topbar-left">
          <button
            type="button"
            className="btn-ghost btn-sm hide-narrow"
            onClick={() => void handleToggleLeft()}
            title={leftOpen ? "Hide sources pane (⌘\\)" : "Show sources pane (⌘\\)"}
            aria-label="Toggle sources pane"
          >
            {leftOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          </button>

          <span className="studio-brand" title="Local Learners Club (LLC)">
            <LlcLogo size={22} />
            <span className="hide-narrow">Local Learners Club</span>
            <span className="show-narrow-only">LLC</span>
          </span>
          <span className="studio-divider hide-phone">/</span>

          {!renamingNotebook ? (
            <div className="notebook-switcher-group">
              <select
                aria-label="Active notebook"
                className="notebook-select"
                value={activeNotebook.id}
                onChange={(e) => void switchNotebook(e.target.value)}
              >
                {data.notebooks.map((nb) => (
                  <option key={nb.id} value={nb.id}>
                    {nb.name}
                  </option>
                ))}
              </select>

              <PopoverMenu
                trigger={<MoreHorizontal size={15} />}
                triggerTitle="Notebook actions"
                ariaLabel="Notebook actions"
                align="left"
                minWidth={196}
              >
                {(close) => (
                  <>
                    <button
                      type="button"
                      className="studio-popover-item"
                      role="menuitem"
                      onClick={() => {
                        setNewNotebookOpen(true);
                        close();
                      }}
                    >
                      <Plus size={14} /> New notebook
                    </button>
                    <button
                      type="button"
                      className="studio-popover-item"
                      role="menuitem"
                      onClick={() => {
                        setRenameText(activeNotebook.name);
                        setRenamingNotebook(true);
                        close();
                      }}
                    >
                      <Pencil size={14} /> Rename notebook
                    </button>
                    <button
                      type="button"
                      className="studio-popover-item"
                      role="menuitem"
                      onClick={() => {
                        close();
                        void handleExportNotebook();
                      }}
                    >
                      <Download size={14} /> Export notebook (.md)
                    </button>
                    {data.notebooks.length > 1 && (
                      <>
                        <div className="studio-popover-divider" />
                        <button
                          type="button"
                          className="studio-popover-item is-danger"
                          role="menuitem"
                          onClick={() => {
                            close();
                            void handleDeleteNotebook();
                          }}
                        >
                          <Trash2 size={14} /> Delete notebook
                        </button>
                      </>
                    )}
                  </>
                )}
              </PopoverMenu>
            </div>
          ) : (
            <form className="notebook-inline-form" onSubmit={(e) => void handleRenameNotebook(e)}>
              <input
                autoFocus
                value={renameText}
                onChange={(e) => setRenameText(e.target.value)}
                aria-label="Rename notebook"
              />
              <button type="submit" className="btn-primary btn-sm">
                Save
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setRenamingNotebook(false)}
              >
                Cancel
              </button>
            </form>
          )}
        </div>

        {/* Center Quick Search */}
        <button
          type="button"
          className="studio-search-trigger"
          onClick={() => setSearchOpen(true)}
          aria-label="Search studio"
        >
          <Search size={14} />
          <span>Search notes & sources…</span>
          <kbd>⌘K</kbd>
        </button>

        {/* Right Controls: Clean Studio Audio Capsule + Model Status + Theme + Settings */}
        <div className="studio-topbar-right">
          <div className="studio-action-capsule" role="group" aria-label="Audio and reader tools">
            <button
              type="button"
              className="capsule-btn"
              onClick={() => setAudioOverviewOpen(true)}
              title="Generate a 2-host Audio Overview podcast from your books & notes"
              aria-label="Open Audio Overview Studio"
            >
              <Radio size={14} style={{ color: "var(--accent)" }} />
              <span className="hide-narrow">Podcast</span>
            </button>

            <button
              type="button"
              className={`capsule-btn${transcribeActive ? " is-transcribe-live" : ""}`}
              onClick={() => setTranscribeOpen(true)}
              title="Record a meeting or transcribe an audio file (Cloud or Local)"
              aria-label="Record and transcribe audio"
            >
              <Mic
                size={14}
                style={{ color: transcribeActive ? "var(--danger)" : "var(--accent)" }}
              />
              <span className="hide-narrow">{transcribeActive ? "Rec" : "Audio"}</span>
            </button>

            <a
              href="/reader"
              className="capsule-btn"
              title="Full-screen Follow-Along PDF Reader with Live Notes & AI"
              aria-label="Open Follow-Along PDF Reader"
            >
              <Headphones size={14} style={{ color: "var(--accent)" }} />
              <span className="hide-narrow">Reader</span>
            </a>
          </div>

          <button
            type="button"
            className="status-pill hide-phone"
            onClick={() => setSettingsModal({ open: true, tab: "gemma" })}
            title={data.gemma.statusMessage || `Local Ollama model: ${activeLocalModel}`}
            aria-label={`Local AI model: ${activeLocalModel}`}
          >
            <span
              className={`status-dot ${
                data.gemma.status === "verified" ? "is-online" : "is-standby"
              }`}
            />
            <span style={{ fontWeight: 550 }}>Qwen 4</span>
          </button>

          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => void handleToggleTheme()}
            title={theme === "dark" ? "Switch to Sunny Paper mode" : "Switch to Cozy Starlight mode"}
            aria-label="Toggle theme"
          >
            {theme === "dark" ? (
              <Sun size={15} style={{ color: "var(--sunny)" }} />
            ) : (
              <Moon size={15} style={{ color: "var(--accent)" }} />
            )}
          </button>

          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() =>
              setSettingsModal({ open: true, tab: canUseDesktop ? "database" : "account" })
            }
            title={
              canUseDesktop
                ? `Studio settings · DB: ${data.dbConnection.friendlyPath}`
                : "Studio settings"
            }
            aria-label="Studio settings"
          >
            <Settings size={15} />
          </button>

          <PopoverMenu
            trigger={
              <span className="account-chip">
                <span className="account-avatar" aria-hidden="true">
                  {(data.user.name || data.user.email || "U")
                    .trim()
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((part) => part[0]?.toUpperCase() || "")
                    .join("")}
                </span>
                <span
                  className="hide-narrow"
                  style={{
                    maxWidth: 110,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {(data.user.name || data.user.email).trim().split(/\s+/)[0]}
                </span>
                {isAdmin && (
                  <Shield
                    size={12}
                    className="hide-narrow"
                    style={{ color: "var(--accent)", flexShrink: 0 }}
                  />
                )}
              </span>
            }
            triggerClassName="btn-ghost btn-sm account-chip-btn"
            triggerTitle={`${data.user.name} (${data.user.email})`}
            ariaLabel="Account menu"
            align="right"
            minWidth={220}
          >
            {(close) => (
              <>
                <div className="account-popover-header">
                  <strong>{data.user.name}</strong>
                  <span>{data.user.email}</span>
                </div>
                <div className="studio-popover-divider" />
                <button
                  type="button"
                  className="studio-popover-item"
                  role="menuitem"
                  onClick={() => {
                    close();
                    setSettingsModal({ open: true, tab: "account" });
                  }}
                >
                  <Shield size={14} /> Account &amp; Security
                </button>
                <button
                  type="button"
                  className="studio-popover-item"
                  role="menuitem"
                  onClick={() => {
                    close();
                    setSettingsModal({ open: true, tab: "profile" });
                  }}
                >
                  <User size={14} /> Learner Bio
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    className="studio-popover-item"
                    role="menuitem"
                    onClick={() => {
                      close();
                      setSettingsModal({ open: true, tab: "admin" });
                    }}
                  >
                    <Users size={14} /> Users &amp; Access
                  </button>
                )}
                <div className="studio-popover-divider" />
                <button
                  type="button"
                  className="studio-popover-item is-danger"
                  role="menuitem"
                  onClick={() => {
                    close();
                    void handleSignOut();
                  }}
                >
                  <LogOut size={14} /> Sign out
                </button>
              </>
            )}
          </PopoverMenu>

          {!rightOpen && !aiFloating && (
            <button
              type="button"
              className="btn-primary btn-sm hide-narrow"
              onClick={() => setRightOpen(true)}
              title="Open Ask Lucky (⌘/)"
            >
              <LuckyCatMascot variant="avatar" size={18} /> Ask Lucky
            </button>
          )}
        </div>
      </header>

      {/* Live Meeting Recorder Bar + Transcribe Modal */}
      {(() => {
        const currentNote =
          notebookNotes.find((n) => n.id === selectedNoteId) || notebookNotes[0] || null;
        return (
          <MeetingTranscribeManager
            modalOpen={transcribeOpen}
            notebookId={activeNotebook.id}
            notebookName={activeNotebook.name}
            activeNoteTitle={currentNote?.title}
            activeNoteMarkdown={currentNote?.markdown}
            onCloseModal={() => setTranscribeOpen(false)}
            onRecordingStarted={() => {
              setCenterTab("notes");
              setMobilePane("studio");
            }}
            onStateChange={(st) => setTranscribeActive(st.recording || st.transcribing)}
            onCompleted={async (result) => {
              await refreshStudio();
              setSelectedNoteId(result.noteId);
              setCenterTab("notes");
              handleNotesLayoutChange("editor");
              setMobilePane("studio");
              showToast(
                result.hasSummaryNote && !result.summaryError
                  ? `Saved unaltered transcript & AI summary under Notes!`
                  : `Saved unaltered transcript "${result.transcriptNoteTitle}" under Notes.`
              );
            }}
            onOpenNote={(noteId) => {
              setSelectedNoteId(noteId);
              setCenterTab("notes");
              handleNotesLayoutChange("editor");
              setMobilePane("studio");
            }}
          />
        );
      })()}

      {/* Inline New Notebook Popover Bar */}
      {newNotebookOpen && (
        <form className="new-notebook-bar" onSubmit={(e) => void handleCreateNotebook(e)}>
          <strong>New Notebook:</strong>
          <input
            autoFocus
            placeholder="e.g. Linux Lab, Security+, Research…"
            value={newNotebookName}
            onChange={(e) => setNewNotebookName(e.target.value)}
          />
          <button type="submit" className="btn-primary btn-sm" disabled={!newNotebookName.trim()}>
            Create
          </button>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => setNewNotebookOpen(false)}
          >
            Cancel
          </button>
        </form>
      )}

      {/* Subtle Toast Notification */}
      {toast && (
        <div className="studio-toast" role="status">
          <CheckCircle2 size={15} style={{ color: "var(--green)" }} />
          <span>{toast}</span>
          <button type="button" className="btn-ghost btn-sm" onClick={() => setToast(null)}>
            <X size={13} />
          </button>
        </div>
      )}

      {/* 3-PANE STUDIO BODY */}
      <div className="studio-columns">
        {/* LEFT PANE: SOURCES */}
        {(leftOpen || isMobileViewport) && (
          <aside
            ref={leftPaneRef}
            className={`sources-pane pane-animate ${mobilePane !== "sources" ? "mobile-hidden" : ""}`}
            style={{ width: leftWidth }}
            aria-label="Notebook sources"
          >
            <div className="sources-pane-header">
              <div>
                <strong>Sources</strong>
                <small>
                  {notebookSources.length === 0
                    ? "None yet"
                    : `${selectedSourceIds.length} of ${notebookSources.length} for AI`}
                </small>
              </div>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => setAddSourceOpen(true)}
              >
                <Plus size={14} /> Add
              </button>
            </div>

            {notebookSources.length > 1 && (
              <div className="sources-toolbar">
                <label className="pane-filter">
                  <Search size={13} />
                  <input
                    type="search"
                    placeholder="Filter sources…"
                    value={sourceFilter}
                    onChange={(e) => setSourceFilter(e.target.value)}
                    aria-label="Filter sources"
                  />
                </label>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={toggleAllSources}
                  title="Choose which sources Lucky can use"
                >
                  {selectedSourceIds.length === notebookSources.length ? "None" : "All"}
                </button>
              </div>
            )}

            <div className="sources-list">
              {notebookSources.length === 0 && (
                <div className="sources-empty">
                  <HardDrive size={24} style={{ color: "var(--muted)" }} />
                  <p>
                    {canUseDesktop
                      ? "Connect a PDF or Markdown file on your Desktop, upload a doc, or paste a YouTube URL."
                      : "Upload a PDF, Markdown, or text document, or paste a YouTube URL."}
                  </p>
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={() => setAddSourceOpen(true)}
                  >
                    <Plus size={14} /> Add First Source
                  </button>
                </div>
              )}

              {notebookSources.length > 0 && visibleNotebookSources.length === 0 && (
                <div className="studio-empty-inline">No sources match “{sourceFilter}”.</div>
              )}

              {visibleNotebookSources.map((src) => {
                const checked = selectedSourceIds.includes(src.id);
                const isSoleChecked = checked && selectedSourceIds.length === 1;
                const isInspecting =
                  isBookVisible && inspectedSource?.sourceId === src.id;
                return (
                  <div
                    key={src.id}
                    className={`source-item-row ${isInspecting ? "is-inspecting" : ""} ${
                      isSoleChecked ? "is-sole-checked" : ""
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSourceChecked(src.id)}
                      aria-label={`Include ${src.title} in local AI context`}
                      title="Include in local AI context"
                    />
                    <button
                      type="button"
                      className="source-item-open"
                      onClick={() => openSourceReader(src.id, null)}
                    >
                      {sourceTypeIcon(src)}
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="source-item-title">{src.title}</div>
                        <div className="source-item-sub">
                          {src.friendly_local_path
                            ? src.friendly_local_path
                            : `${src.source_type.toUpperCase()} · ${src.status.replaceAll("_", " ")}`}
                          {src.last_read_page && src.last_read_page > 1 ? ` · p.${src.last_read_page}` : ""}
                        </div>
                      </div>
                    </button>
                    {notebookSources.length > 1 && (
                      <button
                        type="button"
                        className={`source-only-btn ${isSoleChecked ? "is-active" : ""}`}
                        title={
                          isSoleChecked
                            ? "Re-enable all sources in this notebook"
                            : `Focus AI exclusively on "${src.title}"`
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          if (isSoleChecked) selectAllNotebookSources();
                          else selectOnlySource(src.id);
                        }}
                      >
                        {isSoleChecked ? "Focused" : "Only"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {unlinkedSources.length > 0 && (
              <div className="sources-reuse-footer">
                <select
                  aria-label="Reuse source from another notebook"
                  value={linkExistingId}
                  onChange={async (e) => {
                    const id = e.target.value;
                    if (!id) return;
                    setLinkExistingId("");
                    await fetch("/api/workspace", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        action: "link_source",
                        sourceId: id,
                        notebookId: activeNotebook.id,
                      }),
                    });
                    await refreshStudio();
                    showToast("Linked existing source to this notebook.");
                  }}
                  style={{ width: "100%", fontSize: "0.78rem" }}
                >
                  <option value="">+ Link source from another notebook…</option>
                  {unlinkedSources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </aside>
        )}

        {leftOpen && (
          <ResizeHandle
            paneSide="left"
            paneRef={leftPaneRef}
            width={leftWidth}
            min={200}
            max={520}
            onResize={setLeftWidth}
            onReset={resetLeftWidth}
            onCollapse={() => void handleToggleLeft()}
            label="Resize sources pane"
            className="hide-narrow"
          />
        )}

        {/* CENTER PANE: NOTES / STUDY QUIZ / SOURCE READER */}
        <main
          className={`center-studio ${mobilePane !== "studio" ? "mobile-hidden" : ""}`}
          aria-label="Studio workspace"
        >
          <div className="center-studio-tabs">
            <div className="studio-tab-pills">
              <button
                type="button"
                className={centerTab === "notes" ? "is-active" : ""}
                onClick={() => setCenterTab("notes")}
              >
                <FileText size={14} style={{ color: "var(--sunny)" }} /> Notes ({notebookNotes.length})
              </button>
              {(notebookSources.length > 0 || activeInspectedSource) && (
                <button
                  type="button"
                  className={`hide-narrow ${centerTab === "read_notes" ? "is-active" : ""}`}
                  onClick={enterReadAndNotesMode}
                  title="Read & listen to your book while writing in your Notes side-by-side (with AI on the right)"
                >
                  <Columns size={14} style={{ color: "var(--accent)" }} /> Read + Notes
                </button>
              )}
              <button
                type="button"
                className={centerTab === "study" ? "is-active" : ""}
                onClick={() => setCenterTab("study")}
              >
                <GraduationCap size={15} style={{ color: "var(--berry)" }} /> Study &amp; Quiz ({notebookQuestionCount})
                {dueReviewCount > 0 && (
                  <span className="tab-due-pill" title={`${dueReviewCount} card(s) due for spaced review`}>
                    {dueReviewCount} due
                  </span>
                )}
              </button>
              {activeInspectedSource && (
                <button
                  type="button"
                  className={centerTab === "source" ? "is-active" : ""}
                  onClick={() => setCenterTab("source")}
                  title={activeInspectedSource.title}
                >
                  <BookOpen size={14} style={{ color: "var(--coral)" }} />{" "}
                  {activeInspectedSource.title.slice(0, 22)}
                  {activeInspectedSource.title.length > 22 ? "…" : ""}
                </button>
              )}
            </div>

            {/* Persistent "Now Reading" Mini-Control when working in full Notes or Study Quiz */}
            {activeInspectedSource && !isBookVisible && (
              <div className="now-reading-mini-pill">
                {readerPlayback.playing && (
                  <button
                    type="button"
                    className="now-reading-play-toggle"
                    onClick={() =>
                      setReaderExtCmd({ action: "togglePause", requestId: Date.now() })
                    }
                    title={readerPlayback.paused ? "Resume reading aloud" : "Pause reading aloud"}
                    aria-label={readerPlayback.paused ? "Resume reading" : "Pause reading"}
                  >
                    {readerPlayback.paused ? <Play size={12} /> : <Pause size={12} />}
                  </button>
                )}
                <button
                  type="button"
                  className="now-reading-title-btn"
                  onClick={enterReadAndNotesMode}
                  title="Open book side-by-side with your Notes"
                >
                  <Headphones
                    size={12}
                    style={{
                      color:
                        readerPlayback.playing && !readerPlayback.paused
                          ? "var(--accent)"
                          : "var(--muted)",
                    }}
                  />
                  <span>
                    {activeInspectedSource.title.slice(0, 24)}
                    {activeInspectedSource.title.length > 24 ? "…" : ""}
                    {readerPageState?.currentPage ? ` · p.${readerPageState.currentPage}` : ""}
                  </span>
                </button>
              </div>
            )}
          </div>

          <div className={`center-studio-body${centerTab === "read_notes" ? " is-read-notes-split" : ""}`}>
            {/* Persistent SourceReader mount: stays alive in background so audio never drops when switching to Notes/Quiz */}
            {activeInspectedSource && (
              <div
                ref={centerTab === "read_notes" ? splitBookPaneRef : undefined}
                className={`center-book-stage ${
                  centerTab === "source"
                    ? "is-full"
                    : centerTab === "read_notes"
                    ? "is-split"
                    : "is-hidden-keepalive"
                }`}
                style={centerTab === "read_notes" ? { width: splitBookWidth } : undefined}
              >
                <SourceReader
                  source={activeInspectedSource}
                  chunks={data.sourceChunks}
                  highlightedEvidenceId={inspectedSource?.evidenceId}
                  jumpToPageRequest={jumpToPageRequest}
                  externalCommand={readerExtCmd}
                  splitWithNotes={centerTab === "read_notes"}
                  onToggleSplitWithNotes={() => {
                    if (centerTab === "read_notes") {
                      setCenterTab("source");
                    } else {
                      enterReadAndNotesMode();
                    }
                  }}
                  onBack={() => setCenterTab("notes")}
                  onPlaybackStateChange={setReaderPlayback}
                  onPageReferenceChange={(st) => setReaderPageState(st)}
                  onSaveReadingProgress={handleSaveReadingProgress}
                  onQuickAskGemma={(promptText, sPage, ePage) => {
                    setRightOpen(true);
                    setMobilePane("gemma");
                    setQuickPageAskRequest({
                      id: Date.now(),
                      prompt: promptText,
                      startPage: sPage,
                      endPage: ePage,
                    });
                  }}
                  onSyncLocalFile={async (src) => {
                    if (!canUseDesktop || !src.local_file_path) return;
                    const res = await fetch("/api/desktop", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        action: "connect_source_file",
                        filePath: src.local_file_path,
                        title: src.title,
                        notebookId: activeNotebook.id,
                        refreshSourceId: src.id,
                      }),
                    });
                    const out = await res.json();
                    if (res.ok) {
                      await refreshStudio();
                      showToast(`Synced ${out.friendlyPath} (v${out.version}).`);
                    } else {
                      showToast(out.error || "Could not sync file.");
                    }
                  }}
                  onUnlink={async (src) => {
                    await fetch("/api/workspace", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        action: "unlink_source",
                        sourceId: src.id,
                        notebookId: activeNotebook.id,
                      }),
                    });
                    setInspectedSource(null);
                    setCenterTab("notes");
                    await refreshStudio();
                    showToast("Removed source from this notebook.");
                  }}
                  onDeletePermanent={async (src) => {
                    if (!window.confirm(`Delete "${src.title}" from your studio?`)) return;
                    await fetch("/api/workspace", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ action: "delete_source", sourceId: src.id }),
                    });
                    setInspectedSource(null);
                    setCenterTab("notes");
                    await refreshStudio();
                    showToast("Source deleted.");
                  }}
                />
              </div>
            )}

            {centerTab === "read_notes" && activeInspectedSource && (
              <ResizeHandle
                paneSide="left"
                paneRef={splitBookPaneRef}
                width={splitBookWidth}
                min={300}
                max={980}
                onResize={setSplitBookWidth}
                onReset={resetSplitBookWidth}
                label="Resize book and notes split"
                className="hide-narrow is-subtle"
              />
            )}

            {centerTab === "read_notes" && !activeInspectedSource && (
              <div className="center-split-empty-book">
                <BookOpen size={24} style={{ color: "var(--muted)" }} />
                <p>Select or add a PDF/source to read alongside your notes.</p>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => setAddSourceOpen(true)}
                >
                  <Plus size={14} /> Add Source
                </button>
              </div>
            )}

            {centerTab === "notes" && renderNoteEditor(false)}

            {centerTab === "read_notes" && (
              <div className="center-split-notes-pane">{renderNoteEditor(true)}</div>
            )}

            {centerTab === "study" && (
              <StudyQuizPanel
                notebookId={activeNotebook.id}
                selectedSourceIds={selectedSourceIds}
                noteCount={nonEmptyNotebookNotes.length}
                activeNote={
                  currentSelectedNote
                    ? {
                        id: currentSelectedNote.id,
                        title: currentSelectedNote.title,
                        hasContent:
                          (currentSelectedNote.markdown || currentSelectedNote.plain_text || "").trim()
                            .length > 0,
                      }
                    : null
                }
                activeGemmaModel={activeLocalModel}
                questions={data.questions}
                attempts={data.attempts}
                sources={data.sources}
                notes={data.pages.map((p) => ({ id: p.id, title: p.title }))}
                onOpenCitation={(sourceId, evidenceId) =>
                  openSourceReader(sourceId, evidenceId)
                }
                onOpenNote={openNoteById}
                onRefresh={refreshStudio}
              />
            )}
          </div>
        </main>

        {/* RIGHT PANE: ASK A LOCAL (Docked Resizable Column OR Space-Saving Floating Window) */}
        {!aiFloating && rightOpen && (
          <ResizeHandle
            paneSide="right"
            paneRef={rightPaneRef}
            width={rightWidth}
            min={300}
            max={720}
            onResize={setRightWidth}
            onReset={resetRightWidth}
            onCollapse={() => setRightOpen(false)}
            label="Resize Ask Lucky pane"
            className="hide-narrow"
          />
        )}
        {((!aiFloating && rightOpen) || isMobileViewport) && (
          <div
            ref={rightPaneRef}
            className={`right-pane-wrap pane-animate ${mobilePane !== "gemma" ? "mobile-hidden" : ""}`}
            style={{ width: rightWidth }}
          >
            {renderStudioChatPanel("column")}
          </div>
        )}
      </div>

      {/* Space-Saving Floating Launcher & Resizable Floating AI Window (Desktop) */}
      {!isMobileViewport && aiFloating && (
        <div className="hide-narrow">
          <FloatingAiShell
            open={aiFloating && rightOpen}
            onOpen={() => setRightOpen(true)}
            badgeText={
              checkedSources.length === 1
                ? checkedSources[0].title.slice(0, 16) + (checkedSources[0].title.length > 16 ? "…" : "")
                : `${selectedSourceIds.length}b · ${nonEmptyNotebookNotes.length}n`
            }
            storageKeyPrefix="llc.float.studio"
          >
            {renderStudioChatPanel("floating")}
          </FloatingAiShell>
        </div>
      )}

      {/* MOBILE BOTTOM SWITCHER */}
      <nav className="mobile-bottom-bar" aria-label="Mobile view switcher">
        <button
          type="button"
          className={mobilePane === "sources" ? "is-active" : ""}
          onClick={() => setMobilePane("sources")}
        >
          <HardDrive size={16} style={{ color: "var(--sky)" }} />
          <span>Sources</span>
          <small className="mobile-nav-badge">{notebookSources.length}</small>
        </button>
        <button
          type="button"
          className={mobilePane === "studio" ? "is-active" : ""}
          onClick={() => setMobilePane("studio")}
        >
          <BookOpen size={16} style={{ color: "var(--sunny)" }} />
          <span>Studio</span>
        </button>
        <button
          type="button"
          className={mobilePane === "gemma" ? "is-active" : ""}
          onClick={() => setMobilePane("gemma")}
        >
          <LuckyCatMascot variant="avatar" size={18} />
          <span>Ask Lucky</span>
          <small className="mobile-nav-badge">{selectedSourceIds.length}</small>
        </button>
      </nav>

      {/* MODALS */}
      <AddSourceModal
        open={addSourceOpen}
        canUseDesktop={canUseDesktop}
        notebookId={activeNotebook.id}
        notebookName={activeNotebook.name}
        notes={data.pages.map((p) => ({
          id: p.id,
          space_id: p.space_id,
          title: p.title,
          markdown: p.markdown,
          updated_at: p.updated_at,
          notebookName: data.notebooks.find((nb) => nb.id === p.space_id)?.name,
        }))}
        linkedNoteIds={data.sources
          .map((s) => (s.origin_url?.startsWith("note://") ? s.origin_url.slice(7) : null))
          .filter((id): id is string => Boolean(id))}
        onClose={() => setAddSourceOpen(false)}
        onSourceAdded={async (sourceId, msg) => {
          await refreshStudio();
          if (sourceId) {
            setSelectedSourceIdsByNotebook((prev) => {
              const existing = prev[activeNotebook.id];
              if (!existing) return prev;
              return {
                ...prev,
                [activeNotebook.id]: Array.from(new Set([...existing, sourceId])),
              };
            });
          }
          if (msg) showToast(msg);
        }}
      />

      <StudioSettingsModal
        open={settingsModal.open}
        initialTab={settingsModal.tab}
        user={data.user}
        capabilities={{ canUseDesktop, isAdmin }}
        mobileAccessUrl={data.mobileAccessUrl}
        dbConnection={data.dbConnection}
        gemma={data.gemma}
        personalization={data.personalization}
        onClose={() => setSettingsModal((s) => ({ ...s, open: false }))}
        onChanged={async (notice) => {
          await refreshStudio();
          if (notice) showToast(notice);
        }}
        onSignedOut={(notice) => void handleSignOut(notice)}
      />

      <WorkspaceSearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onOpenResult={(result: SearchResult) => {
          if (result.type === "space") {
            void switchNotebook(result.id);
            setMobilePane("studio");
          } else if (result.type === "page") {
            if (result.spaceId) setActiveNotebookId(result.spaceId);
            setSelectedNoteId(result.id);
            setCenterTab("notes");
            handleNotesLayoutChange("editor");
            setMobilePane("studio");
          } else if (result.type === "source") {
            if (result.spaceId) setActiveNotebookId(result.spaceId);
            openSourceReader(result.id, null);
          }
        }}
      />

      <AudioOverviewModal
        open={audioOverviewOpen}
        notebookId={activeNotebook.id}
        notebookName={activeNotebook.name}
        selectedSourceIds={selectedSourceIds}
        bookCountInNotebook={selectedSourceIds.length || notebookSources.length}
        noteCountInNotebook={nonEmptyNotebookNotes.length}
        allWorkspaceBooksCount={totalReadyWorkspaceBooks}
        allWorkspaceNotesCount={totalNonEmptyWorkspaceNotes}
        onClose={() => setAudioOverviewOpen(false)}
        onSavedTranscriptNote={async (noteId, noteTitle) => {
          await refreshStudio();
          openNoteById(noteId);
          setAudioOverviewOpen(false);
          showToast(`Saved podcast script "${noteTitle}" to Notes.`);
        }}
      />

      <SelectionSpeechController
        clipLabel={
          isBookVisible && activeInspectedSource && readerPageState?.currentPage
            ? `Clip p. ${readerPageState.currentPage}`
            : "Clip to Note"
        }
        onClipSelection={async (quote) => {
          const res = await fetch("/api/workspace", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "clip_to_note",
              notebookId: activeNotebook.id,
              noteId: centerTab !== "notes" ? currentSelectedNote?.id : undefined,
              quote,
              sourceTitle:
                isBookVisible && activeInspectedSource
                  ? activeInspectedSource.title
                  : activeNotebook.name,
              sourceId:
                isBookVisible && activeInspectedSource
                  ? activeInspectedSource.id
                  : undefined,
              pageNumber:
                isBookVisible ? readerPageState?.currentPage ?? undefined : undefined,
            }),
          });
          const result = await res.json();
          if (!res.ok || result.error) throw new Error(result.error || "Could not clip selection.");
          await refreshStudio();
          showToast(`Clipped quote to "${result.noteTitle}".`);
        }}
        onAskSelection={(quote) => {
          const loc =
            isBookVisible && activeInspectedSource
              ? ` (from "${activeInspectedSource.title}"${readerPageState?.currentPage ? `, p. ${readerPageState.currentPage}` : ""})`
              : "";
          setRightOpen(true);
          setMobilePane("gemma");
          setQuickDraftRequest({
            id: Date.now(),
            text: `Explain this highlighted passage clearly${loc}:\n\n> ${quote.slice(0, 1200)}`,
          });
        }}
      />
    </div>
  );
}
