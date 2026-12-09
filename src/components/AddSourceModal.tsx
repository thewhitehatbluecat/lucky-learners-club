"use client";

import React, { useEffect, useState } from "react";
import {
  ArrowUp,
  BookPlus,
  FileText,
  Folder,
  Globe,
  HardDrive,
  PenLine,
  RefreshCw,
  Upload,
  Video,
  X,
} from "lucide-react";

interface DesktopEntry {
  name: string;
  fullPath: string;
  friendlyPath: string;
  kind: "directory" | "source_file" | "database_file";
  extension: string;
  sizeBytes: number;
  modifiedAt: string;
}

export interface NoteSourceOption {
  id: string;
  space_id: string;
  title: string;
  markdown: string;
  updated_at: string;
  notebookName?: string;
}

interface AddSourceModalProps {
  open: boolean;
  canUseDesktop?: boolean;
  notebookId: string;
  notebookName: string;
  notes?: NoteSourceOption[];
  linkedNoteIds?: string[];
  onClose: () => void;
  onSourceAdded: (sourceId?: string, message?: string) => Promise<void> | void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function AddSourceModal({
  open,
  canUseDesktop = false,
  notebookId,
  notebookName,
  notes = [],
  linkedNoteIds = [],
  onClose,
  onSourceAdded,
}: AddSourceModalProps) {
  const [tab, setTab] = useState<"desktop" | "upload" | "notes" | "youtube" | "paste">(
    canUseDesktop ? "desktop" : "upload"
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [noteQuery, setNoteQuery] = useState("");

  // Desktop browser state
  const [currentDir, setCurrentDir] = useState<string>("");
  const [friendlyDir, setFriendlyDir] = useState<string>("~/Desktop");
  const [parentDir, setParentDir] = useState<string | null>(null);
  const [entries, setEntries] = useState<DesktopEntry[]>([]);
  const [loadingDir, setLoadingDir] = useState(false);
  const [manualFilePath, setManualFilePath] = useState("");
  const [desktopTitle, setDesktopTitle] = useState("");

  // Upload state
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTitle, setUploadTitle] = useState("");

  // YouTube state
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [youtubeTitle, setYoutubeTitle] = useState("");
  const [youtubeManualTranscript, setYoutubeManualTranscript] = useState("");

  // Paste / Web state
  const [pasteMode, setPasteMode] = useState<"text" | "webpage">("text");
  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteUrl, setPasteUrl] = useState("");
  const [pasteContent, setPasteContent] = useState("");

  async function loadDesktopDir(dir?: string) {
    if (!canUseDesktop) return;
    setLoadingDir(true);
    setError("");
    try {
      const url = dir ? `/api/desktop?dir=${encodeURIComponent(dir)}` : "/api/desktop";
      const res = await fetch(url);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not inspect folder.");
      setCurrentDir(data.currentDir);
      setFriendlyDir(data.friendlyDir);
      setParentDir(data.parentDir);
      setEntries(
        (data.entries || []).filter(
          (e: DesktopEntry) => e.kind === "directory" || e.kind === "source_file"
        )
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingDir(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    if (!canUseDesktop && tab === "desktop") {
      setTab("upload");
      return;
    }
    if (canUseDesktop && tab === "desktop") {
      void loadDesktopDir(currentDir || undefined);
    }
  }, [open, tab, canUseDesktop]);

  if (!open) return null;

  async function handleConnectDesktopFile(targetPath: string, customTitle?: string) {
    if (!targetPath.trim()) {
      setError("Choose a file from the list or enter a file path on your Mac.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/desktop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "connect_source_file",
          filePath: targetPath.trim(),
          title: customTitle?.trim() || undefined,
          notebookId,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not connect file.");
      setManualFilePath("");
      setDesktopTitle("");
      await onSourceAdded(
        data.sourceId,
        `Connected ${data.friendlyPath} (${data.chunkCount} passages indexed).`
      );
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadFile) {
      setError("Choose a PDF, Markdown, text, or transcript file.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", uploadFile);
      if (uploadTitle.trim()) form.append("title", uploadTitle.trim());
      form.append("spaceId", notebookId);

      const res = await fetch("/api/sources", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Upload failed.");
      setUploadFile(null);
      setUploadTitle("");
      await onSourceAdded(data.sourceId, data.statusMessage || "Source uploaded and indexed.");
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleYoutubeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!youtubeUrl.trim()) {
      setError("Paste a YouTube video link.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "import_youtube",
          url: youtubeUrl.trim(),
          title: youtubeTitle.trim() || undefined,
          rawText: youtubeManualTranscript.trim() || undefined,
          spaceIds: [notebookId],
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not add YouTube video.");
      setYoutubeUrl("");
      setYoutubeTitle("");
      setYoutubeManualTranscript("");
      await onSourceAdded(data.sourceId, data.statusMessage || "YouTube source added.");
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePasteSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pasteMode === "webpage" && !pasteUrl.trim()) {
      setError("Enter a webpage URL.");
      return;
    }
    if (pasteMode === "text" && !pasteContent.trim()) {
      setError("Paste some text or Markdown content.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "ingest",
          title:
            pasteTitle.trim() ||
            (pasteMode === "webpage" ? pasteUrl.trim() : "Pasted Note Reference"),
          sourceType: pasteMode === "webpage" ? "webpage" : "markdown",
          originUrl: pasteMode === "webpage" ? pasteUrl.trim() : undefined,
          rawText: pasteContent,
          spaceIds: [notebookId],
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not add source.");
      setPasteTitle("");
      setPasteUrl("");
      setPasteContent("");
      await onSourceAdded(data.sourceId, data.statusMessage || "Source added.");
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddNoteAsSource(note: NoteSourceOption) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_note_as_source",
          noteId: note.id,
          spaceId: notebookId,
          title: note.title,
          content: note.markdown,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not add note as source.");
      await onSourceAdded(
        data.sourceId,
        data.statusMessage || `Added note "${note.title}" as a source.`
      );
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const linkedNoteIdSet = new Set(linkedNoteIds);
  const sortedFilteredNotes = [...notes]
    .filter((n) => {
      const q = noteQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.markdown.toLowerCase().includes(q) ||
        (n.notebookName || "").toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const aIn = a.space_id === notebookId ? 0 : 1;
      const bIn = b.space_id === notebookId ? 0 : 1;
      if (aIn !== bIn) return aIn - bIn;
      return b.updated_at.localeCompare(a.updated_at);
    });

  return (
    <div
      className="studio-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <section className="studio-modal" role="dialog" aria-modal="true" aria-label="Add source">
        <header className="studio-modal-header">
          <div>
            <h2>Add source to {notebookName}</h2>
            <p>
              {canUseDesktop
                ? "Reference a file directly on your Desktop, upload a document, or pull a YouTube transcript."
                : "Upload a document, link a note, pull a YouTube transcript, or paste text."}
            </p>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy} aria-label="Close">
            <X size={18} />
          </button>
        </header>

        <div className="studio-tab-pills" role="tablist">
          {canUseDesktop && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "desktop"}
              className={tab === "desktop" ? "is-active" : ""}
              onClick={() => {
                setError("");
                setTab("desktop");
              }}
            >
              <HardDrive size={15} /> Desktop File
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={tab === "upload"}
            className={tab === "upload" ? "is-active" : ""}
            onClick={() => {
              setError("");
              setTab("upload");
            }}
          >
            <Upload size={15} /> Upload File
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "notes"}
            className={tab === "notes" ? "is-active" : ""}
            onClick={() => {
              setError("");
              setTab("notes");
            }}
          >
            <PenLine size={15} /> From Notes
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "youtube"}
            className={tab === "youtube" ? "is-active" : ""}
            onClick={() => {
              setError("");
              setTab("youtube");
            }}
          >
            <Video size={15} /> YouTube
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "paste"}
            className={tab === "paste" ? "is-active" : ""}
            onClick={() => {
              setError("");
              setTab("paste");
            }}
          >
            <FileText size={15} /> Text / URL
          </button>
        </div>

        {error && (
          <div className="studio-alert studio-alert-error" role="alert">
            {error}
          </div>
        )}

        {canUseDesktop && tab === "desktop" && (
          <div className="studio-modal-body">
            <p className="studio-hint">
              Connect a PDF, Markdown (<code>.md</code>), Text (<code>.txt</code>), or Transcript (<code>.srt</code>/<code>.vtt</code>) file right where it lives on your Mac—no duplicate copies created.
            </p>

            <div className="desktop-browser-box">
              <div className="desktop-browser-bar">
                <code>{friendlyDir}</code>
                <div style={{ display: "flex", gap: 6 }}>
                  {parentDir && (
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      disabled={loadingDir || busy}
                      onClick={() => void loadDesktopDir(parentDir)}
                    >
                      <ArrowUp size={13} /> Up
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    disabled={loadingDir || busy}
                    onClick={() => void loadDesktopDir(currentDir || undefined)}
                  >
                    <RefreshCw size={13} /> Refresh
                  </button>
                </div>
              </div>

              <div className="desktop-browser-list">
                {loadingDir && <div className="studio-empty-inline">Reading folder…</div>}
                {!loadingDir && entries.length === 0 && (
                  <div className="studio-empty-inline">
                    No PDF, Markdown, or text files in <code>{friendlyDir}</code>. Open a folder or paste a path below.
                  </div>
                )}
                {!loadingDir &&
                  entries.map((entry) =>
                    entry.kind === "directory" ? (
                      <button
                        key={entry.fullPath}
                        type="button"
                        className="desktop-entry-row"
                        disabled={busy}
                        onClick={() => void loadDesktopDir(entry.fullPath)}
                      >
                        <Folder size={16} style={{ color: "var(--accent)", flexShrink: 0 }} />
                        <span className="desktop-entry-name">{entry.name}/</span>
                        <span className="desktop-entry-meta">Folder</span>
                      </button>
                    ) : (
                      <div key={entry.fullPath} className="desktop-entry-row is-file">
                        <FileText size={16} style={{ color: "var(--muted)", flexShrink: 0 }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="desktop-entry-name">{entry.name}</div>
                          <div className="desktop-entry-meta">
                            {entry.extension.toUpperCase().slice(1)} · {formatBytes(entry.sizeBytes)}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          disabled={busy}
                          onClick={() => void handleConnectDesktopFile(entry.fullPath)}
                        >
                          Connect
                        </button>
                      </div>
                    )
                  )}
              </div>
            </div>

            <details className="studio-disclosure">
              <summary>Or enter a file path manually…</summary>
              <form
                className="studio-inline-path-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleConnectDesktopFile(manualFilePath, desktopTitle);
                }}
              >
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input
                    placeholder="~/Desktop/notes.md"
                    value={manualFilePath}
                    onChange={(e) => setManualFilePath(e.target.value)}
                    disabled={busy}
                    style={{ flex: 2, minWidth: 200 }}
                  />
                  <input
                    placeholder="Optional display title"
                    value={desktopTitle}
                    onChange={(e) => setDesktopTitle(e.target.value)}
                    disabled={busy}
                    style={{ flex: 1, minWidth: 150 }}
                  />
                  <button type="submit" className="btn-primary btn-sm" disabled={busy || !manualFilePath.trim()}>
                    {busy ? "Connecting…" : "Connect File"}
                  </button>
                </div>
              </form>
            </details>
          </div>
        )}

        {tab === "upload" && (
          <form className="studio-modal-body" onSubmit={(e) => void handleUploadSubmit(e)}>
            <label className="studio-file-drop">
              <Upload size={22} />
              <strong>{uploadFile ? uploadFile.name : "Choose a PDF, Markdown, Text, or Transcript file"}</strong>
              <span>Supports .pdf, .md, .txt, .srt, .vtt</span>
              <input
                type="file"
                accept=".pdf,.md,.markdown,.txt,.srt,.vtt"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setUploadFile(f);
                  if (f && !uploadTitle.trim()) {
                    setUploadTitle(f.name.replace(/\.[^.]+$/, ""));
                  }
                }}
              />
            </label>
            <label>
              Source title
              <input
                placeholder="Document title…"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
                disabled={busy}
              />
            </label>
            <div className="studio-modal-footer">
              <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={busy || !uploadFile}>
                {busy ? "Indexing…" : "Upload & Index"}
              </button>
            </div>
          </form>
        )}

        {tab === "youtube" && (
          <form className="studio-modal-body" onSubmit={(e) => void handleYoutubeSubmit(e)}>
            <label>
              YouTube video URL
              <input
                placeholder="https://www.youtube.com/watch?v=..."
                value={youtubeUrl}
                onChange={(e) => setYoutubeUrl(e.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              Optional title
              <input
                placeholder="Leave blank to use video title…"
                value={youtubeTitle}
                onChange={(e) => setYoutubeTitle(e.target.value)}
                disabled={busy}
              />
            </label>
            <details style={{ marginTop: 4 }}>
              <summary style={{ cursor: "pointer", fontSize: "0.82rem", color: "var(--muted)" }}>
                Video captions disabled? Paste transcript manually (optional)
              </summary>
              <textarea
                rows={4}
                placeholder="Paste SRT, VTT, or plain transcript text…"
                value={youtubeManualTranscript}
                onChange={(e) => setYoutubeManualTranscript(e.target.value)}
                disabled={busy}
                style={{ width: "100%", marginTop: 8 }}
              />
            </details>
            <div className="studio-modal-footer">
              <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={busy || !youtubeUrl.trim()}>
                {busy ? "Fetching transcript…" : "Add YouTube Video"}
              </button>
            </div>
          </form>
        )}

        {tab === "paste" && (
          <form className="studio-modal-body" onSubmit={(e) => void handlePasteSubmit(e)}>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className={pasteMode === "text" ? "btn-primary btn-sm" : "btn-ghost btn-sm"}
                onClick={() => setPasteMode("text")}
              >
                <FileText size={14} /> Paste Text / Markdown
              </button>
              <button
                type="button"
                className={pasteMode === "webpage" ? "btn-primary btn-sm" : "btn-ghost btn-sm"}
                onClick={() => setPasteMode("webpage")}
              >
                <Globe size={14} /> Webpage URL
              </button>
            </div>

            <label>
              Title
              <input
                placeholder="Reference title…"
                value={pasteTitle}
                onChange={(e) => setPasteTitle(e.target.value)}
                disabled={busy}
              />
            </label>

            {pasteMode === "webpage" ? (
              <label>
                Public URL
                <input
                  placeholder="https://..."
                  value={pasteUrl}
                  onChange={(e) => setPasteUrl(e.target.value)}
                  disabled={busy}
                />
              </label>
            ) : (
              <label>
                Content
                <textarea
                  rows={6}
                  placeholder="Paste notes, study material, or Markdown…"
                  value={pasteContent}
                  onChange={(e) => setPasteContent(e.target.value)}
                  disabled={busy}
                />
              </label>
            )}

            <div className="studio-modal-footer">
              <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy ? "Adding…" : "Add Source"}
              </button>
            </div>
          </form>
        )}

        {tab === "notes" && (
          <div className="studio-modal-body">
            <p className="studio-hint">
              Promote any of your Studio notes into a searchable source so your local qwen4:latest model can ground answers and quizzes on your own notes alongside PDFs.
            </p>

            <input
              type="search"
              placeholder="Filter notes by title or content…"
              value={noteQuery}
              onChange={(e) => setNoteQuery(e.target.value)}
              disabled={busy}
            />

            <div className="desktop-browser-box">
              <div className="desktop-browser-list">
                {sortedFilteredNotes.length === 0 ? (
                  <div className="desktop-browser-empty">
                    No notes found. Write a note in Studio first, then add it here or click{" "}
                    <strong>Add as Source</strong> directly from the Note Editor toolbar.
                  </div>
                ) : (
                  sortedFilteredNotes.map((n) => {
                    const alreadyLinked = linkedNoteIdSet.has(n.id);
                    const hasContent = n.markdown.trim().length > 0;
                    const preview = n.markdown.replace(/\s+/g, " ").trim().slice(0, 95);
                    return (
                      <div key={n.id} className="desktop-entry-row is-file">
                        <PenLine size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="desktop-entry-name">
                            {n.title || "Untitled Note"}
                            {n.space_id !== notebookId && n.notebookName ? (
                              <span style={{ color: "var(--muted)", fontWeight: 400 }}>
                                {" "}
                                · {n.notebookName}
                              </span>
                            ) : null}
                          </div>
                          <div className="desktop-entry-meta">
                            {preview ? `${preview}${n.markdown.length > 95 ? "…" : ""}` : "Empty note"}
                          </div>
                        </div>
                        <button
                          type="button"
                          className={alreadyLinked ? "btn-ghost btn-sm" : "btn-primary btn-sm"}
                          disabled={busy || !hasContent}
                          onClick={() => void handleAddNoteAsSource(n)}
                        >
                          {alreadyLinked ? (
                            <>
                              <RefreshCw size={12} /> Sync Source
                            </>
                          ) : (
                            <>
                              <BookPlus size={13} /> Add as Source
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="studio-modal-footer">
              <button type="button" className="btn-ghost" onClick={onClose} disabled={busy}>
                Close
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
