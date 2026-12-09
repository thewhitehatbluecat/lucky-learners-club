"use client";

import React, { useMemo, useState } from "react";
import {
  ArrowUpDown,
  Calendar,
  Columns3,
  FileText,
  Mic,
  PanelRightOpen,
  Plus,
  Search,
  Sparkles,
  Table2,
  Tag,
  Trash2,
} from "lucide-react";
import {
  extractNoteSummarySnippet,
  formatNoteDateLabel,
  getNoteCategoryTone,
  getNoteStatusMeta,
  NOTE_CATEGORY_OPTIONS,
  NOTE_STATUS_OPTIONS,
  normalizeNoteStatus,
  type NoteStatusId,
} from "@/lib/note-properties";
import type { StudioNote } from "./NoteEditor";

export type NotesLayoutMode = "editor" | "table" | "status";

interface NotesDatabaseViewProps {
  mode: "table" | "status";
  notes: StudioNote[];
  selectedNoteId: string | null;
  linkedSourceNoteIds: Set<string>;
  onSwitchLayout: (mode: NotesLayoutMode) => void;
  onOpenNoteInEditor: (noteId: string) => void;
  onCreateNote: (opts?: { status?: NoteStatusId; category?: string }) => Promise<void>;
  onDeleteNote: (noteId: string) => Promise<void>;
  onUpdateNoteMeta: (
    noteId: string,
    patch: { title?: string; status?: NoteStatusId; category?: string; noteDate?: string | null }
  ) => Promise<void>;
}

function renderNoteIcon(icon?: string) {
  if (icon === "Mic") return <Mic size={14} style={{ color: "var(--accent)", flexShrink: 0 }} />;
  if (icon === "Sparkles")
    return <Sparkles size={14} style={{ color: "var(--berry)", flexShrink: 0 }} />;
  return <FileText size={14} style={{ color: "var(--muted)", flexShrink: 0 }} />;
}

export default function NotesDatabaseView({
  mode,
  notes,
  selectedNoteId,
  linkedSourceNoteIds,
  onSwitchLayout,
  onOpenNoteInEditor,
  onCreateNote,
  onDeleteNote,
  onUpdateNoteMeta,
}: NotesDatabaseViewProps) {
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"updated" | "date" | "title" | "status">("updated");
  const [draggingNoteId, setDraggingNoteId] = useState<string | null>(null);
  const [dragOverStatus, setDragOverStatus] = useState<NoteStatusId | null>(null);
  const [editingTitleId, setEditingTitleId] = useState<string | null>(null);
  const [editingTitleValue, setEditingTitleValue] = useState("");

  const availableCategories = useMemo(() => {
    const set = new Set<string>(NOTE_CATEGORY_OPTIONS.map((c) => c.id));
    for (const n of notes) {
      if (n.category && n.category.trim()) set.add(n.category.trim());
    }
    return Array.from(set);
  }, [notes]);

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = notes.filter((n) => {
      const cat = (n.category || "Study").trim();
      if (categoryFilter !== "all" && cat.toLowerCase() !== categoryFilter.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        (n.title || "").toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        getNoteStatusMeta(n.status).label.toLowerCase().includes(q) ||
        (n.markdown || "").toLowerCase().includes(q)
      );
    });

    const statusOrder: Record<NoteStatusId, number> = {
      planned: 0,
      in_progress: 1,
      current: 2,
      completed: 3,
      past: 4,
    };

    return [...list].sort((a, b) => {
      if (sortBy === "title") return (a.title || "").localeCompare(b.title || "");
      if (sortBy === "status") {
        const diff =
          statusOrder[normalizeNoteStatus(a.status)] - statusOrder[normalizeNoteStatus(b.status)];
        if (diff !== 0) return diff;
      }
      if (sortBy === "date") {
        const da = a.note_date || a.updated_at.slice(0, 10);
        const db = b.note_date || b.updated_at.slice(0, 10);
        if (da !== db) return db.localeCompare(da);
      }
      return (b.updated_at || "").localeCompare(a.updated_at || "");
    });
  }, [notes, query, categoryFilter, sortBy]);

  const notesByStatus = useMemo(() => {
    const groups: Record<NoteStatusId, StudioNote[]> = {
      planned: [],
      in_progress: [],
      current: [],
      completed: [],
      past: [],
    };
    for (const note of filteredNotes) {
      groups[normalizeNoteStatus(note.status)].push(note);
    }
    return groups;
  }, [filteredNotes]);

  async function commitInlineTitle(note: StudioNote) {
    const clean = editingTitleValue.trim();
    setEditingTitleId(null);
    if (clean && clean !== note.title) {
      await onUpdateNoteMeta(note.id, { title: clean });
    }
  }

  return (
    <div className="notion-db-shell">
      {/* Notion-Style View Switcher + Filter / Sort / New Bar */}
      <div className="notion-db-bar">
        <div className="notion-db-views" role="tablist" aria-label="Notes view mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "table"}
            className={`notion-view-tab${mode === "table" ? " is-active" : ""}`}
            onClick={() => onSwitchLayout("table")}
          >
            <Table2 size={14} /> Table
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "status"}
            className={`notion-view-tab${mode === "status" ? " is-active" : ""}`}
            onClick={() => onSwitchLayout("status")}
          >
            <Columns3 size={14} /> By Status
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="notion-view-tab"
            onClick={() => onSwitchLayout("editor")}
          >
            <FileText size={14} /> Editor
          </button>
        </div>

        <div className="notion-db-controls">
          <div className="notion-db-search">
            <Search size={13} />
            <input
              type="search"
              placeholder="Search notes…"
              aria-label="Filter notes"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <select
            aria-label="Filter by category"
            className="select-sm notion-db-select"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">All categories</option>
            {availableCategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <label className="notion-sort-wrap" title="Sort notes">
            <ArrowUpDown size={13} />
            <select
              aria-label="Sort notes"
              className="select-sm notion-db-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            >
              <option value="updated">Updated</option>
              <option value="date">Date</option>
              <option value="status">Status</option>
              <option value="title">Title</option>
            </select>
          </label>

          <button
            type="button"
            className="btn-primary btn-sm"
            onClick={() =>
              void onCreateNote({
                category: categoryFilter !== "all" ? categoryFilter : "Study",
              })
            }
          >
            <Plus size={14} /> New
          </button>
        </div>
      </div>

      {/* TABLE VIEW */}
      {mode === "table" && (
        <div className="notion-table-scroll">
          <table className="notion-table">
            <thead>
              <tr>
                <th className="col-entry">
                  <span>
                    <FileText size={13} /> Note
                  </span>
                </th>
                <th className="col-category">
                  <span>
                    <Tag size={13} /> Category
                  </span>
                </th>
                <th className="col-preview hide-phone">
                  <span>Summary</span>
                </th>
                <th className="col-status">
                  <span>Status</span>
                </th>
                <th className="col-date">
                  <span>
                    <Calendar size={13} /> Date
                  </span>
                </th>
                <th className="col-actions" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {filteredNotes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="notion-table-empty">
                    No matching notes. Click <strong>+ New page</strong> below to create one.
                  </td>
                </tr>
              ) : (
                filteredNotes.map((note) => {
                  const statusMeta = getNoteStatusMeta(note.status);
                  const category = note.category || "Study";
                  const catTone = getNoteCategoryTone(category);
                  const dateVal = note.note_date || note.updated_at.slice(0, 10);
                  const snippet = extractNoteSummarySnippet(note.markdown, 90);
                  const isSelected = selectedNoteId === note.id;
                  const isSource = linkedSourceNoteIds.has(note.id);

                  return (
                    <tr
                      key={note.id}
                      className={`notion-table-row${isSelected ? " is-selected" : ""}`}
                    >
                      <td className="col-entry">
                        <div className="notion-entry-cell">
                          {renderNoteIcon(note.icon)}
                          {editingTitleId === note.id ? (
                            <input
                              autoFocus
                              className="notion-inline-title-input"
                              value={editingTitleValue}
                              onChange={(e) => setEditingTitleValue(e.target.value)}
                              onBlur={() => void commitInlineTitle(note)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") void commitInlineTitle(note);
                                if (e.key === "Escape") setEditingTitleId(null);
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              className="notion-entry-title-btn"
                              onClick={() => onOpenNoteInEditor(note.id)}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                setEditingTitleId(note.id);
                                setEditingTitleValue(note.title || "");
                              }}
                              title="Click to open · Double-click to rename"
                            >
                              <span>{note.title || "Untitled Note"}</span>
                              {isSource && <span className="notion-source-chip">Source</span>}
                            </button>
                          )}

                          <button
                            type="button"
                            className="notion-row-open-pill"
                            onClick={() => onOpenNoteInEditor(note.id)}
                            title="Open in Note Editor"
                          >
                            <PanelRightOpen size={12} /> OPEN
                          </button>
                        </div>
                      </td>

                      <td className="col-category">
                        <div className={`notion-pill-select is-cat-${catTone}`}>
                          <select
                            aria-label={`Category for ${note.title}`}
                            value={category}
                            onChange={(e) =>
                              void onUpdateNoteMeta(note.id, { category: e.target.value })
                            }
                          >
                            {availableCategories.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </div>
                      </td>

                      <td className="col-preview hide-phone">
                        <span
                          className="notion-preview-text"
                          onClick={() => onOpenNoteInEditor(note.id)}
                        >
                          {snippet || "Empty note"}
                        </span>
                      </td>

                      <td className="col-status">
                        <div className={`notion-status-select is-tone-${statusMeta.tone}`}>
                          <span className="notion-status-dot" aria-hidden="true" />
                          <select
                            aria-label={`Status for ${note.title}`}
                            value={statusMeta.id}
                            onChange={(e) =>
                              void onUpdateNoteMeta(note.id, {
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
                      </td>

                      <td className="col-date">
                        <label className="notion-date-cell" title="Click to change date">
                          <span>{formatNoteDateLabel(dateVal) || "Set date"}</span>
                          <input
                            type="date"
                            aria-label={`Date for ${note.title}`}
                            value={dateVal.slice(0, 10)}
                            onChange={(e) =>
                              void onUpdateNoteMeta(note.id, {
                                noteDate: e.target.value || null,
                              })
                            }
                          />
                        </label>
                      </td>

                      <td className="col-actions">
                        {notes.length > 1 && (
                          <button
                            type="button"
                            className="btn-ghost btn-sm notion-row-trash"
                            onClick={() => void onDeleteNote(note.id)}
                            title="Delete note"
                            aria-label={`Delete ${note.title}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>

          <button
            type="button"
            className="notion-table-add-row"
            onClick={() =>
              void onCreateNote({
                category: categoryFilter !== "all" ? categoryFilter : "Study",
              })
            }
          >
            <Plus size={14} /> New page
          </button>
        </div>
      )}

      {/* BY STATUS KANBAN BOARD VIEW */}
      {mode === "status" && (
        <div className="notion-board-scroll">
          <div className="notion-board-columns">
            {NOTE_STATUS_OPTIONS.map((statusCol) => {
              const colNotes = notesByStatus[statusCol.id];
              const isDropTarget = dragOverStatus === statusCol.id;

              return (
                <section
                  key={statusCol.id}
                  className={`notion-board-col is-tone-${statusCol.tone}${
                    isDropTarget ? " is-drop-target" : ""
                  }`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverStatus !== statusCol.id) setDragOverStatus(statusCol.id);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDragOverStatus(null);
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const droppedId = e.dataTransfer.getData("text/plain") || draggingNoteId;
                    setDragOverStatus(null);
                    setDraggingNoteId(null);
                    if (droppedId) {
                      void onUpdateNoteMeta(droppedId, { status: statusCol.id });
                    }
                  }}
                >
                  <header className="notion-board-col-header">
                    <div className="notion-board-col-title">
                      <span className={`notion-status-pill is-tone-${statusCol.tone}`}>
                        <span className="notion-status-dot" aria-hidden="true" />
                        {statusCol.label}
                      </span>
                      <span className="notion-board-count">{colNotes.length}</span>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() =>
                        void onCreateNote({
                          status: statusCol.id,
                          category: categoryFilter !== "all" ? categoryFilter : "Study",
                        })
                      }
                      title={`New ${statusCol.label} note`}
                      aria-label={`New ${statusCol.label} note`}
                    >
                      <Plus size={14} />
                    </button>
                  </header>

                  <div className="notion-board-cards">
                    {colNotes.map((note) => {
                      const category = note.category || "Study";
                      const catTone = getNoteCategoryTone(category);
                      const dateVal = note.note_date || note.updated_at.slice(0, 10);
                      const snippet = extractNoteSummarySnippet(note.markdown, 84);
                      const isSource = linkedSourceNoteIds.has(note.id);

                      return (
                        <article
                          key={note.id}
                          draggable
                          onDragStart={(e) => {
                            setDraggingNoteId(note.id);
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", note.id);
                          }}
                          onDragEnd={() => {
                            setDraggingNoteId(null);
                            setDragOverStatus(null);
                          }}
                          className={`notion-board-card${
                            draggingNoteId === note.id ? " is-dragging" : ""
                          }${selectedNoteId === note.id ? " is-selected" : ""}`}
                          onClick={() => onOpenNoteInEditor(note.id)}
                        >
                          <div className="notion-card-top">
                            {renderNoteIcon(note.icon)}
                            <strong className="notion-card-title">
                              {note.title || "Untitled Note"}
                            </strong>
                          </div>

                          <div
                            className="notion-card-badges"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className={`notion-pill-select is-cat-${catTone}`}>
                              <select
                                aria-label={`Category for ${note.title}`}
                                value={category}
                                onChange={(e) =>
                                  void onUpdateNoteMeta(note.id, { category: e.target.value })
                                }
                              >
                                {availableCategories.map((cat) => (
                                  <option key={cat} value={cat}>
                                    {cat}
                                  </option>
                                ))}
                              </select>
                            </div>
                            {isSource && <span className="notion-source-chip">Source</span>}
                          </div>

                          {snippet && <p className="notion-card-snippet">{snippet}</p>}

                          <div
                            className="notion-card-footer"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span className="notion-card-date">
                              {formatNoteDateLabel(dateVal)}
                            </span>
                            <select
                              aria-label={`Move ${note.title} to status`}
                              className="notion-card-move-select"
                              value={statusCol.id}
                              onChange={(e) =>
                                void onUpdateNoteMeta(note.id, {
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
                        </article>
                      );
                    })}

                    <button
                      type="button"
                      className="notion-board-add-btn"
                      onClick={() =>
                        void onCreateNote({
                          status: statusCol.id,
                          category: categoryFilter !== "all" ? categoryFilter : "Study",
                        })
                      }
                    >
                      <Plus size={13} /> New page
                    </button>
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
