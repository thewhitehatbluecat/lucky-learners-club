"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  BookmarkPlus,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  History,
  ImagePlus,
  Library,
  Minimize2,
  PanelRight,
  PictureInPicture2,
  Plus,
  Send,
  Trash2,
} from "lucide-react";
import MarkdownContent from "./MarkdownContent";
import CitationChip from "./CitationChip";
import GenerateImageModal from "./GenerateImageModal";
import ReadAloudBar from "./ReadAloudBar";
import LuckyCatMascot from "./LuckyCatMascot";
import PopoverMenu from "./PopoverMenu";
import { TOPIC_LENS_OPTIONS, type TopicLensId } from "@/lib/topic-profiles";
import type { ReaderPageReferenceState } from "./SpeechifyPdfReader";

export interface ChatConversation {
  id: string;
  space_id: string | null;
  title: string;
  mode: string;
  model_id: string;
}

export interface ChatMessageRow {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  mode: string;
  model_id: string;
  scope_summary?: string;
  citations_json: string;
  conflicts_json: string;
}

interface VerifiedCitationItem {
  evidenceId: string;
  sourceId: string;
  sourceTitle: string;
  sourceVersionId: string;
  sourceVersion: number;
  chunkId: string;
  quote: string;
  pageNumber: number | null;
  timestampStart: string | null;
  sectionHeading: string | null;
}

export interface ActiveReaderSourceRef {
  sourceId: string;
  sourceTitle: string;
  pageState: ReaderPageReferenceState;
}

export interface CheckedSourceSummary {
  id: string;
  title: string;
}

export interface ContextNoteSummary {
  id: string;
  title: string;
  category?: string | null;
}

interface GemmaChatPanelProps {
  notebookId: string;
  notebookName: string;
  selectedSourceIds: string[];
  checkedSources: CheckedSourceSummary[];
  totalNotebookSources: number;
  notebookNotes?: ContextNoteSummary[];
  allWorkspaceBooksCount?: number;
  allWorkspaceNotesCount?: number;
  activeGemmaModel: string;
  availableModels?: string[];
  onChangeModel?: (modelId: string) => void;
  conversations: ChatConversation[];
  messages: ChatMessageRow[];
  activeConversationId?: string | null;
  onSelectConversation?: (conversationId: string | null) => void;
  activeReaderSource?: ActiveReaderSourceRef | null;
  quickPageAskRequest?: {
    id: number;
    prompt: string;
    startPage: number;
    endPage: number;
  } | null;
  quickDraftRequest?: {
    id: number;
    text: string;
  } | null;
  profileIncomplete?: boolean;
  onOpenProfileSettings?: () => void;
  layoutMode?: "column" | "floating";
  onToggleLayoutMode?: () => void;
  onSelectAllSources?: () => void;
  onOpenCitation: (sourceId: string, evidenceId: string, pageNumber?: number | null) => void;
  onOpenNote?: (noteId: string) => void;
  onSavedAsNote: (noteId: string) => Promise<void> | void;
  onRefresh: () => Promise<void>;
  onCollapse: () => void;
}

const STARTER_PROMPTS = [
  "Cross-reference my notes and books to give me a complete overview",
  "Create a structured study guide with key concepts and formulas",
  "Explain the hardest topics step-by-step with worked examples",
  "Turn my latest notes into an actionable checklist and next steps",
];

function cleanInlineEvidenceTags(text: string, citations: VerifiedCitationItem[]): string {
  if (!citations.length) return text;
  let out = text;
  citations.forEach((c, index) => {
    const escaped = c.evidenceId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`\\[${escaped}\\]`, "gi"), `[${index + 1}]`);
  });
  return out;
}

export default function GemmaChatPanel({
  notebookId,
  notebookName,
  selectedSourceIds,
  checkedSources,
  totalNotebookSources,
  notebookNotes = [],
  allWorkspaceBooksCount,
  allWorkspaceNotesCount,
  activeGemmaModel,
  availableModels,
  onChangeModel,
  conversations,
  messages,
  activeConversationId,
  onSelectConversation,
  activeReaderSource,
  quickPageAskRequest,
  quickDraftRequest,
  profileIncomplete = false,
  onOpenProfileSettings,
  layoutMode = "column",
  onToggleLayoutMode,
  onSelectAllSources,
  onOpenCitation,
  onOpenNote,
  onSavedAsNote,
  onRefresh,
  onCollapse,
}: GemmaChatPanelProps) {
  const notebookChats = useMemo(
    () => conversations.filter((c) => c.space_id === notebookId),
    [conversations, notebookId]
  );

  const [internalConversationId, setInternalConversationId] = useState<string | null>(null);
  const rawConversationId =
    activeConversationId !== undefined ? activeConversationId : internalConversationId;
  const conversationId = useMemo(() => {
    if (!rawConversationId) return null;
    return notebookChats.some((c) => c.id === rawConversationId) ? rawConversationId : null;
  }, [rawConversationId, notebookChats]);

  const [mode, setMode] = useState<"sources_only" | "sources_explanation" | "brainstorm">(
    "sources_explanation"
  );
  const [scopeTarget, setScopeTarget] = useState<
    "current_page" | "page_range" | "notebook_sources" | "all_library"
  >("notebook_sources");
  const [includeNotes, setIncludeNotes] = useState(true);
  const [topicLens, setTopicLens] = useState<TopicLensId>("auto");
  const [visualDraft, setVisualDraft] = useState<{ title: string; content: string } | null>(null);
  const [rangeStart, setRangeStart] = useState<number>(1);
  const [rangeEnd, setRangeEnd] = useState<number>(1);
  const [openEvidenceMsgIds, setOpenEvidenceMsgIds] = useState<Record<string, boolean>>({});

  const [prompt, setPrompt] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const handledQuickAskIdRef = useRef<number | null>(null);
  const handledQuickDraftIdRef = useRef<number | null>(null);
  const prevReaderSourceIdRef = useRef<string | null>(null);
  const conversationIdRef = useRef<string | null>(conversationId);
  const chatEpochRef = useRef<number>(0);
  const chatAbortRef = useRef<AbortController | null>(null);

  conversationIdRef.current = conversationId;

  function selectConversation(nextId: string | null, opts?: { focusComposer?: boolean }) {
    chatEpochRef.current += 1;
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    conversationIdRef.current = nextId;
    if (onSelectConversation) {
      onSelectConversation(nextId);
    } else {
      setInternalConversationId(nextId);
    }
    setSending(false);
    setError("");
    setOpenEvidenceMsgIds({});
    if (opts?.focusComposer) {
      setTimeout(() => composerRef.current?.focus(), 0);
    }
  }

  useEffect(() => {
    chatEpochRef.current += 1;
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setSending(false);
    setError("");
    if (activeConversationId === undefined) {
      setInternalConversationId(null);
      conversationIdRef.current = null;
    }
  }, [notebookId, activeConversationId === undefined]);

  useEffect(() => {
    return () => {
      chatEpochRef.current += 1;
      chatAbortRef.current?.abort();
      chatAbortRef.current = null;
    };
  }, []);

  // Keep default scope on Checked Sources / All Library when closing a PDF reader
  useEffect(() => {
    if (!activeReaderSource) {
      prevReaderSourceIdRef.current = null;
      if (scopeTarget === "current_page" || scopeTarget === "page_range") {
        setScopeTarget("notebook_sources");
      }
      return;
    }
    if (prevReaderSourceIdRef.current !== activeReaderSource.sourceId) {
      prevReaderSourceIdRef.current = activeReaderSource.sourceId;
      const pg = activeReaderSource.pageState.currentPage;
      setRangeStart(pg);
      setRangeEnd(Math.min(activeReaderSource.pageState.totalPages, pg + 2));
    }
  }, [activeReaderSource?.sourceId]);

  // Handle 1-click "Explain p.X" / "Summarize p.X" triggers from SpeechifyPdfReader
  useEffect(() => {
    if (!quickPageAskRequest || handledQuickAskIdRef.current === quickPageAskRequest.id) return;
    handledQuickAskIdRef.current = quickPageAskRequest.id;
    setScopeTarget(
      quickPageAskRequest.startPage === quickPageAskRequest.endPage
        ? "current_page"
        : "page_range"
    );
    setRangeStart(quickPageAskRequest.startPage);
    setRangeEnd(quickPageAskRequest.endPage);
    void sendPrompt(
      quickPageAskRequest.prompt,
      quickPageAskRequest.startPage,
      quickPageAskRequest.endPage
    );
  }, [quickPageAskRequest]);

  // Handle highlighted-text "Ask Qwen" prefill from SelectionSpeechController
  useEffect(() => {
    if (!quickDraftRequest || handledQuickDraftIdRef.current === quickDraftRequest.id) return;
    handledQuickDraftIdRef.current = quickDraftRequest.id;
    setPrompt(quickDraftRequest.text);
    setTimeout(() => {
      composerRef.current?.focus();
    }, 30);
  }, [quickDraftRequest]);

  const activeMessages = useMemo(() => {
    if (!conversationId) return [];
    return messages
      .filter(
        (m) =>
          m.conversation_id === conversationId && (m.role === "user" || m.role === "assistant")
      )
      .map((m) => {
        let citations: VerifiedCitationItem[] = [];
        try {
          const parsed = JSON.parse(m.citations_json || "[]");
          if (Array.isArray(parsed)) citations = parsed;
        } catch {
          citations = [];
        }
        return { ...m, citations };
      });
  }, [conversationId, messages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeMessages.length, sending]);

  async function sendPrompt(
    textToSend?: string,
    explicitStartPage?: number,
    explicitEndPage?: number
  ) {
    const finalPrompt = (textToSend ?? prompt).trim();
    if (!finalPrompt || sending) return;

    const myEpoch = chatEpochRef.current;
    const targetConversationId = conversationIdRef.current;
    chatAbortRef.current?.abort();
    const controller = new AbortController();
    chatAbortRef.current = controller;

    setSending(true);
    setError("");
    if (!textToSend) setPrompt("");

    try {
      let pageReference:
        | {
            sourceId: string;
            sourceTitle: string;
            startPage: number;
            endPage: number;
            pagesText: Array<{ pageNumber: number; text: string }>;
          }
        | undefined;

      if (
        activeReaderSource &&
        (explicitStartPage !== undefined ||
          scopeTarget === "current_page" ||
          scopeTarget === "page_range")
      ) {
        const sPage =
          explicitStartPage !== undefined
            ? explicitStartPage
            : scopeTarget === "current_page"
            ? activeReaderSource.pageState.currentPage
            : Math.max(1, Math.min(rangeStart, rangeEnd));
        const ePage =
          explicitEndPage !== undefined
            ? explicitEndPage
            : scopeTarget === "current_page"
            ? activeReaderSource.pageState.currentPage
            : Math.min(
                activeReaderSource.pageState.totalPages,
                Math.max(rangeStart, rangeEnd)
              );

        const pagesText = await activeReaderSource.pageState.extractPagesText(sPage, ePage);
        if (myEpoch !== chatEpochRef.current || controller.signal.aborted) return;
        pageReference = {
          sourceId: activeReaderSource.sourceId,
          sourceTitle: activeReaderSource.sourceTitle,
          startPage: sPage,
          endPage: ePage,
          pagesText,
        };
      }

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          action: "send_message",
          spaceId: notebookId,
          conversationId: targetConversationId || undefined,
          mode,
          scopeMode: scopeTarget,
          includeNotes,
          topicLens,
          modelId: activeGemmaModel,
          selectedSourceIds,
          pageReference,
          prompt: finalPrompt,
        }),
      });
      const data = await res.json();
      if (myEpoch !== chatEpochRef.current || controller.signal.aborted) return;
      if (!res.ok || data.error) {
        throw new Error(data.error || "Chat request failed.");
      }
      await onRefresh();
      if (myEpoch !== chatEpochRef.current || controller.signal.aborted) return;
      if (data.conversationId) {
        conversationIdRef.current = data.conversationId;
        if (onSelectConversation) {
          onSelectConversation(data.conversationId);
        } else {
          setInternalConversationId(data.conversationId);
        }
      }
      if (!data.ok) {
        setError(data.setupMessage || "Your local model could not generate an answer.");
      }
    } catch (err) {
      if (myEpoch !== chatEpochRef.current || (err as Error).name === "AbortError") return;
      setError((err as Error).message);
      if (!textToSend) setPrompt(finalPrompt);
    } finally {
      if (myEpoch === chatEpochRef.current) {
        setSending(false);
        if (chatAbortRef.current === controller) {
          chatAbortRef.current = null;
        }
      }
    }
  }

  async function handleSaveToNote(msg: (typeof activeMessages)[number]) {
    setSavingId(msg.id);
    try {
      const firstHeading = msg.content.match(/^#+\s+(.+)$/m)?.[1]?.trim();
      const autoTitle = firstHeading || `Local Note — ${notebookName}`;
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_output",
          spaceId: notebookId,
          title: autoTitle.slice(0, 80),
          content: cleanInlineEvidenceTags(msg.content, msg.citations),
          citations: msg.citations,
          modelId: msg.model_id || activeGemmaModel,
          mode: msg.mode || mode,
        }),
      });
      const data = await res.json();
      if (res.ok && data.createdId) {
        await onRefresh();
        await onSavedAsNote(data.createdId);
      }
    } finally {
      setSavingId(null);
    }
  }

  async function handleDeleteChat() {
    const idToDelete = conversationIdRef.current;
    if (!idToDelete) return;
    selectConversation(null);
    await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "delete_conversation",
        conversationId: idToDelete,
      }),
    });
    await onRefresh();
  }

  const readerCurrentPage = activeReaderSource?.pageState.currentPage || 1;
  const readerTotalPages = activeReaderSource?.pageState.totalPages || 1;
  const isAllLibrary = scopeTarget === "all_library";
  const isPageScoped =
    Boolean(activeReaderSource) &&
    (scopeTarget === "current_page" || scopeTarget === "page_range");
  const totalBooksDisplay = allWorkspaceBooksCount ?? totalNotebookSources;
  const totalNotesDisplay = allWorkspaceNotesCount ?? notebookNotes.length;
  const activeNotesCount = includeNotes
    ? isAllLibrary
      ? totalNotesDisplay
      : notebookNotes.length
    : 0;
  const hasAnyContext =
    isPageScoped || isAllLibrary || checkedSources.length > 0 || activeNotesCount > 0;

  function handleCitationClick(c: VerifiedCitationItem) {
    if (c.sourceId.startsWith("note:") && onOpenNote) {
      onOpenNote(c.sourceId.slice(5));
      return;
    }
    onOpenCitation(c.sourceId, c.evidenceId, c.pageNumber);
  }

  const pageStarterChips = isPageScoped
    ? [
        `Summarize Page ${readerCurrentPage} in plain language`,
        `Explain the hardest concept or formula on Page ${readerCurrentPage} step by step`,
        `Give me 3 practice questions based on Page ${readerCurrentPage}`,
      ]
    : topicLens === "math_physics"
    ? [
        "Build a clean LaTeX formula sheet with variable definitions and units from my notes & books",
        "Walk me through 3 step-by-step worked example problems from my sources",
        "Explain the intuition behind the hardest equations in my notes and books",
      ]
    : topicLens === "project_ops"
    ? [
        "Extract an actionable project plan with owners, decisions, and checkboxes from my notes",
        "Identify open questions, risks, and blockers across my meeting notes",
        "Draft a concise executive briefing based on my project notes",
      ]
    : isAllLibrary
    ? [
        "Inventory my books and notes — what key topics do I have across all notebooks?",
        "Cross-reference my notes with all my books and highlight knowledge gaps",
        "Create a unified study guide combining my notes and books",
      ]
    : checkedSources.length === 1
    ? [
        `What is "${checkedSources[0].title}" about? Give me a complete overview`,
        `Cross-reference my notes with "${checkedSources[0].title}" and summarize key takeaways`,
        `Quiz me on important concepts from "${checkedSources[0].title}" and my notes`,
      ]
    : STARTER_PROMPTS;

  return (
    <aside className="gemma-chat-pane" aria-label="Ask Lucky">
      <header className="gemma-chat-header">
        <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0 }}>
          <LuckyCatMascot variant="avatar" size={22} />
          <strong style={{ whiteSpace: "nowrap" }}>Ask Lucky</strong>
          {availableModels && availableModels.length > 1 && onChangeModel && (
            <select
              aria-label="Select local AI model"
              className="select-sm show-phone-inline"
              value={activeGemmaModel}
              onChange={(e) => onChangeModel(e.target.value)}
              style={{ maxWidth: 122 }}
            >
              {availableModels.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          )}
        </div>

        <div style={{ display: "flex", gap: 3, alignItems: "center" }}>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => selectConversation(null, { focusComposer: true })}
            title="Start a new chat"
          >
            <Plus size={14} /> New
          </button>
          {notebookChats.length > 0 && (
            <PopoverMenu
              trigger={<History size={14} />}
              triggerTitle="Conversation history"
              ariaLabel="Conversation history"
              align="right"
              minWidth={240}
            >
              {(close) => (
                <>
                  <button
                    type="button"
                    className={`studio-popover-item ${!conversationId ? "is-active" : ""}`}
                    role="menuitem"
                    onClick={() => {
                      selectConversation(null, { focusComposer: true });
                      close();
                    }}
                  >
                    <Plus size={13} /> New conversation
                  </button>
                  <div className="studio-popover-divider" />
                  {notebookChats.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className={`studio-popover-item ${conversationId === c.id ? "is-active" : ""}`}
                      role="menuitem"
                      onClick={() => {
                        selectConversation(c.id);
                        close();
                      }}
                    >
                      <span className="studio-popover-truncate">{c.title}</span>
                    </button>
                  ))}
                </>
              )}
            </PopoverMenu>
          )}
          {conversationId && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => void handleDeleteChat()}
              title="Delete this chat"
              aria-label="Delete this chat"
            >
              <Trash2 size={13} />
            </button>
          )}
          {onToggleLayoutMode && (
            <button
              type="button"
              className="btn-ghost btn-sm hide-narrow"
              onClick={onToggleLayoutMode}
              title={
                layoutMode === "column"
                  ? "Switch to space-saving floating window"
                  : "Dock back as fixed right column"
              }
              aria-label={
                layoutMode === "column" ? "Float AI window" : "Dock AI as column"
              }
            >
              {layoutMode === "column" ? (
                <PictureInPicture2 size={14} />
              ) : (
                <PanelRight size={14} />
              )}
            </button>
          )}
          <button
            type="button"
            className="btn-ghost btn-sm hide-narrow"
            onClick={onCollapse}
            title="Minimize Ask Lucky (⌘/)"
            aria-label="Minimize Ask Lucky"
          >
            {layoutMode === "floating" ? <Minimize2 size={14} /> : <ChevronRight size={15} />}
          </button>
        </div>
      </header>

      {/* Unified Context Inventory, Topic Lens & Grounding Mode Bar */}
      <div className="gemma-context-bar">
        <PopoverMenu
          trigger={
            <>
              {!hasAnyContext ? (
                <AlertCircle size={13} style={{ color: "var(--yellow)", flexShrink: 0 }} />
              ) : (
                <CheckCircle2 size={13} style={{ color: "var(--green)", flexShrink: 0 }} />
              )}
              <span className="gemma-context-label">
                {isPageScoped && activeReaderSource
                  ? scopeTarget === "current_page"
                    ? `Page ${readerCurrentPage}`
                    : `Pages ${Math.min(rangeStart, rangeEnd)}–${Math.max(rangeStart, rangeEnd)}`
                  : isAllLibrary
                  ? `All (${totalBooksDisplay} books${includeNotes ? ` · ${totalNotesDisplay} notes` : ""})`
                  : checkedSources.length === 0 && activeNotesCount > 0
                  ? `${activeNotesCount} note${activeNotesCount === 1 ? "" : "s"}`
                  : checkedSources.length === 0
                  ? "0 sources"
                  : checkedSources.length === 1
                  ? `${checkedSources[0].title}${activeNotesCount > 0 ? ` + ${activeNotesCount}n` : ""}`
                  : `${checkedSources.length} books${activeNotesCount > 0 ? ` + ${activeNotesCount} notes` : ""}`}
              </span>
              <ChevronDown size={12} style={{ flexShrink: 0 }} />
            </>
          }
          triggerClassName="gemma-context-trigger"
          triggerTitle="Inspect & configure AI context (Books + Notes)"
          ariaLabel="Configure AI context & sources"
          align="left"
          minWidth={286}
        >
          {(close) => (
            <div className="studio-popover-section">
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="gemma-page-ref-pills" role="group" aria-label="AI knowledge scope">
                  <button
                    type="button"
                    className={scopeTarget === "notebook_sources" ? "is-active" : ""}
                    onClick={() => setScopeTarget("notebook_sources")}
                    title="Use checked books & notes in this notebook"
                  >
                    This Notebook
                  </button>
                  <button
                    type="button"
                    className={scopeTarget === "all_library" ? "is-active" : ""}
                    onClick={() => setScopeTarget("all_library")}
                    title="Search across ALL books and notes in every notebook"
                  >
                    <Library size={12} /> All Books &amp; Notes
                  </button>
                  {activeReaderSource && (
                    <>
                      <button
                        type="button"
                        className={scopeTarget === "current_page" ? "is-active" : ""}
                        onClick={() => setScopeTarget("current_page")}
                      >
                        <BookOpen size={12} /> p.{readerCurrentPage}
                      </button>
                      <button
                        type="button"
                        className={scopeTarget === "page_range" ? "is-active" : ""}
                        onClick={() => {
                          setRangeStart(readerCurrentPage);
                          setRangeEnd(Math.min(readerTotalPages, readerCurrentPage + 2));
                          setScopeTarget("page_range");
                        }}
                      >
                        <FileSpreadsheet size={12} /> Range
                      </button>
                    </>
                  )}
                </div>

                {isPageScoped && scopeTarget === "page_range" && activeReaderSource && (
                  <div className="gemma-page-range-inputs">
                    <span>Pages</span>
                    <input
                      type="number"
                      min={1}
                      max={readerTotalPages}
                      value={rangeStart}
                      onChange={(e) => setRangeStart(Math.max(1, Number(e.target.value) || 1))}
                      aria-label="Start page"
                    />
                    <span>to</span>
                    <input
                      type="number"
                      min={1}
                      max={readerTotalPages}
                      value={rangeEnd}
                      onChange={(e) =>
                        setRangeEnd(
                          Math.min(readerTotalPages, Math.max(1, Number(e.target.value) || 1))
                        )
                      }
                      aria-label="End page"
                    />
                    <small>of {readerTotalPages}</small>
                  </div>
                )}

                <label className="gemma-notes-toggle-row">
                  <input
                    type="checkbox"
                    checked={includeNotes}
                    onChange={(e) => setIncludeNotes(e.target.checked)}
                  />
                  <FileText size={13} style={{ color: "var(--sunny)", flexShrink: 0 }} />
                  <span>
                    Include live personal Notes (
                    <strong>{isAllLibrary ? totalNotesDisplay : notebookNotes.length}</strong>)
                  </span>
                </label>

                <div className="studio-popover-divider" />

                {isPageScoped && activeReaderSource ? (
                  <div className="gemma-grounding-row">
                    <CheckCircle2 size={13} style={{ color: "var(--green)", flexShrink: 0 }} />
                    <span className="gemma-grounding-text" style={{ whiteSpace: "normal" }}>
                      Grounded in <strong>{activeReaderSource.sourceTitle}</strong> (
                      {scopeTarget === "current_page"
                        ? `Page ${readerCurrentPage}`
                        : `Pages ${Math.min(rangeStart, rangeEnd)}–${Math.max(rangeStart, rangeEnd)}`}
                      )
                    </span>
                  </div>
                ) : isAllLibrary ? (
                  <div className="gemma-grounding-row">
                    <Library size={13} style={{ color: "var(--accent)", flexShrink: 0 }} />
                    <span className="gemma-grounding-text" style={{ whiteSpace: "normal" }}>
                      Qwen can search <strong>all {totalBooksDisplay} books/sources</strong>
                      {includeNotes ? (
                        <>
                          {" "}
                          and <strong>all {totalNotesDisplay} notes</strong>
                        </>
                      ) : null}{" "}
                      across every notebook.
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="gemma-grounding-row">
                      {checkedSources.length > 0 ? (
                        <CheckCircle2 size={13} style={{ color: "var(--green)", flexShrink: 0 }} />
                      ) : (
                        <AlertCircle size={13} style={{ color: "var(--yellow)", flexShrink: 0 }} />
                      )}
                      <span className="gemma-grounding-text">
                        Books: <strong>{checkedSources.length}</strong> of {totalNotebookSources} checked
                      </span>
                      {checkedSources.length === 0 && totalNotebookSources > 0 && onSelectAllSources && (
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          style={{ color: "var(--accent)", padding: "2px 6px", marginLeft: "auto" }}
                          onClick={() => {
                            onSelectAllSources();
                            close();
                          }}
                        >
                          Check all
                        </button>
                      )}
                    </div>
                    {checkedSources.length > 0 && (
                      <div className="gemma-grounding-roster">
                        {checkedSources.map((s) => (
                          <span key={s.id} className="gemma-grounding-pill">
                            {s.title}
                          </span>
                        ))}
                      </div>
                    )}
                    {includeNotes && notebookNotes.length > 0 && (
                      <div>
                        <div className="gemma-grounding-row" style={{ marginBottom: 4 }}>
                          <FileText size={13} style={{ color: "var(--sunny)", flexShrink: 0 }} />
                          <span className="gemma-grounding-text">
                            Live Notes: <strong>{notebookNotes.length}</strong> synced automatically
                          </span>
                        </div>
                        <div className="gemma-grounding-roster">
                          {notebookNotes.slice(0, 8).map((n) => (
                            <span key={n.id} className="gemma-grounding-pill is-note">
                              {n.title || "Untitled Note"}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {profileIncomplete && onOpenProfileSettings && (
                      <div className="gemma-profile-nudge">
                        <span>Learner Bio is empty — personalize Qwen to your books &amp; goals.</span>
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          style={{ color: "var(--accent)", padding: "2px 6px" }}
                          onClick={() => {
                            close();
                            onOpenProfileSettings();
                          }}
                        >
                          Auto-Draft Bio
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </PopoverMenu>

        <select
          aria-label="Topic optimization lens"
          className="select-sm gemma-lens-select"
          value={topicLens}
          onChange={(e) => setTopicLens(e.target.value as TopicLensId)}
          title="Optimize Qwen formatting & reasoning for your topic"
        >
          {TOPIC_LENS_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.shortLabel}
            </option>
          ))}
        </select>

        <select
          aria-label="Grounding mode"
          className="select-sm gemma-mode-select"
          value={mode}
          onChange={(e) => setMode(e.target.value as typeof mode)}
        >
          <option value="sources_only">Strict</option>
          <option value="sources_explanation">Explain</option>
          <option value="brainstorm">Brainstorm</option>
        </select>
      </div>

      {/* Messages Stream */}
      <div className="gemma-messages-stream">

        {activeMessages.length === 0 && !sending && (
          <div className="gemma-empty-welcome">
            <LuckyCatMascot variant="greeting" />
            <p className="gemma-empty-sub">
              {isPageScoped && activeReaderSource
                ? `Focused on "${activeReaderSource.sourceTitle}" (${
                    scopeTarget === "current_page"
                      ? `Page ${readerCurrentPage}`
                      : `Pages ${Math.min(rangeStart, rangeEnd)}–${Math.max(rangeStart, rangeEnd)}`
                  }) · powered by ${activeGemmaModel}.`
                : isAllLibrary
                ? `Searching across ALL ${totalBooksDisplay} books${
                    includeNotes ? ` and ${totalNotesDisplay} notes` : ""
                  } across every notebook · powered by ${activeGemmaModel}.`
                : checkedSources.length === 1
                ? `Grounded in "${checkedSources[0].title}"${
                    activeNotesCount > 0 ? ` + ${activeNotesCount} live note${activeNotesCount === 1 ? "" : "s"}` : ""
                  } · powered by ${activeGemmaModel}.`
                : checkedSources.length > 1
                ? `Grounded in ${checkedSources.length} books${
                    activeNotesCount > 0 ? ` + ${activeNotesCount} live note${activeNotesCount === 1 ? "" : "s"}` : ""
                  } · powered by ${activeGemmaModel}.`
                : activeNotesCount > 0
                ? `Grounded in ${activeNotesCount} live note${activeNotesCount === 1 ? "" : "s"} in ${notebookName} · powered by ${activeGemmaModel}.`
                : `Check sources on the left or switch to All Books & Notes (${activeGemmaModel}).`}
            </p>
            <div className="gemma-starter-chips">
              {pageStarterChips.map((chip) => (
                <button key={chip} type="button" onClick={() => void sendPrompt(chip)}>
                  {chip}
                </button>
              ))}
            </div>
          </div>
        )}

        {activeMessages.map((msg) => {
          const isUser = msg.role === "user";
          const displayContent = isUser
            ? msg.content
            : cleanInlineEvidenceTags(msg.content, msg.citations);
          const evidenceExpanded = Boolean(openEvidenceMsgIds[msg.id]);

          return (
            <div key={msg.id} className={`gemma-msg ${isUser ? "is-user" : "is-assistant"}`}>
              {isUser ? (
                <div className="gemma-user-bubble">{displayContent}</div>
              ) : (
                <div className="gemma-assistant-card">
                  {msg.scope_summary && (
                    <div className="gemma-scope-badge" title={msg.scope_summary}>
                      {msg.scope_summary}
                    </div>
                  )}
                  <MarkdownContent content={displayContent} />

                  {msg.citations.length > 0 && (
                    <div className="gemma-citations-block">
                      <div className="gemma-citations-header">
                        <span>
                          Sources cited ({msg.citations.length})
                        </span>
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          style={{ padding: "1px 6px", fontSize: "0.72rem" }}
                          onClick={() =>
                            setOpenEvidenceMsgIds((prev) => ({
                              ...prev,
                              [msg.id]: !prev[msg.id],
                            }))
                          }
                        >
                          {evidenceExpanded ? "Hide quotes" : "Inspect quotes"}
                        </button>
                      </div>

                      <div className="gemma-citations-row">
                        {msg.citations.map((c, i) => {
                          const loc = c.pageNumber
                            ? ` · p.${c.pageNumber}`
                            : c.timestampStart
                            ? ` · ${c.timestampStart}`
                            : "";
                          return (
                            <CitationChip
                              key={`${msg.id}-${c.evidenceId}`}
                              label={`[${i + 1}] ${c.sourceTitle}${loc}`}
                              quote={c.quote}
                              sectionHeading={c.sectionHeading}
                              onClick={() => handleCitationClick(c)}
                            />
                          );
                        })}
                      </div>

                      {evidenceExpanded && (
                        <div className="gemma-evidence-drawer">
                          {msg.citations.map((c, i) => (
                            <div key={`ev-${msg.id}-${c.evidenceId}`} className="gemma-evidence-item">
                              <div className="gemma-evidence-top">
                                <strong>
                                  [{i + 1}] {c.sourceTitle}
                                </strong>
                                <button
                                  type="button"
                                  className="btn-ghost btn-sm"
                                  style={{ padding: "2px 6px", fontSize: "0.72rem", color: "var(--accent)" }}
                                  onClick={() => handleCitationClick(c)}
                                >
                                  {c.sourceId.startsWith("note:")
                                    ? "Open note"
                                    : c.pageNumber
                                    ? `Open p.${c.pageNumber}`
                                    : "Open source"}{" "}
                                  <ExternalLink size={11} />
                                </button>
                              </div>
                              {c.sectionHeading && (
                                <div className="gemma-evidence-sec">{c.sectionHeading}</div>
                              )}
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
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      disabled={savingId === msg.id}
                      onClick={() => void handleSaveToNote(msg)}
                    >
                      <BookmarkPlus size={13} />{" "}
                      {savingId === msg.id ? "Saving…" : "Save as Note"}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      title="Generate a study diagram or visual from this answer"
                      onClick={() =>
                        setVisualDraft({
                          title:
                            displayContent.match(/^#+\s+(.+)$/m)?.[1]?.trim() || notebookName,
                          content: displayContent,
                        })
                      }
                    >
                      <ImagePlus size={13} /> Visualize
                    </button>
                    <ReadAloudBar text={displayContent} label="Listen" resetKey={msg.id} />
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => {
                        void navigator.clipboard?.writeText(displayContent);
                        setCopiedId(msg.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                    >
                      {copiedId === msg.id ? <Check size={13} /> : <Copy size={13} />}
                      {copiedId === msg.id ? "Copied" : "Copy"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {sending && (
          <div className="gemma-thinking">
            <LuckyCatMascot variant="thinking" size={24} /> Lucky (<code>{activeGemmaModel}</code>) is analyzing{" "}
            {isPageScoped && activeReaderSource
              ? scopeTarget === "current_page"
                ? `Page ${readerCurrentPage}`
                : `Pages ${Math.min(rangeStart, rangeEnd)}–${Math.max(rangeStart, rangeEnd)}`
              : checkedSources.length === 1
              ? `"${checkedSources[0].title}"`
              : `${checkedSources.length} sources`}
            …
          </div>
        )}

        {error && (
          <div className="studio-alert studio-alert-error" role="alert">
            {error}
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form
        className="gemma-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void sendPrompt();
        }}
      >
        <textarea
          ref={composerRef}
          rows={2}
          placeholder={
            isPageScoped && activeReaderSource
              ? scopeTarget === "current_page"
                ? `Ask Lucky about Page ${readerCurrentPage}…`
                : `Ask Lucky about Pages ${Math.min(rangeStart, rangeEnd)}–${Math.max(rangeStart, rangeEnd)}…`
              : checkedSources.length === 1
              ? `Ask Lucky about "${checkedSources[0].title.slice(0, 28)}${checkedSources[0].title.length > 28 ? "…" : ""}"…`
              : `Ask Lucky across your ${checkedSources.length} checked sources…`
          }
          value={prompt}
          disabled={sending}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void sendPrompt();
            }
          }}
        />
        <button
          type="submit"
          className="btn-primary gemma-send-btn"
          disabled={sending || !prompt.trim()}
          aria-label="Send message"
        >
          <Send size={15} />
        </button>
      </form>

      <GenerateImageModal
        open={Boolean(visualDraft)}
        noteTitle={visualDraft?.title}
        noteExcerpt={visualDraft?.content}
        canInsertIntoNote={false}
        onClose={() => setVisualDraft(null)}
      />
    </aside>
  );
}
