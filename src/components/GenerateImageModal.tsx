"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  ImagePlus,
  Loader2,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import {
  IMAGE_STYLE_PRESETS,
  type GeneratedStudioImage,
  type ImageAspectRatio,
  type ImageStylePresetId,
} from "@/lib/image-presets";

interface GenerateImageModalProps {
  open: boolean;
  initialPrompt?: string;
  noteTitle?: string;
  noteExcerpt?: string;
  canInsertIntoNote?: boolean;
  onInsertMarkdown?: (markdownImage: string, image: GeneratedStudioImage) => void;
  onClose: () => void;
}

const ASPECT_OPTIONS: Array<{ id: ImageAspectRatio; label: string }> = [
  { id: "16:9", label: "16:9 Wide" },
  { id: "4:3", label: "4:3 Slide" },
  { id: "1:1", label: "1:1 Square" },
  { id: "3:4", label: "3:4 Poster" },
];

export default function GenerateImageModal({
  open,
  initialPrompt = "",
  noteTitle,
  noteExcerpt,
  canInsertIntoNote = false,
  onInsertMarkdown,
  onClose,
}: GenerateImageModalProps) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [style, setStyle] = useState<ImageStylePresetId>("study_diagram");
  const [aspectRatio, setAspectRatio] = useState<ImageAspectRatio>("16:9");
  const [useNoteContext, setUseNoteContext] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<GeneratedStudioImage | null>(null);
  const [recentImages, setRecentImages] = useState<GeneratedStudioImage[]>([]);

  useEffect(() => {
    if (!open) return;
    setPrompt(
      initialPrompt ||
        (noteTitle ? `Clear visual study diagram explaining ${noteTitle}` : "")
    );
    setError("");
    setResult(null);
    setUseNoteContext(Boolean(noteExcerpt && noteExcerpt.trim().length > 20));
    void fetch("/api/images", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (typeof d?.configured === "boolean") setConfigured(d.configured);
        if (Array.isArray(d?.recent)) setRecentImages(d.recent);
      })
      .catch(() => {});
  }, [open, initialPrompt, noteTitle, noteExcerpt]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !generating) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, generating, onClose]);

  if (!open) return null;

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt.trim() && !noteExcerpt?.trim()) {
      setError("Describe the diagram or illustration you want to generate.");
      return;
    }
    setGenerating(true);
    setError("");
    try {
      const res = await fetch("/api/images", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: prompt.trim(),
          noteTitle: useNoteContext ? noteTitle : undefined,
          noteExcerpt: useNoteContext ? noteExcerpt : undefined,
          style,
          aspectRatio,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "Image generation failed.");
      }
      if (data.image) {
        setResult(data.image as GeneratedStudioImage);
        setRecentImages((prev) => [data.image as GeneratedStudioImage, ...prev.slice(0, 5)]);
      }
    } catch (err) {
      setError((err as Error).message || "Could not generate image.");
    } finally {
      setGenerating(false);
    }
  }

  function handleInsert(img: GeneratedStudioImage) {
    if (!onInsertMarkdown) return;
    const safeAlt = (img.caption || noteTitle || "Studio Visual").replace(/[\[\]\n\r]/g, " ").trim();
    onInsertMarkdown(`\n\n![${safeAlt}](${img.url})\n`, img);
    onClose();
  }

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
        aria-label="Generate Visual Diagram"
      >
        <header className="studio-modal-header">
          <div>
            <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <ImagePlus size={18} style={{ color: "var(--accent)" }} />
              Generate Visual from Notes
            </h2>
            <p>
              Create study diagrams, schematics, infographics, or project visuals with{" "}
              <strong>Nano Banana 2.1</strong> (uses your saved Google AI Studio key) and save them locally.
            </p>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={onClose}
            disabled={generating}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </header>

        <div className="studio-modal-body">
          {configured === false && (
            <div className="studio-alert studio-alert-error" role="alert">
              Google AI Studio API key is not configured yet. Open{" "}
              <strong>Studio Settings → Local Models</strong> to add your{" "}
              <code>GEMINI_API_KEY</code>.
            </div>
          )}

          {error && (
            <div className="studio-alert studio-alert-error" role="alert">
              {error}
            </div>
          )}

          <form onSubmit={(e) => void handleGenerate(e)} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="visual-style-grid" role="radiogroup" aria-label="Visual style">
              {IMAGE_STYLE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`visual-style-card${style === preset.id ? " is-active" : ""}`}
                  onClick={() => setStyle(preset.id)}
                  disabled={generating}
                >
                  <strong>{preset.label}</strong>
                  <span>{preset.hint}</span>
                </button>
              ))}
            </div>

            <label>
              What should this visual illustrate?
              <textarea
                rows={3}
                placeholder="e.g. Labeled schematic of a step-up vs step-down AC transformer showing primary coils, secondary coils, voltage ratio, and current direction…"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                disabled={generating}
              />
            </label>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              {noteExcerpt && noteExcerpt.trim().length > 20 ? (
                <label className="checkbox-row" style={{ margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={useNoteContext}
                    onChange={(e) => setUseNoteContext(e.target.checked)}
                    disabled={generating}
                  />
                  <span>
                    Ground visual in {noteTitle ? `"${noteTitle}"` : "current note / explanation"}
                  </span>
                </label>
              ) : (
                <span />
              )}

              <div className="studio-tab-pills" role="group" aria-label="Aspect ratio">
                {ASPECT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={aspectRatio === opt.id ? "is-active" : ""}
                    onClick={() => setAspectRatio(opt.id)}
                    disabled={generating}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="studio-modal-footer">
              <button type="button" className="btn-ghost" onClick={onClose} disabled={generating}>
                Close
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={generating || configured === false}
              >
                {generating ? (
                  <>
                    <Loader2 size={14} className="llc-spin" /> Generating visual…
                  </>
                ) : (
                  <>
                    <Sparkles size={14} /> Generate Image
                  </>
                )}
              </button>
            </div>
          </form>

          {result && (
            <div className="visual-preview-card">
              <div className="visual-preview-head">
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <CheckCircle2 size={14} style={{ color: "var(--green)" }} />
                  <strong>Generated Visual Ready</strong>
                </span>
                <div style={{ display: "flex", gap: 6 }}>
                  {canInsertIntoNote && onInsertMarkdown && (
                    <button
                      type="button"
                      className="btn-primary btn-sm"
                      onClick={() => handleInsert(result)}
                    >
                      <Plus size={13} /> Insert into Note
                    </button>
                  )}
                  <a
                    href={result.url}
                    download={`${result.id}.png`}
                    className="btn-ghost btn-sm"
                    style={{ textDecoration: "none" }}
                  >
                    <Download size={13} /> Download PNG
                  </a>
                </div>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={result.url} alt={result.caption} className="visual-preview-img" />
            </div>
          )}

          {recentImages.length > 0 && !result && (
            <div className="visual-recent-section">
              <div className="visual-recent-title">Recent Studio Visuals</div>
              <div className="visual-recent-grid">
                {recentImages.slice(0, 4).map((img) => (
                  <div key={img.id} className="visual-recent-item">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={img.url} alt={img.caption} />
                    <div className="visual-recent-actions">
                      <span title={img.caption}>{img.caption}</span>
                      {canInsertIntoNote && onInsertMarkdown && (
                        <button
                          type="button"
                          className="btn-ghost btn-sm"
                          onClick={() => handleInsert(img)}
                        >
                          <Plus size={12} /> Insert
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
