"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bold,
  BookOpen,
  CheckSquare,
  Eye,
  FileText,
  Heading2,
  List,
  Loader2,
  PenLine,
  Plus,
  Sigma,
} from "lucide-react";
import MarkdownContent from "./MarkdownContent";

interface ReaderNotebookItem {
  id: string;
  name: string;
}

interface ReaderNoteItem {
  id: string;
  space_id: string;
  title: string;
  markdown: string;
  plain_text: string;
  updated_at: string;
}

interface ReaderNotesPaneProps {
  activeSourceId?: string | null;
  activeSourceTitle?: string;
  currentPage?: number | null;
  preferredNotebookId?: string | null;
  selectedNoteId?: string | null;
  onSelectedNoteChange?: (noteId: string | null, notebookId: string | null) => void;
  /** Bump to force re-fetch when a PDF passage is clipped into a note. */
  refreshNonce?: number;
}

export default function ReaderNotesPane({
  activeSourceId,
  activeSourceTitle,
  currentPage,
  preferredNotebookId,
  selectedNoteId: controlledNoteId,
  onSelectedNoteChange,
  refreshNonce = 0,
}: ReaderNotesPaneProps) {
  const [notebooks, setNotebooks] = useState<ReaderNotebookItem[]>([]);
  const [notes, setNotes] = useState<ReaderNoteItem[]>([]);
  const [activeNotebookId, setActiveNotebookId] = useState<string>("");
  const [internalNoteId, setInternalNoteId] = useState<string>("");
  const [loading, setLoading] = useState(true);

  const activeNoteId = controlledNoteId || internalNoteId;

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [saveStatus, setSaveStatus] = useState<"saved" | "dirty" | "saving" | "error">("saved");

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const loadedIdRef = useRef<string>("");
  const lastServerContentRef = useRef<string>("");
  const saveStatusRef = useRef(saveStatus);
  saveStatusRef.current = saveStatus;

  const selectNote = useCallback(
    (noteId: string, nbId?: string) => {
      setInternalNoteId(noteId);
      onSelectedNoteChange?.(noteId || null, nbId || activeNotebookId || null);
    },
    [activeNotebookId, onSelectedNoteChange]
  );

  const loadWorkspaceNotes = useCallback(
    async (preferNoteId?: string) => {
      try {
        const res = await fetch("/api/workspace?light=1", { cache: "no-store" });
        if (!res.ok) return;
        const d = await res.json();
        const nbs = Array.isArray(d.notebooks) ? (d.notebooks as ReaderNotebookItem[]) : [];
        const pgs = Array.isArray(d.pages) ? (d.pages as ReaderNoteItem[]) : [];

        // Also map sourceSpaceLinks so if a book belongs to a specific notebook, we default there!
        const links = Array.isArray(d.sourceSpaceLinks)
          ? (d.sourceSpaceLinks as Array<{ source_id: string; space_id: string }>)
          : [];
        const linkedSpace =
          activeSourceId ? links.find((l) => l.source_id === activeSourceId)?.space_id : undefined;

        setNotebooks(nbs);
        setNotes(pgs);

        setActiveNotebookId((prev) => {
          const targetNb =
            prev && nbs.some((n) => n.id === prev)
              ? prev
              : linkedSpace && nbs.some((n) => n.id === linkedSpace)
              ? linkedSpace
              : preferredNotebookId && nbs.some((n) => n.id === preferredNotebookId)
              ? preferredNotebookId
              : nbs[0]?.id || "";

          const nbNotes = pgs.filter((p) => p.space_id === targetNb);
          const chosenId =
            preferNoteId && pgs.some((p) => p.id === preferNoteId)
              ? preferNoteId
              : activeNoteId && nbNotes.some((p) => p.id === activeNoteId)
              ? activeNoteId
              : nbNotes[0]?.id || "";

          if (chosenId) {
            setInternalNoteId(chosenId);
            onSelectedNoteChange?.(chosenId, targetNb);
          }
          return targetNb;
        });
      } finally {
        setLoading(false);
      }
    },
    [activeNoteId, activeSourceId, onSelectedNoteChange, preferredNotebookId]
  );

  useEffect(() => {
    void loadWorkspaceNotes();
  }, [activeSourceId, refreshNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const notebookNotes = notes.filter((n) => n.space_id === activeNotebookId);
  const currentNote =
    notebookNotes.find((n) => n.id === activeNoteId) || notebookNotes[0] || null;

  useEffect(() => {
    if (!currentNote) {
      loadedIdRef.current = "";
      lastServerContentRef.current = "";
      setTitle("");
      setContent("");
      setSaveStatus("saved");
      return;
    }
    const nextMd = currentNote.markdown || currentNote.plain_text || "";
    if (loadedIdRef.current !== currentNote.id) {
      loadedIdRef.current = currentNote.id;
      lastServerContentRef.current = nextMd;
      setTitle(currentNote.title);
      setContent(nextMd);
      setSaveStatus("saved");
      return;
    }
    if (saveStatusRef.current === "saved" && nextMd !== lastServerContentRef.current) {
      lastServerContentRef.current = nextMd;
      setTitle(currentNote.title);
      setContent(nextMd);
    }
  }, [currentNote?.id, currentNote?.title, currentNote?.markdown, currentNote?.plain_text]);

  // Debounced autosave
  useEffect(() => {
    if (!currentNote || saveStatus !== "dirty") return;
    const noteId = currentNote.id;
    const nextTitle = title;
    const nextContent = content;
    const t = setTimeout(async () => {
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
        lastServerContentRef.current = nextContent;
        setNotes((prev) =>
          prev.map((n) =>
            n.id === noteId ? { ...n, title: nextTitle, markdown: nextContent, plain_text: nextContent } : n
          )
        );
        setSaveStatus("saved");
      } catch {
        setSaveStatus("error");
      }
    }, 600);
    return () => clearTimeout(t);
  }, [title, content, saveStatus, currentNote?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleCreateNote() {
    if (!activeNotebookId) return;
    const defaultTitle = activeSourceTitle
      ? `Notes — ${activeSourceTitle.slice(0, 42)}`
      : "Reading Notes";
    const res = await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "create_note",
        notebookId: activeNotebookId,
        title: defaultTitle,
        content: "",
        category: "Study",
      }),
    });
    const out = await res.json();
    if (res.ok && out.noteId) {
      await loadWorkspaceNotes(out.noteId);
      selectNote(out.noteId, activeNotebookId);
      setMode("write");
    }
  }

  function insertSnippet(prefix: string, suffix = "") {
    const el = textareaRef.current;
    if (!el) {
      setContent((prev) => `${prev}\n${prefix}${suffix}`);
      setSaveStatus("dirty");
      return;
    }
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const sel = content.slice(start, end);
    const rep = `${prefix}${sel}${suffix}`;
    setContent(content.slice(0, start) + rep + content.slice(end));
    setSaveStatus("dirty");
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + prefix.length + sel.length;
      el.setSelectionRange(pos, pos);
    });
  }

  function insertPageCitation() {
    const label = `${(activeSourceTitle || "Source").slice(0, 38)}${
      currentPage ? `, p. ${currentPage}` : ""
    }`;
    const href = activeSourceId
      ? `/reader?sourceId=${encodeURIComponent(activeSourceId)}${currentPage ? `&page=${currentPage}` : ""}`
      : "";
    const stamp = href ? `[${label}](${href}) ` : `(${label}) `;
    insertSnippet(stamp);
  }

  if (loading) {
    return (
      <div className="reader-notes-shell" style={{ display: "grid", placeItems: "center" }}>
        <Loader2 size={20} className="llc-spin" style={{ color: "var(--accent)" }} />
      </div>
    );
  }

  return (
    <div className="reader-notes-shell">
      {/* Notebook & Note Selector Bar */}
      <div className="reader-notes-picker-bar">
        <select
          aria-label="Notebook for notes"
          className="select-sm"
          value={activeNotebookId}
          onChange={(e) => {
            const nextNb = e.target.value;
            setActiveNotebookId(nextNb);
            const firstInNb = notes.find((n) => n.space_id === nextNb);
            selectNote(firstInNb?.id || "", nextNb);
          }}
          style={{ maxWidth: 140 }}
        >
          {notebooks.map((nb) => (
            <option key={nb.id} value={nb.id}>
              {nb.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Select note"
          className="select-sm"
          value={currentNote?.id || ""}
          onChange={(e) => selectNote(e.target.value, activeNotebookId)}
          style={{ flex: 1, minWidth: 0 }}
        >
          {notebookNotes.length === 0 && <option value="">No notes yet</option>}
          {notebookNotes.map((n) => (
            <option key={n.id} value={n.id}>
              {n.title || "Untitled Note"}
            </option>
          ))}
        </select>

        <button
          type="button"
          className="btn-ghost btn-sm"
          onClick={() => void handleCreateNote()}
          title="New note in this notebook"
          aria-label="New note"
        >
          <Plus size={14} />
        </button>
      </div>

      {!currentNote ? (
        <div className="studio-empty-state" style={{ flex: 1 }}>
          <FileText size={24} />
          <p>Create a note to jot takeaways while listening.</p>
          <button type="button" className="btn-primary btn-sm" onClick={() => void handleCreateNote()}>
            <Plus size={13} /> Create Note
          </button>
        </div>
      ) : (
        <>
          <div className="reader-notes-format-bar">
            <div className="note-view-modes">
              <button
                type="button"
                className={mode === "write" ? "is-active" : ""}
                onClick={() => setMode("write")}
              >
                <PenLine size={12} /> Write
              </button>
              <button
                type="button"
                className={mode === "preview" ? "is-active" : ""}
                onClick={() => setMode("preview")}
              >
                <Eye size={12} /> Preview
              </button>
            </div>

            {mode === "write" && (
              <div className="reader-notes-mini-tools">
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => insertSnippet("## ")}
                  title="Heading"
                >
                  <Heading2 size={13} />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => insertSnippet("**", "**")}
                  title="Bold"
                >
                  <Bold size={13} />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => insertSnippet("- ")}
                  title="Bullet"
                >
                  <List size={13} />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => insertSnippet("- [ ] ")}
                  title="Checklist"
                >
                  <CheckSquare size={13} />
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => insertSnippet("$$\n", "\n$$")}
                  title="LaTeX Math"
                >
                  <Sigma size={13} />
                </button>
                {activeSourceTitle && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm note-cite-page-btn"
                    onClick={insertPageCitation}
                    title="Stamp link to current page"
                  >
                    <BookOpen size={12} />
                    <span>+ p.{currentPage || 1}</span>
                  </button>
                )}
              </div>
            )}

            <span className={`save-indicator is-${saveStatus}`} style={{ marginLeft: "auto" }}>
              {saveStatus === "saved" && "Saved"}
              {saveStatus === "dirty" && "Editing…"}
              {saveStatus === "saving" && "Saving…"}
              {saveStatus === "error" && "Retry"}
            </span>
          </div>

          <input
            aria-label="Note title"
            className="reader-note-title-input"
            value={title}
            placeholder="Note title…"
            onChange={(e) => {
              setTitle(e.target.value);
              setSaveStatus("dirty");
            }}
          />

          {mode === "write" ? (
            <textarea
              ref={textareaRef}
              aria-label="Note Markdown body"
              className="reader-note-textarea"
              value={content}
              placeholder="Take live notes here while listening to your book… (supports Markdown & $$LaTeX$$)"
              onChange={(e) => {
                setContent(e.target.value);
                setSaveStatus("dirty");
              }}
            />
          ) : (
            <div className="reader-note-preview">
              {content.trim() ? (
                <MarkdownContent content={content} />
              ) : (
                <p style={{ color: "var(--muted)" }}>Nothing written yet.</p>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
