"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  BookmarkPlus,
  CheckCircle2,
  Download,
  FileText,
  Headphones,
  Loader2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  AUDIO_OVERVIEW_LENGTHS,
  AUDIO_OVERVIEW_STYLES,
  PODCAST_HOST_VOICES,
  type AudioOverviewLengthId,
  type AudioOverviewStyleId,
  type SavedAudioOverview,
} from "@/lib/audio-overview-presets";

interface AudioOverviewModalProps {
  open: boolean;
  notebookId: string;
  notebookName: string;
  selectedSourceIds: string[];
  bookCountInNotebook: number;
  noteCountInNotebook: number;
  allWorkspaceBooksCount: number;
  allWorkspaceNotesCount: number;
  onClose: () => void;
  onSavedTranscriptNote?: (noteId: string, noteTitle: string) => void;
}

const SPEED_CHOICES = [0.85, 1, 1.15, 1.25, 1.5, 1.75, 2];

function fmtTime(sec: number): string {
  const safe = Number.isFinite(sec) && sec >= 0 ? Math.floor(sec) : 0;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function AudioOverviewModal({
  open,
  notebookId,
  notebookName,
  selectedSourceIds,
  bookCountInNotebook,
  noteCountInNotebook,
  allWorkspaceBooksCount,
  allWorkspaceNotesCount,
  onClose,
  onSavedTranscriptNote,
}: AudioOverviewModalProps) {
  const [tab, setTab] = useState<"create" | "library">("create");
  const [cloudConfigured, setCloudConfigured] = useState(true);
  const [overviews, setOverviews] = useState<SavedAudioOverview[]>([]);
  const [loadingList, setLoadingList] = useState(false);

  // Generation controls
  const [scopeMode, setScopeMode] = useState<"notebook" | "all_library">("notebook");
  const [style, setStyle] = useState<AudioOverviewStyleId>("deep_dive");
  const [length, setLength] = useState<AudioOverviewLengthId>("standard");
  const [focusPrompt, setFocusPrompt] = useState("");
  const [hostAName, setHostAName] = useState("Alex");
  const [hostAVoice, setHostAVoice] = useState("Fola");
  const [hostBName, setHostBName] = useState("Jordan");
  const [hostBVoice, setHostBVoice] = useState("Puck");
  const [ttsModel, setTtsModel] = useState<"gemini-3.8-flash-tts" | "gemini-3.8-flash-lite-tts">(
    "gemini-3.8-flash-tts"
  );

  const [generating, setGenerating] = useState(false);
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  // Active podcast player state
  const [activeOverview, setActiveOverview] = useState<SavedAudioOverview | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [showScript, setShowScript] = useState(true);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setError("");
    setStatusMsg("");
    setLoadingList(true);
    void fetch("/api/audio-overview")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setCloudConfigured(Boolean(d.cloudConfigured));
        const list = Array.isArray(d.overviews) ? (d.overviews as SavedAudioOverview[]) : [];
        setOverviews(list);
        if (list.length > 0 && !activeOverview) {
          setActiveOverview(list[0]);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingList(false));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = playbackRate;
    audio.preservesPitch = true;
  }, [playbackRate, activeOverview?.id]);

  // Pause audio cleanly if modal closes
  useEffect(() => {
    if (!open && audioRef.current) {
      audioRef.current.pause();
      setPlaying(false);
    }
  }, [open]);

  if (!open) return null;

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setGenerating(true);
    setError("");
    setStatusMsg("Drafting 2-host script with local Qwen & synthesizing studio dialogue…");
    try {
      const res = await fetch("/api/audio-overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "generate",
          notebookId,
          notebookName,
          scopeMode,
          selectedSourceIds: scopeMode === "notebook" ? selectedSourceIds : undefined,
          style,
          length,
          focusPrompt: focusPrompt.trim() || undefined,
          hostAName: hostAName.trim() || "Alex",
          hostAVoice,
          hostBName: hostBName.trim() || "Jordan",
          hostBVoice,
          ttsModel,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Could not generate audio overview.");
      }
      const created = data.overview as SavedAudioOverview;
      setOverviews((prev) => [created, ...prev.filter((o) => o.id !== created.id)]);
      setActiveOverview(created);
      setCurrentTime(0);
      setDuration(created.durationSec || 0);
      setTab("library");
      setFocusPrompt("");
      setStatusMsg(
        `Audio Overview ready (${fmtTime(created.durationSec)} · ${created.turns.length} exchanges)!`
      );
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.currentTime = 0;
          void audioRef.current.play().catch(() => {});
        }
      }, 120);
    } catch (err) {
      setError((err as Error).message);
      setStatusMsg("");
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveScriptNote(overview: SavedAudioOverview) {
    setSavingNoteId(overview.id);
    setError("");
    try {
      const res = await fetch("/api/audio-overview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_transcript_note",
          overviewId: overview.id,
          notebookId,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not save transcript note.");
      setStatusMsg(`Saved transcript to Notes as "${data.noteTitle}".`);
      onSavedTranscriptNote?.(data.noteId, data.noteTitle);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingNoteId(null);
    }
  }

  async function handleDelete(overviewId: string) {
    await fetch(`/api/audio-overview?id=${encodeURIComponent(overviewId)}`, {
      method: "DELETE",
    });
    setOverviews((prev) => {
      const remaining = prev.filter((o) => o.id !== overviewId);
      if (activeOverview?.id === overviewId) {
        setActiveOverview(remaining[0] || null);
        setPlaying(false);
      }
      return remaining;
    });
  }

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }

  function skipBy(delta: number) {
    const audio = audioRef.current;
    if (!audio) return;
    const total = audio.duration || duration || 0;
    audio.currentTime = Math.max(0, Math.min(total, audio.currentTime + delta));
    setCurrentTime(audio.currentTime);
  }

  // Estimate which turn is currently playing proportionally by character count
  const activeTurnIndex = (() => {
    if (!activeOverview || !playing || duration <= 0 || activeOverview.turns.length === 0) return -1;
    const totalChars = activeOverview.turns.reduce((acc, t) => acc + t.text.length, 0) || 1;
    const ratio = Math.min(0.999, Math.max(0, currentTime / duration));
    let running = 0;
    for (let i = 0; i < activeOverview.turns.length; i++) {
      running += activeOverview.turns[i].text.length / totalChars;
      if (ratio <= running) return i;
    }
    return activeOverview.turns.length - 1;
  })();

  return (
    <div
      className="studio-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !generating) onClose();
      }}
    >
      <section
        className="studio-modal studio-modal-lg"
        role="dialog"
        aria-modal="true"
        aria-label="Audio Overview Podcast Studio"
      >
        <header className="studio-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div className="audio-overview-icon-badge">
              <Radio size={18} />
            </div>
            <div>
              <h2>Audio Overview Studio</h2>
              <p>
                Turn your Books &amp; live Notes into a NotebookLM-style 2-host audio podcast
                {cloudConfigured
                  ? " · Gemini 3.8 Multi-Speaker TTS"
                  : " · Offline Local QwenTTS"}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={onClose}
            disabled={generating}
            aria-label="Close Audio Overview Studio"
          >
            <X size={18} />
          </button>
        </header>

        <div className="studio-tab-pills" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "create"}
            className={tab === "create" ? "is-active" : ""}
            onClick={() => setTab("create")}
            disabled={generating}
          >
            <Sparkles size={14} /> New 2-Host Briefing
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "library"}
            className={tab === "library" ? "is-active" : ""}
            onClick={() => setTab("library")}
            disabled={generating}
          >
            <Headphones size={14} /> Saved Overviews ({overviews.length})
          </button>
        </div>

        {error && (
          <div className="studio-alert studio-alert-error" role="alert">
            {error}
          </div>
        )}
        {statusMsg && (
          <div className="studio-alert studio-alert-ok" role="status">
            {generating ? <Loader2 size={14} className="llc-spin" /> : <CheckCircle2 size={14} />}{" "}
            {statusMsg}
          </div>
        )}

        {tab === "create" && (
          <form className="studio-modal-body" onSubmit={(e) => void handleGenerate(e)}>
            {/* Scope Picker */}
            <div>
              <div className="audio-overview-section-label">Knowledge Scope</div>
              <div className="audio-overview-scope-row">
                <button
                  type="button"
                  className={`audio-overview-chip ${scopeMode === "notebook" ? "is-active" : ""}`}
                  onClick={() => setScopeMode("notebook")}
                  disabled={generating}
                >
                  <strong>{notebookName}</strong>
                  <span>
                    {bookCountInNotebook} book{bookCountInNotebook === 1 ? "" : "s"} ·{" "}
                    {noteCountInNotebook} note{noteCountInNotebook === 1 ? "" : "s"}
                  </span>
                </button>
                <button
                  type="button"
                  className={`audio-overview-chip ${scopeMode === "all_library" ? "is-active" : ""}`}
                  onClick={() => setScopeMode("all_library")}
                  disabled={generating}
                >
                  <strong>All Books &amp; Notes</strong>
                  <span>
                    {allWorkspaceBooksCount} books · {allWorkspaceNotesCount} notes across Studio
                  </span>
                </button>
              </div>
            </div>

            {/* Style Picker */}
            <div>
              <div className="audio-overview-section-label">Episode Format</div>
              <div className="audio-overview-style-grid">
                {AUDIO_OVERVIEW_STYLES.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`audio-overview-style-card ${style === preset.id ? "is-active" : ""}`}
                    onClick={() => setStyle(preset.id)}
                    disabled={generating}
                  >
                    <strong>{preset.label}</strong>
                    <span>{preset.tagline}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Optional Focus Topic */}
            <label>
              Focus angle or question (optional)
              <input
                type="text"
                placeholder="e.g. Compare AC inductive vs capacitive reactance, or walk through our Q3 launch blockers…"
                value={focusPrompt}
                onChange={(e) => setFocusPrompt(e.target.value)}
                disabled={generating}
              />
            </label>

            {/* Length + Host Voices */}
            <div className="audio-overview-controls-grid">
              <label>
                Target Length
                <select
                  value={length}
                  onChange={(e) => setLength(e.target.value as AudioOverviewLengthId)}
                  disabled={generating}
                >
                  {AUDIO_OVERVIEW_LENGTHS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>

              {cloudConfigured && (
                <label>
                  Voice Engine
                  <select
                    value={ttsModel}
                    onChange={(e) =>
                      setTtsModel(
                        e.target.value as "gemini-3.8-flash-tts" | "gemini-3.8-flash-lite-tts"
                      )
                    }
                    disabled={generating}
                  >
                    <option value="gemini-3.8-flash-tts">Gemini 3.8 Flash TTS (Expressive)</option>
                    <option value="gemini-3.8-flash-lite-tts">
                      Gemini 3.8 Flash-Lite TTS (Faster / Lower Cost)
                    </option>
                  </select>
                </label>
              )}
            </div>

            {cloudConfigured && (
              <div className="audio-overview-hosts-grid">
                <div className="audio-overview-host-box">
                  <div className="audio-overview-section-label">Host 1</div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      aria-label="Host 1 name"
                      value={hostAName}
                      onChange={(e) => setHostAName(e.target.value)}
                      disabled={generating}
                      style={{ width: 96 }}
                    />
                    <select
                      aria-label="Host 1 voice"
                      value={hostAVoice}
                      onChange={(e) => setHostAVoice(e.target.value)}
                      disabled={generating}
                      style={{ flex: 1 }}
                    >
                      {PODCAST_HOST_VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label} ({v.vibe})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="audio-overview-host-box">
                  <div className="audio-overview-section-label">Host 2</div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      aria-label="Host 2 name"
                      value={hostBName}
                      onChange={(e) => setHostBName(e.target.value)}
                      disabled={generating}
                      style={{ width: 96 }}
                    />
                    <select
                      aria-label="Host 2 voice"
                      value={hostBVoice}
                      onChange={(e) => setHostBVoice(e.target.value)}
                      disabled={generating}
                      style={{ flex: 1 }}
                    >
                      {PODCAST_HOST_VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label} ({v.vibe})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            <div className="studio-modal-footer">
              <button
                type="button"
                className="btn-ghost"
                onClick={onClose}
                disabled={generating}
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={generating}>
                {generating ? (
                  <>
                    <Loader2 size={14} className="llc-spin" /> Generating Audio Overview…
                  </>
                ) : (
                  <>
                    <Radio size={14} /> Generate 2-Host Audio Overview
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        {tab === "library" && (
          <div className="studio-modal-body">
            {loadingList ? (
              <div className="studio-empty-state" style={{ padding: 28 }}>
                <Loader2 size={22} className="llc-spin" />
                <p>Loading saved overviews…</p>
              </div>
            ) : overviews.length === 0 ? (
              <div className="studio-empty-state" style={{ padding: 28 }}>
                <Radio size={26} />
                <h3>No Audio Overviews yet</h3>
                <p>
                  Generate your first 2-host notebook briefing to listen offline while walking,
                  commuting, or reviewing notes.
                </p>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => setTab("create")}
                >
                  <Sparkles size={13} /> Create First Overview
                </button>
              </div>
            ) : (
              <>
                {activeOverview && (
                  <div className="podcast-player-card">
                    <audio
                      ref={audioRef}
                      key={activeOverview.id}
                      src={activeOverview.audioUrl}
                      preload="metadata"
                      onLoadedMetadata={(e) => {
                        const dur = e.currentTarget.duration;
                        if (Number.isFinite(dur) && dur > 0) setDuration(dur);
                      }}
                      onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                      onPlay={() => setPlaying(true)}
                      onPause={() => setPlaying(false)}
                      onEnded={() => setPlaying(false)}
                    />

                    <div className="podcast-player-head">
                      <div>
                        <div className="podcast-player-title">{activeOverview.title}</div>
                        <div className="podcast-player-meta">
                          {activeOverview.hostAName} ({activeOverview.hostAVoice}) &amp;{" "}
                          {activeOverview.hostBName} ({activeOverview.hostBVoice}) ·{" "}
                          {activeOverview.notebookName} · {fmtTime(duration || activeOverview.durationSec)}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          disabled={savingNoteId === activeOverview.id}
                          onClick={() => void handleSaveScriptNote(activeOverview)}
                          title="Save podcast transcript as a Note"
                        >
                          <BookmarkPlus size={13} />{" "}
                          {savingNoteId === activeOverview.id ? "Saving…" : "Save Script Note"}
                        </button>
                        <a
                          href={`${activeOverview.audioUrl}&download=1`}
                          className="btn-ghost btn-sm"
                          style={{ textDecoration: "none", color: "var(--text)" }}
                          title="Download WAV file"
                        >
                          <Download size={13} /> WAV
                        </a>
                      </div>
                    </div>

                    <div className="podcast-player-controls">
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => skipBy(-15)}
                        title="Back 15 seconds"
                      >
                        <RotateCcw size={14} /> 15s
                      </button>
                      <button
                        type="button"
                        className="btn-primary podcast-play-btn"
                        onClick={togglePlay}
                        aria-label={playing ? "Pause audio overview" : "Play audio overview"}
                      >
                        {playing ? <Pause size={16} /> : <Play size={16} />}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => skipBy(15)}
                        title="Forward 15 seconds"
                      >
                        15s <RotateCw size={14} />
                      </button>

                      <div className="podcast-scrubber-wrap">
                        <span>{fmtTime(currentTime)}</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(1, duration || activeOverview.durationSec || 1)}
                          step={0.25}
                          value={Math.min(
                            currentTime,
                            Math.max(1, duration || activeOverview.durationSec || 1)
                          )}
                          onChange={(e) => {
                            const next = Number(e.target.value);
                            if (audioRef.current) audioRef.current.currentTime = next;
                            setCurrentTime(next);
                          }}
                          aria-label="Audio timeline"
                        />
                        <span>{fmtTime(duration || activeOverview.durationSec)}</span>
                      </div>

                      <select
                        className="select-sm"
                        aria-label="Playback speed"
                        value={playbackRate}
                        onChange={(e) => setPlaybackRate(Number(e.target.value))}
                      >
                        {SPEED_CHOICES.map((s) => (
                          <option key={s} value={s}>
                            {s}x
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="podcast-script-toggle">
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        onClick={() => setShowScript((v) => !v)}
                      >
                        <FileText size={13} /> {showScript ? "Hide" : "Show"} Dialogue Transcript (
                        {activeOverview.turns.length} turns)
                      </button>
                      {activeOverview.sourcesUsed.length > 0 && (
                        <span className="podcast-sources-note">
                          Grounded in: {activeOverview.sourcesUsed.slice(0, 4).join(", ")}
                          {activeOverview.sourcesUsed.length > 4
                            ? ` +${activeOverview.sourcesUsed.length - 4} more`
                            : ""}
                        </span>
                      )}
                    </div>

                    {showScript && (
                      <div className="podcast-transcript-scroll">
                        {activeOverview.turns.map((turn, idx) => (
                          <div
                            key={`${activeOverview.id}-${idx}`}
                            className={`podcast-turn ${idx === activeTurnIndex ? "is-speaking" : ""}`}
                          >
                            <span
                              className={`podcast-turn-speaker ${
                                turn.speaker === activeOverview.hostAName ? "is-host-a" : "is-host-b"
                              }`}
                            >
                              {turn.speaker}
                            </span>
                            <p>{turn.text}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {overviews.length > 1 && (
                  <div className="podcast-history-list">
                    <div className="audio-overview-section-label">Episode Library</div>
                    {overviews.map((item) => (
                      <div
                        key={item.id}
                        className={`podcast-history-row ${
                          activeOverview?.id === item.id ? "is-active" : ""
                        }`}
                      >
                        <button
                          type="button"
                          className="podcast-history-select"
                          onClick={() => {
                            setActiveOverview(item);
                            setCurrentTime(0);
                            setDuration(item.durationSec || 0);
                            setPlaying(false);
                          }}
                        >
                          <strong>{item.title}</strong>
                          <span>
                            {item.notebookName} · {fmtTime(item.durationSec)} ·{" "}
                            {new Date(item.createdAt).toLocaleDateString()}
                          </span>
                        </button>
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          style={{ color: "var(--muted)" }}
                          onClick={() => void handleDelete(item.id)}
                          aria-label={`Delete ${item.title}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
