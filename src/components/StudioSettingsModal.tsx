"use client";

import React, { useEffect, useState } from "react";
import {
  Archive,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Database,
  Download,
  Folder,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Sparkles,
  Upload,
  User,
  X,
} from "lucide-react";
import { emptyProfile, type PersonalizationProfile } from "@/types/personalization";

interface DesktopEntry {
  name: string;
  fullPath: string;
  friendlyPath: string;
  kind: "directory" | "source_file" | "database_file";
  extension: string;
  sizeBytes: number;
  modifiedAt: string;
}

interface StudioSettingsModalProps {
  open: boolean;
  initialTab?: "database" | "gemma" | "profile";
  mobileAccessUrl?: string | null;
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
  personalization?: PersonalizationProfile;
  onClose: () => void;
  onChanged: (notice?: string) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function StudioSettingsModal({
  open,
  initialTab = "database",
  mobileAccessUrl,
  dbConnection,
  gemma,
  personalization,
  onClose,
  onChanged,
}: StudioSettingsModalProps) {
  const [tab, setTab] = useState<"database" | "gemma" | "profile">(initialTab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [copiedLan, setCopiedLan] = useState(false);

  // Database connection state
  const [desktopDbs, setDesktopDbs] = useState<DesktopEntry[]>([]);
  const [archivedDbs, setArchivedDbs] = useState<DesktopEntry[]>([]);
  const [customDbPath, setCustomDbPath] = useState("");
  const [newDesktopDbName, setNewDesktopDbName] = useState("");

  // Local AI state
  const [ollamaUrl, setOllamaUrl] = useState(gemma.baseUrl);
  const activeLocalModel = "qwen4:latest";

  // Google AI Studio (Gemini 3.8 TTS) state
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [geminiModel, setGeminiModel] = useState("gemini-3.8-flash-lite-tts");
  const [geminiStatus, setGeminiStatus] = useState<{
    configured: boolean;
    source: "saved" | "env" | "none";
    maskedKey: string | null;
    lastTestStatus: string;
    lastTestMessage: string | null;
  } | null>(null);
  const [geminiBusy, setGeminiBusy] = useState(false);

  // Learner profile state
  const [profile, setProfile] = useState<PersonalizationProfile>(
    personalization || emptyProfile()
  );

  async function loadGeminiTtsStatus() {
    try {
      const res = await fetch("/api/tts", { cache: "no-store" });
      const data = await res.json();
      if (res.ok && data.gemini) {
        setGeminiStatus({
          configured: Boolean(data.gemini.configured),
          source: data.gemini.source || "none",
          maskedKey: data.gemini.maskedKey || null,
          lastTestStatus: data.gemini.lastTestStatus || "unverified",
          lastTestMessage: data.gemini.lastTestMessage || null,
        });
        if (data.gemini.model) setGeminiModel(String(data.gemini.model));
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setOllamaUrl(gemma.baseUrl);
      setProfile(personalization || emptyProfile());
      setGeminiApiKey("");
      setError("");
      setSuccess("");
      void loadAvailableDatabases();
      void loadGeminiTtsStatus();
    }
  }, [open, initialTab, gemma.baseUrl]);

  async function loadAvailableDatabases() {
    try {
      const res = await fetch("/api/desktop");
      const data = await res.json();
      if (res.ok) {
        setDesktopDbs(
          (data.entries || []).filter((e: DesktopEntry) => e.kind === "database_file")
        );
        setArchivedDbs(data.archivedDatabases || []);
      }
    } catch {
      // ignore
    }
  }

  if (!open) return null;

  async function handleConnectDatabase(targetPath: string | null) {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/desktop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "connect_database",
          dbPath: targetPath,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not connect database.");
      setCustomDbPath("");
      setNewDesktopDbName("");
      setSuccess(data.message);
      await loadAvailableDatabases();
      await onChanged(data.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveGemma(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_gemma",
          baseUrl: ollamaUrl,
          defaultModel: activeLocalModel,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not update local AI settings.");
      setSuccess(data.message || `Updated local ${activeLocalModel} configuration.`);
      await onChanged(data.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...profile,
          allowCloud: false,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not save profile.");
      setProfile(data.profile);
      setSuccess(`Learner context saved locally for ${activeLocalModel}.`);
      await onChanged("Saved learner context.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleExportBundle() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "export_workspace_bundle" }),
      });
      const data = await res.json();
      if (!res.ok || !data.bundle) throw new Error(data.error || "Export failed.");
      const blob = new Blob([JSON.stringify(data.bundle, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `llc_studio_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSuccess("Exported portable JSON backup.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleImportBundle(file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const parsed = JSON.parse(await file.text());
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "import_workspace_bundle", bundle: parsed }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Import failed.");
      setSuccess(`Imported ${data.importedSpaces} notebooks and ${data.importedSources} sources.`);
      await onChanged("Imported workspace backup.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="studio-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <section className="studio-modal studio-modal-lg" role="dialog" aria-modal="true" aria-label="Studio settings">
        <header className="studio-modal-header">
          <div>
            <h2>Studio Settings</h2>
            <p>100% local storage & local AI inference—no cloud accounts or API keys.</p>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy} aria-label="Close">
            <X size={18} />
          </button>
        </header>

        <div className="studio-tab-pills" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "database"}
            className={tab === "database" ? "is-active" : ""}
            onClick={() => {
              setError("");
              setSuccess("");
              setTab("database");
            }}
          >
            <HardDrive size={15} /> Desktop & Database File
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "gemma"}
            className={tab === "gemma" ? "is-active" : ""}
            onClick={() => {
              setError("");
              setSuccess("");
              setTab("gemma");
            }}
          >
            <Cpu size={15} /> Local Models
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "profile"}
            className={tab === "profile" ? "is-active" : ""}
            onClick={() => {
              setError("");
              setSuccess("");
              setTab("profile");
            }}
          >
            <User size={15} /> Learner Bio
          </button>
        </div>

        {error && (
          <div className="studio-alert studio-alert-error" role="alert">
            {error}
          </div>
        )}
        {success && (
          <div className="studio-alert studio-alert-ok" role="status">
            <CheckCircle2 size={14} /> {success}
          </div>
        )}

        {tab === "database" && (
          <div className="studio-modal-body">
            <div className="card" style={{ margin: 0 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: "0.74rem", textTransform: "uppercase", color: "var(--muted)", fontWeight: 600 }}>
                    Connected Database File
                  </div>
                  <code style={{ fontSize: "0.88rem", color: "var(--accent)" }}>
                    {dbConnection.friendlyPath}
                  </code>
                </div>
                {!dbConnection.isDefault && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => void handleConnectDatabase(null)}
                  >
                    <RotateCcw size={13} /> Default Studio DB
                  </button>
                )}
              </div>
            </div>

            {mobileAccessUrl && (
              <div className="studio-mobile-access-row">
                <Smartphone size={14} style={{ color: "var(--accent)", flexShrink: 0 }} />
                <span style={{ fontSize: "0.78rem", color: "var(--muted)", flexShrink: 0 }}>
                  Mobile (same Wi-Fi):
                </span>
                <code style={{ fontSize: "0.8rem", fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
                  {mobileAccessUrl}
                </code>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(mobileAccessUrl);
                    setCopiedLan(true);
                    setTimeout(() => setCopiedLan(false), 1800);
                  }}
                >
                  {copiedLan ? <Check size={13} /> : <Copy size={13} />}
                  {copiedLan ? "Copied" : "Copy"}
                </button>
              </div>
            )}

            {/* Existing .sqlite files detected on ~/Desktop */}
            {desktopDbs.length > 0 && (
              <div className="desktop-browser-box">
                <div className="desktop-browser-bar">
                  <strong>Database files on ~/Desktop</strong>
                </div>
                <div className="desktop-browser-list">
                  {desktopDbs.map((entry) => {
                    const isActive = entry.fullPath === dbConnection.dbPath;
                    return (
                      <div key={entry.fullPath} className="desktop-entry-row is-file">
                        <Database size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="desktop-entry-name">{entry.name}</div>
                          <div className="desktop-entry-meta">{formatBytes(entry.sizeBytes)}</div>
                        </div>
                        {isActive ? (
                          <span className="badge">Connected</span>
                        ) : (
                          <button
                            type="button"
                            className="btn-primary btn-sm"
                            disabled={busy}
                            onClick={() => void handleConnectDatabase(entry.fullPath)}
                          >
                            Connect
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Create or connect another .sqlite file */}
            <details className="studio-disclosure">
              <summary>Create or connect another .sqlite file…</summary>
              <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 10 }}>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newDesktopDbName.trim()) return;
                    const clean = newDesktopDbName.trim().replace(/\.sqlite$/i, "");
                    void handleConnectDatabase(`~/Desktop/${clean}.sqlite`);
                  }}
                  style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
                >
                  <input
                    placeholder="New Desktop DB (e.g. CybersecurityNotes)"
                    value={newDesktopDbName}
                    onChange={(e) => setNewDesktopDbName(e.target.value)}
                    disabled={busy}
                    style={{ flex: 1, minWidth: 180 }}
                  />
                  <button type="submit" className="btn-primary btn-sm" disabled={busy || !newDesktopDbName.trim()}>
                    <Folder size={13} /> Create on Desktop
                  </button>
                </form>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (customDbPath.trim()) void handleConnectDatabase(customDbPath.trim());
                  }}
                  style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
                >
                  <input
                    placeholder="Or any .sqlite path (e.g. ~/Desktop/my-data.sqlite)"
                    value={customDbPath}
                    onChange={(e) => setCustomDbPath(e.target.value)}
                    disabled={busy}
                    style={{ flex: 1, minWidth: 200 }}
                  />
                  <button type="submit" className="btn-sm" disabled={busy || !customDbPath.trim()}>
                    Connect Path
                  </button>
                </form>
              </div>
            </details>

            {/* Archived Databases */}
            {archivedDbs.length > 0 && (
              <details>
                <summary style={{ cursor: "pointer", fontSize: "0.84rem", color: "var(--muted)" }}>
                  <Archive size={13} style={{ verticalAlign: "middle" }} /> Archived databases ({archivedDbs.length})
                </summary>
                <div className="desktop-browser-box" style={{ marginTop: 8 }}>
                  <div className="desktop-browser-list">
                    {archivedDbs.map((entry) => {
                      const isActive = entry.fullPath === dbConnection.dbPath;
                      return (
                        <div key={entry.fullPath} className="desktop-entry-row is-file">
                          <Archive size={15} style={{ color: "var(--muted)", flexShrink: 0 }} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div className="desktop-entry-name">{entry.name}</div>
                            <div className="desktop-entry-meta">{formatBytes(entry.sizeBytes)}</div>
                          </div>
                          {isActive ? (
                            <span className="badge">Connected</span>
                          ) : (
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              disabled={busy}
                              onClick={() => void handleConnectDatabase(entry.fullPath)}
                            >
                              Connect Archive
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </details>
            )}

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 8, borderTop: "1px solid var(--border)" }}>
              <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => void handleExportBundle()}>
                <Download size={14} /> Export JSON Backup
              </button>
              <label className="btn-ghost btn-sm" style={{ cursor: "pointer" }}>
                <Upload size={14} /> Import JSON Backup
                <input
                  type="file"
                  accept=".json"
                  hidden
                  disabled={busy}
                  onChange={(e) => void handleImportBundle(e.target.files?.[0])}
                />
              </label>
            </div>
          </div>
        )}

        {tab === "gemma" && (
          <form className="studio-modal-body" onSubmit={(e) => void handleSaveGemma(e)}>
            <p className="studio-hint">
              This app connects exclusively to your local <strong>{activeLocalModel}</strong> model served via Ollama.
            </p>

            <label>
              Local Ollama URL
              <input
                value={ollamaUrl}
                onChange={(e) => setOllamaUrl(e.target.value)}
                placeholder="http://127.0.0.1:11434"
                disabled={busy}
              />
            </label>

            <label>
              Active Local Model
              <input value={activeLocalModel} readOnly disabled />
            </label>

            {gemma.statusMessage && (
              <div style={{ fontSize: "0.82rem", color: "var(--muted)" }}>
                Status: {gemma.statusMessage}
              </div>
            )}

            <div className="studio-modal-footer">
              <button type="submit" className="btn-primary" disabled={busy}>
                <RefreshCw size={14} /> {busy ? "Checking Ollama…" : "Save & Test Local AI"}
              </button>
            </div>

            {/* Google AI Studio Voices (Gemini 3.8 TTS) */}
            <div
              style={{
                marginTop: 18,
                paddingTop: 16,
                borderTop: "1px solid var(--border)",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <strong style={{ fontSize: "0.9rem" }}>Google AI Studio Voices (Gemini 3.8 TTS)</strong>
                <span className="badge">
                  {geminiStatus?.configured
                    ? geminiStatus.source === "saved"
                      ? `Connected (${geminiStatus.maskedKey || "Saved"})`
                      : `Connected (GEMINI_API_KEY env)`
                    : "Not configured"}
                </span>
              </div>

              <p className="studio-hint" style={{ margin: 0 }}>
                Add your Google AI Studio API key to unlock <strong>Fola</strong>, <strong>Kore</strong>,{" "}
                <strong>Zephyr</strong>, <strong>Puck</strong>, and 9 more expressive Gemini 3.8 TTS voices in both the PDF Reader and Notes Read Aloud.
              </p>

              <label>
                Google AI Studio API Key (<code>GEMINI_API_KEY</code>)
                <input
                  type="password"
                  autoComplete="off"
                  value={geminiApiKey}
                  onChange={(e) => setGeminiApiKey(e.target.value)}
                  placeholder={
                    geminiStatus?.maskedKey
                      ? `Saved: ${geminiStatus.maskedKey} (paste a new key to replace)`
                      : "AIzaSy…"
                  }
                  disabled={geminiBusy}
                />
              </label>

              <label>
                Gemini TTS Model
                <select
                  value={geminiModel}
                  onChange={(e) => setGeminiModel(e.target.value)}
                  disabled={geminiBusy}
                >
                  <option value="gemini-3.8-flash-lite-tts">
                    gemini-3.8-flash-lite-tts (Recommended · Fast & 33% Lower Cost)
                  </option>
                  <option value="gemini-3.8-flash-tts">
                    gemini-3.8-flash-tts (Studio Expressive)
                  </option>
                </select>
              </label>

              {geminiStatus?.lastTestMessage && (
                <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                  Voice status: {geminiStatus.lastTestMessage}
                </div>
              )}

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  disabled={geminiBusy || (!geminiApiKey.trim() && !geminiStatus?.configured)}
                  onClick={async () => {
                    setGeminiBusy(true);
                    setError("");
                    setSuccess("");
                    try {
                      const res = await fetch("/api/tts", {
                        method: "PUT",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "test",
                          apiKey: geminiApiKey.trim() || undefined,
                          model: geminiModel,
                        }),
                      });
                      const data = await res.json();
                      if (!res.ok) throw new Error(data.error || "Could not verify Google AI Studio key.");
                      setGeminiApiKey("");
                      if (data.gemini) setGeminiStatus(data.gemini);
                      window.dispatchEvent(new Event("llc:tts-prefs"));
                      setSuccess("Google AI Studio TTS verified! Fola and all Gemini voices are ready.");
                    } catch (err) {
                      setError((err as Error).message);
                    } finally {
                      setGeminiBusy(false);
                    }
                  }}
                >
                  <CheckCircle2 size={14} /> {geminiBusy ? "Testing Voice…" : "Save & Test Voice (Fola)"}
                </button>

                {geminiStatus?.source === "saved" && (
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    disabled={geminiBusy}
                    onClick={async () => {
                      setGeminiBusy(true);
                      setError("");
                      setSuccess("");
                      try {
                        const res = await fetch("/api/tts", {
                          method: "PUT",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ action: "clear" }),
                        });
                        const data = await res.json();
                        if (!res.ok) throw new Error(data.error || "Could not clear key.");
                        if (data.gemini) setGeminiStatus(data.gemini);
                        window.dispatchEvent(new Event("llc:tts-prefs"));
                        setSuccess("Cleared saved Google AI Studio API key.");
                      } catch (err) {
                        setError((err as Error).message);
                      } finally {
                        setGeminiBusy(false);
                      }
                    }}
                  >
                    Clear Key
                  </button>
                )}
              </div>
            </div>
          </form>
        )}

        {tab === "profile" && (
          <form className="studio-modal-body" onSubmit={(e) => void handleSaveProfile(e)}>
            <div className="profile-autofill-banner">
              <div>
                <strong>Tailor Qwen to your actual library</strong>
                <p>
                  Scan your local notebooks, books, and notes (100% offline) to pre-fill your
                  learning tracks &amp; response style.
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError("");
                  setSuccess("");
                  try {
                    const res = await fetch("/api/profile?suggest=1");
                    const data = await res.json();
                    if (!res.ok || !data.suggestion) {
                      throw new Error(data.error || "Could not analyze workspace library.");
                    }
                    const s = data.suggestion as {
                      about: string;
                      goals: string;
                      preferences: string;
                      skills: string;
                      certifications: string;
                      detectedTracks: string[];
                    };
                    setProfile((prev) => ({
                      ...prev,
                      enabled: true,
                      about: s.about || prev.about,
                      goals: s.goals || prev.goals,
                      preferences: s.preferences || prev.preferences,
                      skills: s.skills || prev.skills,
                      certifications: s.certifications || prev.certifications,
                    }));
                    setSuccess(
                      s.detectedTracks?.length
                        ? `Drafted profile from ${s.detectedTracks.length} detected tracks (${s.detectedTracks.slice(0, 4).join(", ")}). Review and click Save!`
                        : "Drafted learner profile from your local notebooks. Review and click Save!"
                    );
                  } catch (err) {
                    setError((err as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Sparkles size={13} /> Auto-Draft from My Library
              </button>
            </div>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={profile.enabled}
                onChange={(e) => setProfile({ ...profile, enabled: e.target.checked })}
                disabled={busy}
              />
              <span>Include my learning context in local agent prompts</span>
            </label>

            <label>
              Background &amp; current focus
              <textarea
                rows={2}
                placeholder="e.g. Studying CompTIA Security+ and Linux administration…"
                value={profile.about}
                onChange={(e) => setProfile({ ...profile, about: e.target.value })}
                disabled={busy}
              />
            </label>

            <label>
              Goals
              <textarea
                rows={2}
                placeholder="e.g. Pass exam this quarter and build practical lab skills…"
                value={profile.goals}
                onChange={(e) => setProfile({ ...profile, goals: e.target.value })}
                disabled={busy}
              />
            </label>

            <label>
              Preferred explanation style
              <textarea
                rows={2}
                placeholder="e.g. Use clear analogies, concise bullet points, and practical CLI examples…"
                value={profile.preferences}
                onChange={(e) => setProfile({ ...profile, preferences: e.target.value })}
                disabled={busy}
              />
            </label>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <label>
                Target Exams / Certifications
                <input
                  type="text"
                  placeholder="e.g. Security+, CCNA, ASVAB…"
                  value={profile.certifications}
                  onChange={(e) => setProfile({ ...profile, certifications: e.target.value })}
                  disabled={busy}
                />
              </label>
              <label>
                Focus Skills
                <input
                  type="text"
                  placeholder="e.g. Linux, AC Circuits, Project Ops…"
                  value={profile.skills}
                  onChange={(e) => setProfile({ ...profile, skills: e.target.value })}
                  disabled={busy}
                />
              </label>
            </div>

            <div className="studio-modal-footer">
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy ? "Saving…" : "Save Learner Context"}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
