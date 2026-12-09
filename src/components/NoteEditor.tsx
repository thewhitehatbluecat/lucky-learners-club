"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Bold,
  BookOpen,
  BookPlus,
  Calendar,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Code,
  Columns,
  Columns3,
  Download,
  Eye,
  FileText,
  Heading2,
  ImagePlus,
  List,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  PenLine,
  Plus,
  Quote,
  RefreshCw,
  Sigma,
  Table2,
  Tag,
  Trash2,
} from "lucide-react";
import MarkdownContent from "./MarkdownContent";
import CitationChip from "./CitationChip";
import GenerateImageModal from "./GenerateImageModal";
import PopoverMenu from "./PopoverMenu";
import ReadAloudBar from "./ReadAloudBar";
import ResizeHandle, { usePersistentBoolean, usePersistentWidth } from "./ResizeHandle";
import NotesDatabaseView, { type NotesLayoutMode } from "./NotesDatabaseView";
import {
  formatNoteDateLabel,
  getNoteCategoryTone,
  getNoteStatusMeta,
  NOTE_CATEGORY_OPTIONS,
  NOTE_STATUS_OPTIONS,
  type NoteStatusId,
} from "@/lib/note-properties";

export interface StudioNote {
  id: string;
  space_id: string;
  title: string;
  icon?: string;
  status?: string | null;
  category?: string | null;
  note_date?: string | null;
  markdown: string;
  plain_text: string;
  revision: number;
  updated_at: string;
}

export interface StudioCitation {
  id: string;
  target_id: string;
  source_id: string;
  source_version: number;
  evidence_id: string;
  quote: string;
  page_number: number | null;
  timestamp_start: string | null;
}

interface NoteEditorProps {
  notebookId: string;
  notes: StudioNote[];
  selectedNoteId: string | null;
  layoutMode?: NotesLayoutMode;
  onLayoutModeChange?: (mode: NotesLayoutMode) => void;
  citations: StudioCitation[];
  sources: Array<{ id: string; title: string; current_version: number; origin_url?: string | null }>;
  onSelectNote: (noteId: string) => void;
  onCreateNote: (opts?: { status?: NoteStatusId; category?: string }) => Promise<void>;
  onDeleteNote: (noteId: string) => Promise<void>;
  onUpdateNoteMeta?: (
    noteId: string,
    patch: { title?: string; status?: NoteStatusId; category?: string; noteDate?: string | null }
  ) => Promise<void>;
  onOpenCitation: (sourceId: string, evidenceId: string, pageNumber?: number | null) => void;
  onAddNoteAsSource?: (note: { id: string; title: string; content: string }) => Promise<void>;
  onSaved: () => Promise<void>;
  /** Compact side-by-side mode when working in Notes alongside the PDF/Book Reader. */
  compactSplit?: boolean;
  /** Currently open book & page so the user can stamp a 1-click page citation into their note. */
  activeBookRef?: { sourceId: string; title: string; page: number | null } | null;
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export default function NoteEditor({
  notes,
  selectedNoteId,
  layoutMode: controlledLayoutMode,
  onLayoutModeChange,
  citations,
  sources,
  onSelectNote,
  onCreateNote,
  onDeleteNote,
  onUpdateNoteMeta,
  onOpenCitation,
  onAddNoteAsSource,
  onSaved,
  compactSplit = false,
  activeBookRef = null,
}: NoteEditorProps) {
  const [internalLayoutMode, setInternalLayoutMode] = useState<NotesLayoutMode>("table");
  const layoutMode = controlledLayoutMode ?? internalLayoutMode;
  const setLayoutMode = (next: NotesLayoutMode) => {
    setInternalLayoutMode(next);
    onLayoutModeChange?.(next);
  };

  const activeNote = notes.find((n) => n.id === selectedNoteId) || notes[0] || null;
  const [title, setTitle] = useState(activeNote?.title || "");
  const [content, setContent] = useState(activeNote?.markdown || "");
  const [selectedText, setSelectedText] = useState("");
  const [viewMode, setViewMode] = useState<"write" | "preview" | "split">("write");
  const [promotingSource, setPromotingSource] = useState(false);
  const [imageModalOpen, setImageModalOpen] = useState(false);

  const linkedSourceNoteIds = React.useMemo(
    () =>
      new Set(
        sources
          .map((s) => (s.origin_url?.startsWith("note://") ? s.origin_url.slice(7) : null))
          .filter((id): id is string => Boolean(id))
      ),
    [sources]
  );

  const isAlreadySource = Boolean(activeNote && linkedSourceNoteIds.has(activeNote.id));

  useEffect(() => {
    setSelectedText("");
  }, [activeNote?.id, viewMode]);

  function handleTextareaSelect(e: React.SyntheticEvent<HTMLTextAreaElement>) {
    const el = e.currentTarget;
    const slice = el.value.slice(el.selectionStart, el.selectionEnd).trim();
    setSelectedText(slice);
  }

  const noteRailRef = useRef<HTMLElement | null>(null);
  const splitWriteRef = useRef<HTMLDivElement | null>(null);
  const [railOpen, setRailOpen] = usePersistentBoolean("llc.pane.notes.open", true);
  const [mobileNotesOpen, setMobileNotesOpen] = useState(false);
  const [railWidth, setRailWidth, resetRailWidth] = usePersistentWidth("llc.pane.notes", 220, 160, 420);
  const [splitWriteWidth, setSplitWriteWidth, resetSplitWriteWidth] = usePersistentWidth(
    "llc.pane.noteSplit",
    420,
    220,
    920
  );

  const [saveStatus, setSaveStatus] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const loadedNoteIdRef = useRef<string | null>(activeNote?.id || null);
  const lastServerMarkdownRef = useRef<string>(activeNote?.markdown || "");
  const lastServerTitleRef = useRef<string>(activeNote?.title || "");

  useEffect(() => {
    if (!activeNote) {
      loadedNoteIdRef.current = null;
      lastServerMarkdownRef.current = "";
      lastServerTitleRef.current = "";
      setTitle("");
      setContent("");
      setSaveStatus("saved");
      return;
    }
    if (loadedNoteIdRef.current !== activeNote.id) {
      loadedNoteIdRef.current = activeNote.id;
      lastServerMarkdownRef.current = activeNote.markdown;
      lastServerTitleRef.current = activeNote.title;
      setTitle(activeNote.title);
      setContent(activeNote.markdown);
      setSaveStatus("saved");
      return;
    }
    // Sync external updates (e.g. 1-click "Clip p. X to Note" while reading side-by-side)
    // whenever the user does not have unsaved local keystrokes in flight.
    if (
      saveStatus === "saved" &&
      (activeNote.markdown !== lastServerMarkdownRef.current ||
        activeNote.title !== lastServerTitleRef.current)
    ) {
      lastServerMarkdownRef.current = activeNote.markdown;
      lastServerTitleRef.current = activeNote.title;
      setTitle(activeNote.title);
      setContent(activeNote.markdown);
    }
  }, [activeNote?.id, activeNote?.title, activeNote?.markdown, saveStatus]);

  // Debounced autosave
  useEffect(() => {
    if (!activeNote || saveStatus !== "dirty") return;
    const noteId = activeNote.id;
    const nextTitle = title;
    const nextContent = content;
    const timer = setTimeout(async () => {
      setSaveStatus("saving");
      try {
        const res = await fetch("/api/workspace", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "save_note",
            noteId,
            title: nextTitle,
            content: nextContent,
          }),
        });
        if (!res.ok) throw new Error("Save failed");
        lastServerMarkdownRef.current = nextContent;
        lastServerTitleRef.current = nextTitle;
        setSaveStatus("saved");
        await onSaved();
      } catch {
        setSaveStatus("error");
      }
    }, 650);
    return () => clearTimeout(timer);
  }, [title, content, saveStatus, activeNote?.id]);

  function insertFormatting(prefix: string, suffix = "") {
    const el = textareaRef.current;
    if (!el) {
      setContent((prev) => `${prev}\n${prefix}${suffix}`);
      setSaveStatus("dirty");
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = content.slice(start, end);
    const replacement = `${prefix}${selected || "text"}${suffix}`;
    const updated = content.slice(0, start) + replacement + content.slice(end);
    setContent(updated);
    setSaveStatus("dirty");
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(
        start + prefix.length,
        start + prefix.length + (selected || "text").length
      );
    });
  }

  function downloadMarkdown() {
    if (!activeNote) return;
    const blob = new Blob([`# ${title}\n\n${content}`], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(title || "note").replace(/[^a-z0-9_-]+/gi, "_")}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const noteCitations = activeNote ? citations.filter((c) => c.target_id === activeNote.id) : [];

  async function handleMetaPatch(
    noteId: string,
    patch: { title?: string; status?: NoteStatusId; category?: string; noteDate?: string | null }
  ) {
    if (onUpdateNoteMeta) {
      await onUpdateNoteMeta(noteId, patch);
      return;
    }
    await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "update_note_meta",
        noteId,
        ...patch,
      }),
    });
    await onSaved();
  }

  if (!compactSplit && (layoutMode === "table" || layoutMode === "status")) {
    return (
      <NotesDatabaseView
        mode={layoutMode}
        notes={notes}
        selectedNoteId={selectedNoteId}
        linkedSourceNoteIds={linkedSourceNoteIds}
        onSwitchLayout={setLayoutMode}
        onOpenNoteInEditor={(noteId) => {
          onSelectNote(noteId);
          setLayoutMode("editor");
        }}
        onCreateNote={onCreateNote}
        onDeleteNote={onDeleteNote}
        onUpdateNoteMeta={handleMetaPatch}
      />
    );
  }

  const effectiveViewMode = compactSplit && viewMode === "split" ? "write" : viewMode;
  const showDesktopRail = !compactSplit && railOpen;

  function insertBookCitationStamp() {
    if (!activeBookRef) return;
    const pg = activeBookRef.page;
    const label = `${activeBookRef.title.slice(0, 40)}${activeBookRef.title.length > 40 ? "…" : ""}${
      pg ? `, p. ${pg}` : ""
    }`;
    const url = `/reader?sourceId=${encodeURIComponent(activeBookRef.sourceId)}${pg ? `&page=${pg}` : ""}`;
    const stamp = `[${label}](${url}) `;
    const el = textareaRef.current;
    if (!el) {
      setContent((prev) => `${prev.trimEnd()}\n\n${stamp}`);
      setSaveStatus("dirty");
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const updated = content.slice(0, start) + stamp + content.slice(end);
    setContent(updated);
    setSaveStatus("dirty");
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + stamp.length;
      el.setSelectionRange(pos, pos);
    });
  }

  return (
    <div className={`note-studio-layout${compactSplit ? " is-compact-split" : ""}`}>
      {/* Resizable & Collapsible Notes List Column (Desktop) + Expandable Drawer (Mobile) */}
      <aside
        ref={noteRailRef}
        className={`note-rail pane-animate ${!showDesktopRail ? "desktop-hidden" : ""} ${
          !mobileNotesOpen ? "mobile-rail-collapsed" : ""
        }`}
        style={{ width: railWidth }}
        aria-label="Notebook notes"
      >
        <div className="note-rail-header">
          <span>Notes ({notes.length})</span>
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => {
                setMobileNotesOpen(false);
                void onCreateNote();
              }}
              title="Create new note"
            >
              <Plus size={13} /> New
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm hide-narrow"
              onClick={() => setRailOpen(false)}
              title="Collapse notes list"
              aria-label="Collapse notes list"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm show-narrow-flex"
              onClick={() => setMobileNotesOpen(false)}
              title="Close notes list"
              aria-label="Close notes list"
            >
              <ChevronUp size={14} />
            </button>
          </div>
        </div>

        <div className="note-rail-list">
          {notes.map((n) => {
            const isSelected = activeNote?.id === n.id;
            return (
              <div key={n.id} className={`note-rail-item ${isSelected ? "is-active" : ""}`}>
                <button
                  type="button"
                  className="note-rail-select"
                  onClick={() => {
                    onSelectNote(n.id);
                    setMobileNotesOpen(false);
                  }}
                >
                  <FileText
                    size={14}
                    style={{ flexShrink: 0, color: isSelected ? "var(--accent)" : "var(--muted)" }}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <strong>{n.title}</strong>
                    <small>{shortDate(n.updated_at)}</small>
                  </div>
                </button>
                {notes.length > 1 && (
                  <button
                    type="button"
                    className="btn-ghost note-rail-trash"
                    aria-label={`Delete note ${n.title}`}
                    title="Delete note"
                    onClick={() => void onDeleteNote(n.id)}
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </aside>

      {showDesktopRail && (
        <ResizeHandle
          paneSide="left"
          paneRef={noteRailRef}
          width={railWidth}
          min={160}
          max={420}
          onResize={setRailWidth}
          onReset={resetRailWidth}
          onCollapse={() => setRailOpen(false)}
          label="Resize notes list"
          className="hide-narrow is-subtle"
        />
      )}

      {/* Distraction-Free Document Canvas */}
      {activeNote ? (
        <div className="note-canvas">
          <div className="mobile-notes-bar show-narrow-flex">
            <button
              type="button"
              className="btn-ghost btn-sm mobile-notes-picker-btn"
              onClick={() => setMobileNotesOpen((v) => !v)}
              aria-expanded={mobileNotesOpen}
            >
              <FileText size={14} style={{ color: "var(--accent)" }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {activeNote.title || "Untitled"} ({notes.length})
              </span>
              {mobileNotesOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            <button
              type="button"
              className="btn-primary btn-sm"
              onClick={() => {
                setMobileNotesOpen(false);
                void onCreateNote();
              }}
            >
              <Plus size={13} /> New Note
            </button>
          </div>

          <div className="note-canvas-toolbar">
            <div className="note-toolbar-left">
              {compactSplit ? (
                <div className="note-compact-switcher">
                  <select
                    aria-label="Switch active note"
                    className="select-sm note-compact-select"
                    value={activeNote.id}
                    onChange={(e) => onSelectNote(e.target.value)}
                  >
                    {notes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title || "Untitled Note"}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => void onCreateNote()}
                    title="Create new note"
                    aria-label="Create new note"
                  >
                    <Plus size={14} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn-ghost btn-sm hide-narrow"
                  onClick={() => setRailOpen(!railOpen)}
                  title={railOpen ? "Hide notes list" : `Show notes list (${notes.length})`}
                  aria-label={railOpen ? "Hide notes list" : "Show notes list"}
                >
                  {railOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
                </button>
              )}

              <div className="note-view-modes" role="group" aria-label="Editor view">
                <button
                  type="button"
                  className={effectiveViewMode === "write" ? "is-active" : ""}
                  onClick={() => setViewMode("write")}
                >
                  <PenLine size={13} /> Write
                </button>
                {!compactSplit && (
                  <button
                    type="button"
                    className={effectiveViewMode === "split" ? "is-active" : ""}
                    onClick={() => setViewMode("split")}
                  >
                    <Columns size={13} /> Split
                  </button>
                )}
                <button
                  type="button"
                  className={effectiveViewMode === "preview" ? "is-active" : ""}
                  onClick={() => setViewMode("preview")}
                >
                  <Eye size={13} /> Read
                </button>
              </div>
            </div>

            {effectiveViewMode !== "preview" && (
              <div className="note-format-tools">
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  title="Heading"
                  onClick={() => insertFormatting("## ", "")}
                >
                  <Heading2 size={14} />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  title="Bold"
                  onClick={() => insertFormatting("**", "**")}
                >
                  <Bold size={14} />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  title="Bullet list"
                  onClick={() => insertFormatting("- ", "")}
                >
                  <List size={14} />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  title="Checklist"
                  onClick={() => insertFormatting("- [ ] ", "")}
                >
                  <CheckSquare size={14} />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  title="Quote"
                  onClick={() => insertFormatting("> ", "")}
                >
                  <Quote size={14} />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  title="Code block"
                  onClick={() => insertFormatting("```\n", "\n```")}
                >
                  <Code size={14} />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  title="Math equation block (LaTeX)"
                  onClick={() => insertFormatting("$$\n", "\n$$")}
                >
                  <Sigma size={14} />
                </button>
                {activeBookRef && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm note-cite-page-btn"
                    title={`Insert citation link to "${activeBookRef.title}"${activeBookRef.page ? ` (Page ${activeBookRef.page})` : ""}`}
                    onClick={insertBookCitationStamp}
                  >
                    <BookOpen size={13} />
                    <span>+ p.{activeBookRef.page || 1}</span>
                  </button>
                )}
              </div>
            )}

            <div className="note-canvas-meta">
              <ReadAloudBar
                text={selectedText || `${title}.\n\n${content}`}
                label={selectedText ? "Read selection" : "Listen"}
                resetKey={`${activeNote.id}:${selectedText ? "sel" : "full"}`}
              />
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setImageModalOpen(true)}
                title="Generate a study diagram or visual illustration from this note"
              >
                <ImagePlus size={14} style={{ color: "var(--accent)" }} />
                {!compactSplit && <span className="hide-phone">Visual</span>}
              </button>
              <span className={`save-indicator is-${saveStatus}`}>
                {saveStatus === "saved" && "Saved"}
                {saveStatus === "dirty" && "Editing…"}
                {saveStatus === "saving" && "Saving…"}
                {saveStatus === "error" && "Retry"}
              </span>

              <PopoverMenu
                trigger={<MoreHorizontal size={15} />}
                triggerTitle="More note views & actions"
                ariaLabel="More note views & actions"
                align="right"
                minWidth={210}
              >
                {(close) => (
                  <>
                    {!compactSplit && (
                      <>
                        <button
                          type="button"
                          className="studio-popover-item"
                          role="menuitem"
                          onClick={() => {
                            close();
                            setLayoutMode("table");
                          }}
                        >
                          <Table2 size={13} /> Notes Table View
                        </button>
                        <button
                          type="button"
                          className="studio-popover-item"
                          role="menuitem"
                          onClick={() => {
                            close();
                            setLayoutMode("status");
                          }}
                        >
                          <Columns3 size={13} /> Notes Status Board
                        </button>
                        <div className="studio-popover-divider" />
                      </>
                    )}
                    {onAddNoteAsSource && (
                      <button
                        type="button"
                        className="studio-popover-item"
                        role="menuitem"
                        disabled={promotingSource || !content.trim()}
                        onClick={async () => {
                          setPromotingSource(true);
                          try {
                            await onAddNoteAsSource({
                              id: activeNote.id,
                              title: title.trim() || activeNote.title || "Untitled Note",
                              content,
                            });
                          } finally {
                            setPromotingSource(false);
                            close();
                          }
                        }}
                      >
                        {isAlreadySource ? <RefreshCw size={13} /> : <BookPlus size={13} />}
                        {promotingSource
                          ? "Syncing…"
                          : isAlreadySource
                          ? "Re-sync as Source Copy"
                          : "Pin Note into Sources List"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="studio-popover-item"
                      role="menuitem"
                      onClick={() => {
                        close();
                        downloadMarkdown();
                      }}
                    >
                      <Download size={13} /> Download Markdown (.md)
                    </button>
                    {notes.length > 1 && (
                      <>
                        <div className="studio-popover-divider" />
                        <button
                          type="button"
                          className="studio-popover-item is-danger"
                          role="menuitem"
                          onClick={() => {
                            close();
                            void onDeleteNote(activeNote.id);
                          }}
                        >
                          <Trash2 size={13} /> Delete Note
                        </button>
                      </>
                    )}
                  </>
                )}
              </PopoverMenu>
            </div>
          </div>

          <input
            aria-label="Note title"
            className="note-title-input"
            value={title}
            placeholder="Note title…"
            onChange={(e) => {
              setTitle(e.target.value);
              setSaveStatus("dirty");
            }}
          />

          {/* Compact Quiet Properties Pill Row */}
          {(() => {
            const stMeta = getNoteStatusMeta(activeNote.status);
            const cat = activeNote.category || "Study";
            const catTone = getNoteCategoryTone(cat);
            const dateVal = activeNote.note_date || activeNote.updated_at.slice(0, 10);
            const catChoices = Array.from(
              new Set([...NOTE_CATEGORY_OPTIONS.map((c) => c.id), cat])
            );
            return (
              <div className="note-properties-strip is-compact" aria-label="Note properties">
                <div className={`notion-status-select is-tone-${stMeta.tone}`} title="Status">
                  <span className="notion-status-dot" aria-hidden="true" />
                  <select
                    aria-label="Note status"
                    value={stMeta.id}
                    onChange={(e) =>
                      void handleMetaPatch(activeNote.id, {
                        status: e.target.value as NoteStatusId,
                      })
                    }
                  >
                    {NOTE_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className={`notion-pill-select is-cat-${catTone}`} title="Category">
                  <Tag size={11} style={{ opacity: 0.7 }} />
                  <select
                    aria-label="Note category"
                    value={cat}
                    onChange={(e) =>
                      void handleMetaPatch(activeNote.id, { category: e.target.value })
                    }
                  >
                    {catChoices.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="notion-date-cell is-inline" title="Change note date">
                  <Calendar size={11} style={{ opacity: 0.7 }} />
                  <span>{formatNoteDateLabel(dateVal) || "Set date"}</span>
                  <input
                    type="date"
                    aria-label="Note date"
                    value={dateVal.slice(0, 10)}
                    onChange={(e) =>
                      void handleMetaPatch(activeNote.id, {
                        noteDate: e.target.value || null,
                      })
                    }
                  />
                </label>
              </div>
            );
          })()}

          {effectiveViewMode === "split" ? (
            <div className="note-split-resizable">
              <div
                ref={splitWriteRef}
                className="note-split-pane"
                style={{ width: splitWriteWidth }}
              >
                <textarea
                  ref={textareaRef}
                  aria-label="Note Markdown content"
                  className="note-markdown-textarea"
                  value={content}
                  placeholder="Write clearly in Markdown…"
                  onSelect={handleTextareaSelect}
                  onKeyUp={handleTextareaSelect}
                  onMouseUp={handleTextareaSelect}
                  onChange={(e) => {
                    setContent(e.target.value);
                    setSaveStatus("dirty");
                  }}
                />
              </div>
              <ResizeHandle
                paneSide="left"
                paneRef={splitWriteRef}
                width={splitWriteWidth}
                min={220}
                max={920}
                onResize={setSplitWriteWidth}
                onReset={resetSplitWriteWidth}
                label="Resize split editor and preview"
                className="hide-narrow is-subtle"
              />
              <div className="note-markdown-preview" style={{ flex: 1, minWidth: 200 }}>
                {content.trim() ? (
                  <MarkdownContent content={content} />
                ) : (
                  <p style={{ color: "var(--muted)" }}>Nothing written yet.</p>
                )}
              </div>
            </div>
          ) : (
            <div className={`note-body-surface mode-${effectiveViewMode}`}>
              {effectiveViewMode !== "preview" && (
                <textarea
                  ref={textareaRef}
                  aria-label="Note Markdown content"
                  className="note-markdown-textarea"
                  value={content}
                  placeholder="Write clearly in Markdown…"
                  onSelect={handleTextareaSelect}
                  onKeyUp={handleTextareaSelect}
                  onMouseUp={handleTextareaSelect}
                  onChange={(e) => {
                    setContent(e.target.value);
                    setSaveStatus("dirty");
                  }}
                />
              )}

              {effectiveViewMode !== "write" && (
                <div className="note-markdown-preview">
                  {content.trim() ? (
                    <MarkdownContent content={content} />
                  ) : (
                    <p style={{ color: "var(--muted)" }}>Nothing written yet.</p>
                  )}
                </div>
              )}
            </div>
          )}

          {noteCitations.length > 0 && (
            <footer className="note-citations-bar">
              <span>Cited sources:</span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {noteCitations.map((cit, idx) => {
                  const src = sources.find((s) => s.id === cit.source_id);
                  if (!src) {
                    return (
                      <CitationChip
                        key={cit.id}
                        danger
                        label={`[${cit.evidence_id}] Source removed`}
                      />
                    );
                  }
                  const loc = cit.page_number
                    ? ` · p.${cit.page_number}`
                    : cit.timestamp_start
                    ? ` · ${cit.timestamp_start}`
                    : "";
                  return (
                    <CitationChip
                      key={cit.id}
                      label={`[${idx + 1}] ${src.title}${loc}`}
                      quote={cit.quote}
                      onClick={() => onOpenCitation(cit.source_id, cit.evidence_id, cit.page_number)}
                    />
                  );
                })}
              </div>
            </footer>
          )}
        </div>
      ) : (
        <div className="studio-empty-state" style={{ flex: 1 }}>
          <FileText size={28} />
          <h3>No notes in this notebook yet</h3>
          <button type="button" className="btn-primary" onClick={() => void onCreateNote()}>
            <Plus size={15} /> Create Note
          </button>
        </div>
      )}

      <GenerateImageModal
        open={imageModalOpen}
        noteTitle={title || activeNote?.title || ""}
        noteExcerpt={selectedText || content}
        canInsertIntoNote={Boolean(activeNote)}
        onInsertMarkdown={(mdImage) => {
          setContent((prev) => `${prev.trimEnd()}${mdImage}`);
          setSaveStatus("dirty");
          if (viewMode === "write") setViewMode("split");
        }}
        onClose={() => setImageModalOpen(false)}
      />
    </div>
  );
}
