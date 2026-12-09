"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  Columns,
  ExternalLink,
  HardDrive,
  ListFilter,
  MoreHorizontal,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Unlink,
} from "lucide-react";
import SpeechifyPdfReader, { type ReaderPageReferenceState } from "./SpeechifyPdfReader";
import ReadAloudBar from "./ReadAloudBar";
import PopoverMenu from "./PopoverMenu";
import { resolveInitialBookPage } from "@/lib/reading-progress";
import { youtubeEmbedUrl, youtubeTimestampUrl } from "@/lib/youtube-url";

export interface StudioSource {
  id: string;
  title: string;
  source_type: string;
  origin_url: string | null;
  storage_key?: string | null;
  local_file_path?: string | null;
  friendly_local_path?: string | null;
  current_version: number;
  last_read_page?: number | null;
  status: string;
  status_message: string | null;
}

export interface StudioChunk {
  id: string;
  source_id: string;
  version: number;
  chunk_index: number;
  evidence_id: string;
  content: string;
  page_number: number | null;
  section_heading: string | null;
  timestamp_start: string | null;
}

interface SourceReaderProps {
  source: StudioSource;
  chunks: StudioChunk[];
  highlightedEvidenceId?: string | null;
  jumpToPageRequest?: { page: number; requestId: number } | null;
  externalCommand?: { action: "togglePause" | "stop" | "play"; requestId: number } | null;
  splitWithNotes?: boolean;
  onToggleSplitWithNotes?: () => void;
  onBack: () => void;
  onPlaybackStateChange?: (state: { playing: boolean; paused: boolean; generating: boolean }) => void;
  onPageReferenceChange?: (state: ReaderPageReferenceState | null) => void;
  onSaveReadingProgress?: (sourceId: string, page: number) => void;
  onQuickAskGemma?: (prompt: string, startPage: number, endPage: number) => void;
  onSyncLocalFile: (source: StudioSource) => Promise<void>;
  onUnlink: (source: StudioSource) => Promise<void>;
  onDeletePermanent: (source: StudioSource) => Promise<void>;
}

export default function SourceReader({
  source,
  chunks,
  highlightedEvidenceId,
  jumpToPageRequest,
  externalCommand,
  splitWithNotes = false,
  onToggleSplitWithNotes,
  onBack,
  onPlaybackStateChange,
  onPageReferenceChange,
  onSaveReadingProgress,
  onQuickAskGemma,
  onSyncLocalFile,
  onUnlink,
  onDeletePermanent,
}: SourceReaderProps) {
  const isYoutube = source.source_type === "youtube";
  const [readerTab, setReaderTab] = useState<"speechify" | "passages">(
    isYoutube ? "passages" : "speechify"
  );
  const [query, setQuery] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [embedTimestamp, setEmbedTimestamp] = useState<string | null>(null);
  const [lazyChunks, setLazyChunks] = useState<StudioChunk[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);
  const highlightedRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setReaderTab(source.source_type === "youtube" ? "passages" : "speechify");
  }, [source.id, source.source_type]);

  useEffect(() => {
    return () => {
      onPageReferenceChange?.(null);
    };
  }, [source.id]);

  const propChunks = useMemo(
    () =>
      chunks
        .filter((c) => c.source_id === source.id && c.version === source.current_version)
        .sort((a, b) => a.chunk_index - b.chunk_index),
    [chunks, source.id, source.current_version]
  );

  useEffect(() => {
    if (propChunks.length > 0) {
      setLazyChunks([]);
      return;
    }
    let cancelled = false;
    setLoadingChunks(true);
    void fetch(`/api/sources?sourceId=${encodeURIComponent(source.id)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && Array.isArray(d?.chunks)) {
          setLazyChunks(d.chunks as StudioChunk[]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingChunks(false);
      });
    return () => {
      cancelled = true;
    };
  }, [source.id, source.current_version, propChunks.length]);

  const versionChunks = propChunks.length > 0 ? propChunks : lazyChunks;

  const filteredChunks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return versionChunks;
    return versionChunks.filter(
      (c) =>
        c.content.toLowerCase().includes(q) ||
        (c.section_heading || "").toLowerCase().includes(q) ||
        c.evidence_id.toLowerCase().includes(q)
    );
  }, [versionChunks, query]);

  const fullText = useMemo(
    () => versionChunks.map((c) => c.content).join("\n\n"),
    [versionChunks]
  );

  // Determine initial page from highlightedEvidenceId if present
  const citedChunkPage = useMemo(() => {
    if (!highlightedEvidenceId) return null;
    const match = versionChunks.find((c) => c.evidence_id === highlightedEvidenceId);
    if (match?.page_number) return match.page_number;
    const pageTag = highlightedEvidenceId.match(/^EV-PAGE-(\d+)/i);
    if (pageTag) return parseInt(pageTag[1], 10);
    return null;
  }, [highlightedEvidenceId, versionChunks]);

  useEffect(() => {
    if (readerTab === "passages" && highlightedEvidenceId && highlightedRef.current) {
      highlightedRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [readerTab, highlightedEvidenceId, source.id]);

  const hasPdfBinary =
    source.source_type === "pdf" && Boolean(source.local_file_path || source.storage_key);
  const pdfUrl = hasPdfBinary
    ? `/api/sources/file?sourceId=${encodeURIComponent(source.id)}&v=${source.current_version}`
    : null;

  const ytEmbed =
    isYoutube && source.origin_url
      ? youtubeEmbedUrl(source.origin_url, embedTimestamp)
      : null;

  const initialReaderPage = resolveInitialBookPage({
    explicitPage: jumpToPageRequest?.page || citedChunkPage || null,
    sourceId: source.id,
    title: source.title,
    dbLastReadPage: source.last_read_page,
  });

  return (
    <div className="source-reader-shell">
      {/* Compact Source Header Bar */}
      <div className="source-reader-topbar">
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          {!splitWithNotes && (
            <button type="button" className="btn-ghost btn-sm" onClick={onBack}>
              <ArrowLeft size={14} /> Notes
            </button>
          )}

          <strong className="source-reader-inline-title" title={source.title}>
            {source.title}
          </strong>
        </div>

        <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
          {onToggleSplitWithNotes && (
            <button
              type="button"
              className={`btn-ghost btn-sm source-split-notes-btn hide-narrow ${
                splitWithNotes ? "is-active" : ""
              }`}
              onClick={onToggleSplitWithNotes}
              title={
                splitWithNotes
                  ? "Expand book to full width"
                  : "Open Live Notes side-by-side while reading & listening"
              }
            >
              <Columns size={13} />
              <span>{splitWithNotes ? "Full Book" : "Split + Notes"}</span>
            </button>
          )}

          <div className="studio-tab-pills">
            <button
              type="button"
              className={readerTab === "speechify" ? "is-active" : ""}
              onClick={() => setReaderTab("speechify")}
            >
              <BookOpen size={13} /> {splitWithNotes ? "Reader" : hasPdfBinary ? "PDF Follow-Along" : "Follow-Along"}
            </button>
            <button
              type="button"
              className={readerTab === "passages" ? "is-active" : ""}
              onClick={() => setReaderTab("passages")}
            >
              <ListFilter size={13} /> {splitWithNotes ? versionChunks.length : `Passages (${versionChunks.length})`}
            </button>
          </div>

          <PopoverMenu
            trigger={<MoreHorizontal size={15} />}
            triggerTitle="Source actions"
            ariaLabel="Source actions"
            align="right"
            minWidth={220}
          >
            {(close) => (
              <>
                {source.friendly_local_path && (
                  <div className="studio-popover-meta" title={source.local_file_path || ""}>
                    <HardDrive size={12} style={{ flexShrink: 0 }} />
                    <span>{source.friendly_local_path}</span>
                  </div>
                )}
                {source.local_file_path && (
                  <button
                    type="button"
                    className="studio-popover-item"
                    role="menuitem"
                    disabled={syncing}
                    onClick={async () => {
                      setSyncing(true);
                      try {
                        await onSyncLocalFile(source);
                      } finally {
                        setSyncing(false);
                        close();
                      }
                    }}
                  >
                    <RefreshCw size={13} /> {syncing ? "Syncing…" : "Sync from Desktop"}
                  </button>
                )}
                {source.origin_url && source.origin_url.startsWith("http") && (
                  <a
                    href={source.origin_url}
                    target="_blank"
                    rel="noreferrer"
                    className="studio-popover-item"
                    role="menuitem"
                    onClick={close}
                  >
                    <ExternalLink size={13} /> Open original URL
                  </a>
                )}
                <button
                  type="button"
                  className="studio-popover-item"
                  role="menuitem"
                  onClick={() => {
                    close();
                    void onUnlink(source);
                  }}
                >
                  <Unlink size={13} /> Remove from notebook
                </button>
                <div className="studio-popover-divider" />
                <button
                  type="button"
                  className="studio-popover-item is-danger"
                  role="menuitem"
                  onClick={() => {
                    close();
                    void onDeletePermanent(source);
                  }}
                >
                  <Trash2 size={13} /> Delete permanently
                </button>
              </>
            )}
          </PopoverMenu>
        </div>
      </div>

      {/* Mode 1: Speechify Follow-Along PDF & Word-Hover Reader */}
      {readerTab === "speechify" ? (
        <SpeechifyPdfReader
          key={`${source.id}-v${source.current_version}`}
          title={source.title}
          pdfUrl={pdfUrl}
          fallbackText={fullText}
          initialPage={initialReaderPage}
          externalJumpPage={jumpToPageRequest}
          externalCommand={externalCommand}
          onPlaybackStateChange={onPlaybackStateChange}
          onPageReferenceChange={onPageReferenceChange}
          onPageProgressChange={(page) => onSaveReadingProgress?.(source.id, page)}
          onQuickAskGemma={onQuickAskGemma}
        />
      ) : (
        /* Mode 2: Searchable Indexed Passages & YouTube Timestamp Player */
        <div className="source-reader">
          {ytEmbed && (
            <div className="source-youtube-embed">
              <iframe
                src={ytEmbed}
                title={source.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          )}

          <div className="source-reader-search">
            <Search size={15} />
            <input
              type="search"
              placeholder="Search passages inside this source…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="source-passages-list">
            {filteredChunks.length === 0 && (
              <div className="studio-empty-state">
                <p>
                  {loadingChunks
                    ? "Loading indexed passages…"
                    : versionChunks.length === 0
                    ? source.status_message || "No text passages extracted."
                    : "No passages match your search."}
                </p>
              </div>
            )}

            {filteredChunks.map((chunk) => {
              const isHighlighted = highlightedEvidenceId === chunk.evidence_id;
              const ytJump =
                isYoutube && source.origin_url && chunk.timestamp_start
                  ? youtubeTimestampUrl(source.origin_url, chunk.timestamp_start)
                  : null;

              return (
                <div
                  key={chunk.id}
                  ref={isHighlighted ? highlightedRef : null}
                  className={`source-passage-card ${isHighlighted ? "is-highlighted" : ""}`}
                >
                  <div className="source-passage-meta">
                    <code>{chunk.evidence_id}</code>
                    {chunk.page_number && <span>Page {chunk.page_number}</span>}
                    {chunk.section_heading && <span>{chunk.section_heading}</span>}
                    <ReadAloudBar text={chunk.content} label="Listen" resetKey={chunk.id} />
                    {chunk.timestamp_start && (
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => setEmbedTimestamp(chunk.timestamp_start)}
                      >
                        <Play size={12} /> {chunk.timestamp_start}
                      </button>
                    )}
                    {ytJump && (
                      <a
                        href={ytJump}
                        target="_blank"
                        rel="noreferrer"
                        style={{
                          fontSize: "0.75rem",
                          color: "var(--accent)",
                          marginLeft: "auto",
                        }}
                      >
                        YouTube ↗
                      </a>
                    )}
                  </div>
                  <p>{chunk.content}</p>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
