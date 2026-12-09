"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Cloud,
  Cpu,
  FileAudio,
  FileText,
  Loader2,
  Mic,
  Pause,
  Play,
  Sparkles,
  Square,
  Upload,
  X,
} from "lucide-react";
import { formatRecordingDuration, InHouseAudioRecorder } from "@/lib/audio-recorder";

type AudioEngineChoice = "cloud" | "local";
type NoteTemplateChoice = "actionable_project" | "meeting_summary" | "lecture_study";

export interface TranscriptionCompletedPayload {
  transcriptNoteId: string;
  transcriptNoteTitle: string;
  noteId: string;
  noteTitle: string;
  hasSummaryNote: boolean;
  durationSec: number | null;
  segmentCount: number;
  speakerCount?: number;
  engineUsed?: string;
  summaryError?: string | null;
}

interface MeetingTranscribeManagerProps {
  modalOpen: boolean;
  notebookId: string;
  notebookName: string;
  activeNoteTitle?: string;
  activeNoteMarkdown?: string;
  onCloseModal: () => void;
  onRecordingStarted?: () => void;
  onCompleted: (result: TranscriptionCompletedPayload) => Promise<void> | void;
  onOpenNote: (noteId: string) => void;
  onStateChange?: (state: { recording: boolean; paused: boolean; transcribing: boolean }) => void;
}

type DockState = "idle" | "recording" | "paused" | "transcribing" | "done" | "error";

function defaultMeetingTitle(): string {
  const stamp = new Date().toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Meeting — ${stamp}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function MeetingTranscribeManager({
  modalOpen,
  notebookId,
  notebookName,
  activeNoteTitle,
  activeNoteMarkdown,
  onCloseModal,
  onRecordingStarted,
  onCompleted,
  onOpenNote,
  onStateChange,
}: MeetingTranscribeManagerProps) {
  const [tab, setTab] = useState<"record" | "upload">("upload");
  const [meetingTitle, setMeetingTitle] = useState("");
  const [includeLiveNotes, setIncludeLiveNotes] = useState(true);
  const [generateSummary, setGenerateSummary] = useState(true);
  const [audioEngine, setAudioEngine] = useState<AudioEngineChoice>("cloud");
  const [cloudAvailable, setCloudAvailable] = useState<boolean>(true);
  const [diarizeSpeakers, setDiarizeSpeakers] = useState(true);
  const [noteTemplate, setNoteTemplate] = useState<NoteTemplateChoice>("actionable_project");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [modalError, setModalError] = useState("");

  const [dockState, setDockState] = useState<DockState>("idle");
  const [dockTitle, setDockTitle] = useState("");
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [statusMessage, setStatusMessage] = useState("");
  const [dockError, setDockError] = useState("");
  const [lastResult, setLastResult] = useState<TranscriptionCompletedPayload | null>(null);

  const recorderRef = useRef<InHouseAudioRecorder | null>(null);
  const activeNotesRef = useRef<string>(activeNoteMarkdown || "");
  const includeLiveNotesRef = useRef<boolean>(includeLiveNotes);
  const generateSummaryRef = useRef<boolean>(generateSummary);
  const audioEngineRef = useRef<AudioEngineChoice>(audioEngine);
  const diarizeRef = useRef<boolean>(diarizeSpeakers);
  const noteTemplateRef = useRef<NoteTemplateChoice>(noteTemplate);
  const notebookIdRef = useRef<string>(notebookId);

  activeNotesRef.current = activeNoteMarkdown || "";
  includeLiveNotesRef.current = includeLiveNotes;
  generateSummaryRef.current = generateSummary;
  audioEngineRef.current = audioEngine;
  diarizeRef.current = diarizeSpeakers;
  noteTemplateRef.current = noteTemplate;
  notebookIdRef.current = notebookId;

  useEffect(() => {
    if (!modalOpen) return;
    void fetch("/api/tts", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        const hasCloud = Boolean(d?.gemini?.configured);
        setCloudAvailable(hasCloud);
        if (!hasCloud) setAudioEngine("local");
      })
      .catch(() => {});
  }, [modalOpen]);

  useEffect(() => {
    onStateChange?.({
      recording: dockState === "recording" || dockState === "paused",
      paused: dockState === "paused",
      transcribing: dockState === "transcribing",
    });
  }, [dockState, onStateChange]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseModal();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen, onCloseModal]);

  useEffect(() => {
    return () => {
      void recorderRef.current?.cancel();
      recorderRef.current = null;
    };
  }, []);

  async function submitAudioForTranscription(params: {
    blob: Blob;
    filename: string;
    title: string;
    liveNotes?: string;
    withSummary: boolean;
    engine: AudioEngineChoice;
    diarize: boolean;
    template: NoteTemplateChoice;
  }) {
    setDockState("transcribing");
    setDockTitle(params.title);
    setDockError("");
    const engineLabel =
      params.engine === "cloud" ? "via Cloud Audio (Gemini 3.5)" : "locally on-device";
    setStatusMessage(
      params.withSummary
        ? `Transcribing audio ${engineLabel} & generating structured notes…`
        : `Transcribing audio ${engineLabel}…`
    );

    try {
      const form = new FormData();
      form.append("file", params.blob, params.filename);
      form.append("notebookId", notebookIdRef.current);
      form.append("title", params.title);
      form.append("generateSummary", params.withSummary ? "1" : "0");
      form.append("engine", params.engine);
      form.append("diarize", params.diarize ? "1" : "0");
      form.append("noteTemplate", params.template);
      if (params.liveNotes && params.liveNotes.trim()) {
        form.append("liveNotes", params.liveNotes.trim());
      }

      const res = await fetch("/api/transcribe", {
        method: "POST",
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `Transcription failed (HTTP ${res.status}).`);
      }

      const payload: TranscriptionCompletedPayload = {
        transcriptNoteId: String(data.transcriptNoteId),
        transcriptNoteTitle: String(data.transcriptNoteTitle),
        noteId: String(data.noteId),
        noteTitle: String(data.noteTitle),
        hasSummaryNote: Boolean(data.hasSummaryNote),
        durationSec: typeof data.durationSec === "number" ? data.durationSec : null,
        segmentCount: typeof data.segmentCount === "number" ? data.segmentCount : 0,
        speakerCount: typeof data.speakerCount === "number" ? data.speakerCount : 0,
        engineUsed: typeof data.engineUsed === "string" ? data.engineUsed : undefined,
        summaryError: data.summaryError ? String(data.summaryError) : null,
      };
      setLastResult(payload);
      setDockState("done");
      setStatusMessage("");
      await onCompleted(payload);
    } catch (err) {
      setDockState("error");
      setDockError((err as Error).message || "Could not transcribe audio.");
    }
  }

  async function handleStartRecording() {
    setModalError("");
    const title = meetingTitle.trim() || defaultMeetingTitle();
    try {
      const recorder = new InHouseAudioRecorder({
        onLevel: (lvl) => setMicLevel(lvl),
        onElapsed: (sec) => setElapsedSec(sec),
      });
      await recorder.start();
      recorderRef.current = recorder;
      setDockTitle(title);
      setElapsedSec(0);
      setMicLevel(0);
      setDockError("");
      setLastResult(null);
      setDockState("recording");
      setMeetingTitle("");
      onCloseModal();
      onRecordingStarted?.();
    } catch (err) {
      const msg = (err as Error).message || "Could not access microphone.";
      setModalError(
        msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("denied")
          ? "Microphone permission was denied. Allow microphone access for Local Learners Club in System Settings > Privacy & Security > Microphone."
          : msg
      );
    }
  }

  function handlePauseResume() {
    const rec = recorderRef.current;
    if (!rec) return;
    if (rec.isPaused()) {
      rec.resume();
      setDockState("recording");
    } else {
      rec.pause();
      setDockState("paused");
    }
  }

  async function handleStopAndTranscribe() {
    const rec = recorderRef.current;
    if (!rec) return;
    recorderRef.current = null;
    const title = dockTitle || defaultMeetingTitle();
    const { blob } = await rec.stop();
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48);
    await submitAudioForTranscription({
      blob,
      filename: `${slug || "meeting-recording"}.wav`,
      title,
      liveNotes: includeLiveNotesRef.current ? activeNotesRef.current : undefined,
      withSummary: generateSummaryRef.current,
      engine: audioEngineRef.current,
      diarize: diarizeRef.current,
      template: noteTemplateRef.current,
    });
  }

  async function handleCancelRecording() {
    const rec = recorderRef.current;
    recorderRef.current = null;
    if (rec) await rec.cancel();
    setDockState("idle");
    setElapsedSec(0);
    setMicLevel(0);
    setDockError("");
  }

  async function handleUploadSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!uploadFile) {
      setModalError("Choose an audio or video file to transcribe.");
      return;
    }
    setModalError("");
    const inferred = uploadFile.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
    const title = meetingTitle.trim() || inferred || defaultMeetingTitle();
    const fileToSend = uploadFile;
    const withSummary = generateSummary;
    const liveNotes = includeLiveNotes ? activeNotesRef.current : undefined;
    const chosenEngine = audioEngine;
    const chosenDiarize = diarizeSpeakers;
    const chosenTemplate = noteTemplate;

    setUploadFile(null);
    setMeetingTitle("");
    onCloseModal();

    await submitAudioForTranscription({
      blob: fileToSend,
      filename: fileToSend.name,
      title,
      liveNotes,
      withSummary,
      engine: chosenEngine,
      diarize: chosenDiarize,
      template: chosenTemplate,
    });
  }

  const levelBars = [0.45, 0.78, 1.0, 0.72, 0.4];

  return (
    <>
      {/* Non-blocking Live Recording / Processing / Completion Bar */}
      {dockState !== "idle" && (
        <div
          className={`meeting-dock is-${dockState}`}
          role="status"
          aria-live="polite"
        >
          {(dockState === "recording" || dockState === "paused") && (
            <>
              <div className="meeting-dock-left">
                <span className={`meeting-rec-dot${dockState === "paused" ? " is-paused" : ""}`} />
                <span className="meeting-dock-title">
                  {dockState === "paused" ? "Paused:" : "Recording:"} <strong>{dockTitle}</strong>
                </span>
                <span className="meeting-dock-timer">{formatRecordingDuration(elapsedSec)}</span>
                <span className="meeting-level-meter" aria-hidden="true">
                  {levelBars.map((weight, idx) => {
                    const h =
                      dockState === "paused"
                        ? 4
                        : Math.max(4, Math.min(18, Math.round(4 + micLevel * weight * 16)));
                    return <span key={idx} style={{ height: `${h}px` }} />;
                  })}
                </span>
                <span className="meeting-dock-hint hide-phone">
                  Take notes freely — full transcript + AI summary generate on stop
                </span>
              </div>
              <div className="meeting-dock-actions">
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={handlePauseResume}
                  title={dockState === "paused" ? "Resume recording" : "Pause recording"}
                >
                  {dockState === "paused" ? <Play size={13} /> : <Pause size={13} />}
                  {dockState === "paused" ? "Resume" : "Pause"}
                </button>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  onClick={() => void handleStopAndTranscribe()}
                >
                  <Square size={12} /> Stop &amp; Transcribe
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => void handleCancelRecording()}
                  title="Discard recording"
                  aria-label="Discard recording"
                >
                  <X size={14} />
                </button>
              </div>
            </>
          )}

          {dockState === "transcribing" && (
            <>
              <div className="meeting-dock-left">
                <Loader2 size={15} className="llc-spin" style={{ color: "var(--accent)" }} />
                <span className="meeting-dock-title">
                  <strong>{dockTitle}</strong> — {statusMessage}
                </span>
              </div>
            </>
          )}

          {dockState === "done" && lastResult && (
            <>
              <div className="meeting-dock-left">
                <CheckCircle2 size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
                <span className="meeting-dock-title">
                  Transcribed <strong>{lastResult.transcriptNoteTitle.replace(/ — Transcript$/, "")}</strong>
                  {lastResult.durationSec ? ` (${formatRecordingDuration(lastResult.durationSec)})` : ""}
                  {lastResult.hasSummaryNote
                    ? lastResult.summaryError
                      ? " · Saved under Notes (AI summary skipped)"
                      : " · Transcript & AI Summary saved under Notes"
                    : " · Saved under Notes"}
                </span>
              </div>
              <div className="meeting-dock-actions">
                {lastResult.hasSummaryNote && (
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    onClick={() => onOpenNote(lastResult.noteId)}
                  >
                    <Sparkles size={13} /> Open AI Summary
                  </button>
                )}
                <button
                  type="button"
                  className={lastResult.hasSummaryNote ? "btn-ghost btn-sm" : "btn-primary btn-sm"}
                  onClick={() => onOpenNote(lastResult.transcriptNoteId)}
                >
                  <FileText size={13} /> View Unaltered Transcript
                </button>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => setDockState("idle")}
                  aria-label="Dismiss transcription notice"
                >
                  <X size={14} />
                </button>
              </div>
            </>
          )}

          {dockState === "error" && (
            <>
              <div className="meeting-dock-left">
                <span className="meeting-dock-title" style={{ color: "var(--danger)" }}>
                  Transcription error: {dockError}
                </span>
              </div>
              <div className="meeting-dock-actions">
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => setDockState("idle")}
                >
                  Dismiss
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Transcribe / Record Meeting Setup Pop-up Modal */}
      {modalOpen && (
        <div
          className="studio-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onCloseModal();
          }}
        >
          <section
            className="studio-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Record & Transcribe Meeting"
          >
            <header className="studio-modal-header">
              <div>
                <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Mic size={17} style={{ color: "var(--accent)" }} />
                  Transcribe &amp; Record Meeting
                </h2>
                <p>
                  Upload or record meeting audio into <strong>{notebookName}</strong> using{" "}
                  <strong>Cloud Audio (Gemini 3.5 Transcribe)</strong> or{" "}
                  <strong>Local Whisper</strong> — saves both the verbatim transcript and actionable notes.
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost"
                onClick={onCloseModal}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </header>

            <div className="studio-tab-pills" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "upload"}
                className={tab === "upload" ? "is-active" : ""}
                onClick={() => {
                  setTab("upload");
                  setModalError("");
                }}
              >
                <Upload size={14} /> Upload Meeting Audio
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "record"}
                className={tab === "record" ? "is-active" : ""}
                onClick={() => {
                  setTab("record");
                  setModalError("");
                }}
              >
                <Mic size={14} /> Record Live Meeting
              </button>
            </div>

            {modalError && (
              <div className="studio-alert studio-alert-error" role="alert">
                {modalError}
              </div>
            )}

            {/* Shared Transcription Engine & Output Style Controls */}
            <div className="meeting-engine-grid">
              <div className="meeting-engine-block">
                <span className="meeting-field-label">Audio Engine</span>
                <div className="studio-tab-pills" role="group" aria-label="Transcription engine">
                  <button
                    type="button"
                    className={audioEngine === "cloud" ? "is-active" : ""}
                    disabled={!cloudAvailable}
                    onClick={() => setAudioEngine("cloud")}
                    title={
                      cloudAvailable
                        ? "Fast cloud transcription with Gemini 3.5 Transcribe & speaker labels"
                        : "Configure GEMINI_API_KEY in Studio Settings → Local Models to enable Cloud Audio"
                    }
                  >
                    <Cloud size={13} /> Cloud Audio (Gemini 3.5)
                  </button>
                  <button
                    type="button"
                    className={audioEngine === "local" ? "is-active" : ""}
                    onClick={() => setAudioEngine("local")}
                    title="100% offline transcription via local MLX Whisper"
                  >
                    <Cpu size={13} /> Local Whisper
                  </button>
                </div>
              </div>

              <label className="meeting-engine-block">
                <span className="meeting-field-label">Note Format</span>
                <select
                  value={noteTemplate}
                  onChange={(e) => setNoteTemplate(e.target.value as NoteTemplateChoice)}
                  aria-label="Generated note style"
                >
                  <option value="actionable_project">
                    Actionable Project Notes (Decisions, Owners, Checkboxes, Blockers)
                  </option>
                  <option value="meeting_summary">Standard Meeting Summary</option>
                  <option value="lecture_study">Study / Lecture Notes (Formulas &amp; Review)</option>
                </select>
              </label>
            </div>

            {tab === "record" && (
              <div className="studio-modal-body">
                {dockState === "recording" || dockState === "paused" ? (
                  <p className="studio-hint">
                    A meeting recording (<strong>{dockTitle}</strong>) is already in progress. Use the
                    live recording bar at the top of your workspace to pause or stop &amp; transcribe.
                  </p>
                ) : (
                  <>
                    <label>
                      Meeting Title (optional)
                      <input
                        placeholder={`e.g. Client Kickoff, Project Sync (${defaultMeetingTitle()})`}
                        value={meetingTitle}
                        onChange={(e) => setMeetingTitle(e.target.value)}
                      />
                    </label>

                    <div className="meeting-options-box">
                      {audioEngine === "cloud" && (
                        <label className="meeting-check-row">
                          <input
                            type="checkbox"
                            checked={diarizeSpeakers}
                            onChange={(e) => setDiarizeSpeakers(e.target.checked)}
                          />
                          <span>
                            <strong>Identify speakers</strong> (Speaker 1, Speaker 2…) with timestamps
                          </span>
                        </label>
                      )}
                      <label className="meeting-check-row">
                        <input
                          type="checkbox"
                          checked={generateSummary}
                          onChange={(e) => setGenerateSummary(e.target.checked)}
                        />
                        <span>
                          <strong>Generate actionable notes page</strong> automatically alongside
                          the unaltered transcript (both immediately searchable by Qwen!)
                        </span>
                      </label>
                      {generateSummary && (
                        <label className="meeting-check-row">
                          <input
                            type="checkbox"
                            checked={includeLiveNotes}
                            onChange={(e) => setIncludeLiveNotes(e.target.checked)}
                          />
                          <span>
                            Include my live notes
                            {activeNoteTitle ? ` ("${activeNoteTitle}")` : ""} as extra context
                          </span>
                        </label>
                      )}
                    </div>

                    <p className="studio-hint">
                      When you click Start, this pop-up closes into a compact top bar so you can
                      keep taking notes while the meeting records.
                    </p>

                    <div className="studio-modal-footer">
                      <button type="button" className="btn-ghost" onClick={onCloseModal}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={dockState === "transcribing"}
                        onClick={() => void handleStartRecording()}
                      >
                        <Mic size={14} /> Start Recording &amp; Take Notes
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {tab === "upload" && (
              <form className="studio-modal-body" onSubmit={(e) => void handleUploadSubmit(e)}>
                <label>
                  Audio or Video Recording (.m4a, .mp3, .wav, .mp4, .mov, .webm, .ogg, .flac)
                  <label className="meeting-file-drop">
                    <FileAudio size={18} style={{ color: "var(--accent)" }} />
                    <span>
                      {uploadFile
                        ? `${uploadFile.name} (${formatBytes(uploadFile.size)})`
                        : "Choose an audio or video file from your Mac…"}
                    </span>
                    <input
                      type="file"
                      accept="audio/*,video/mp4,video/quicktime,.wav,.m4a,.mp3,.mp4,.mov,.webm,.ogg,.flac,.aac,.caf"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        setUploadFile(f);
                        if (f && !meetingTitle.trim()) {
                          setMeetingTitle(
                            f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim()
                          );
                        }
                      }}
                    />
                  </label>
                </label>

                <label>
                  Meeting / Project Title (optional)
                  <input
                    placeholder="Defaults to filename"
                    value={meetingTitle}
                    onChange={(e) => setMeetingTitle(e.target.value)}
                  />
                </label>

                <div className="meeting-options-box">
                  {audioEngine === "cloud" && (
                    <label className="meeting-check-row">
                      <input
                        type="checkbox"
                        checked={diarizeSpeakers}
                        onChange={(e) => setDiarizeSpeakers(e.target.checked)}
                      />
                      <span>
                        <strong>Identify speakers</strong> (Speaker 1, Speaker 2…) — best for
                        multi-person meetings up to 30 min
                      </span>
                    </label>
                  )}
                  <label className="meeting-check-row">
                    <input
                      type="checkbox"
                      checked={generateSummary}
                      onChange={(e) => setGenerateSummary(e.target.checked)}
                    />
                    <span>
                      <strong>Generate actionable notes page</strong> alongside the unaltered full
                      transcript (both live-indexed for Qwen)
                    </span>
                  </label>
                </div>

                <div className="studio-modal-footer">
                  <button type="button" className="btn-ghost" onClick={onCloseModal}>
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={!uploadFile || dockState === "transcribing"}
                  >
                    <Sparkles size={14} /> Transcribe &amp; Generate Notes
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}
    </>
  );
}
