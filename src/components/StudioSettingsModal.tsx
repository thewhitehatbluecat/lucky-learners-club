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
  KeyRound,
  LogOut,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  User,
  UserCheck,
  UserPlus,
  Users,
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

export type SettingsModalTab = "account" | "database" | "gemma" | "profile" | "admin";

interface AdminUserRecord {
  id: string;
  email: string;
  name: string;
  timezone: string;
  role: "admin" | "member";
  status: "active" | "disabled";
  lastLoginAt: string | null;
  createdAt: string;
  notebookCount: number;
  sourceCount: number;
  noteCount: number;
}

interface AdminAuthSettings {
  allowSignup: boolean;
  requireInviteCode: boolean;
  allowDesktopForAdmins: boolean;
  envOverrides: {
    allowSignupLockedOff: boolean;
    inviteCodeEnvActive: boolean;
    desktopLockedOff: boolean;
  };
}

interface AdminInviteRecord {
  id: string;
  code: string;
  label: string;
  role: "admin" | "member";
  maxUses: number;
  usedCount: number;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

interface StudioSettingsModalProps {
  open: boolean;
  initialTab?: SettingsModalTab;
  user: {
    id: string;
    name: string;
    email: string;
    timezone: string;
    role: "admin" | "member";
  };
  capabilities: {
    canUseDesktop: boolean;
    isAdmin: boolean;
  };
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
  onSignedOut: (notice?: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatShortDate(iso: string | null): string {
  if (!iso) return "Never";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "Never";
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export default function StudioSettingsModal({
  open,
  initialTab = "account",
  user,
  capabilities,
  mobileAccessUrl,
  dbConnection,
  gemma,
  personalization,
  onClose,
  onChanged,
  onSignedOut,
}: StudioSettingsModalProps) {
  const [tab, setTab] = useState<SettingsModalTab>(initialTab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [copiedLan, setCopiedLan] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);

  // Account & Security state
  const [acctName, setAcctName] = useState(user.name);
  const [acctEmail, setAcctEmail] = useState(user.email);
  const [acctTimezone, setAcctTimezone] = useState(user.timezone);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [deleteConfirmPassword, setDeleteConfirmPassword] = useState("");

  // Database connection state (Admin / Local Desktop mode only)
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

  // Admin Users & Access state
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminUsers, setAdminUsers] = useState<AdminUserRecord[]>([]);
  const [adminSettings, setAdminSettings] = useState<AdminAuthSettings | null>(null);
  const [adminInvites, setAdminInvites] = useState<AdminInviteRecord[]>([]);
  const [newAcctName, setNewAcctName] = useState("");
  const [newAcctEmail, setNewAcctEmail] = useState("");
  const [newAcctPassword, setNewAcctPassword] = useState("");
  const [newAcctRole, setNewAcctRole] = useState<"member" | "admin">("member");
  const [inviteLabel, setInviteLabel] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [inviteMaxUses, setInviteMaxUses] = useState(1);
  const [inviteExpiryDays, setInviteExpiryDays] = useState("");
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState("");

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

  async function loadAvailableDatabases() {
    if (!capabilities.canUseDesktop) return;
    try {
      const res = await fetch("/api/desktop", { cache: "no-store" });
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

  async function loadAdminDirectory() {
    if (!capabilities.isAdmin) return;
    setAdminLoading(true);
    try {
      const res = await fetch("/api/auth/admin", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load accounts.");
      setAdminUsers(data.users || []);
      setAdminSettings(data.settings || null);
      setAdminInvites(data.inviteCodes || []);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setAdminLoading(false);
    }
  }

  useEffect(() => {
    if (open) {
      const resolvedTab: SettingsModalTab =
        initialTab === "admin" && !capabilities.isAdmin ? "account" : initialTab;
      setTab(resolvedTab);
      setAcctName(user.name);
      setAcctEmail(user.email);
      setAcctTimezone(user.timezone);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setDeleteConfirmPassword("");
      setOllamaUrl(gemma.baseUrl);
      setProfile(personalization || emptyProfile());
      setGeminiApiKey("");
      setResetTargetId(null);
      setResetPasswordValue("");
      setError("");
      setSuccess("");
      if (capabilities.canUseDesktop) {
        void loadAvailableDatabases();
      }
      if (resolvedTab === "admin" && capabilities.isAdmin) {
        void loadAdminDirectory();
      }
      void loadGeminiTtsStatus();
    }
  }, [
    open,
    initialTab,
    user.name,
    user.email,
    user.timezone,
    gemma.baseUrl,
    capabilities.canUseDesktop,
    capabilities.isAdmin,
  ]);

  if (!open) return null;

  async function handleSaveAccountProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/auth/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_profile",
          name: acctName,
          email: acctEmail,
          timezone: acctTimezone,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not update profile.");
      setSuccess("Account details updated.");
      await onChanged("Updated account profile.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSuccess("");
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError("New passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "change_password",
          currentPassword,
          newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not change password.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      const revoked = Number(data.revokedOtherSessions || 0);
      setSuccess(
        revoked > 0
          ? `Password updated and ${revoked} other session(s) signed out.`
          : "Password updated."
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeOtherSessions() {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/auth/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "revoke_other_sessions" }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not sign out other devices.");
      const count = Number(data.revokedCount || 0);
      setSuccess(
        count > 0
          ? `Signed out ${count} other active session(s).`
          : "No other active sessions were found."
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOutClick() {
    setBusy(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } finally {
      setBusy(false);
      onClose();
      onSignedOut("You have signed out.");
    }
  }

  async function handleDeleteOwnAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!deleteConfirmPassword) {
      setError("Enter your password to confirm account deletion.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: deleteConfirmPassword }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not delete account.");
      onClose();
      onSignedOut("Your account and studio data have been deleted.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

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
      if (data.requiresRelogin) {
        onClose();
        onSignedOut(data.message);
        return;
      }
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

  async function handleUpdateAdminSettings(patch: Partial<AdminAuthSettings>) {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/auth/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_settings", ...patch }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not update policy.");
      setAdminSettings(data.settings);
      setSuccess("Updated registration and access policy.");
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/auth/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_invite",
          label: inviteLabel.trim(),
          role: inviteRole,
          maxUses: inviteMaxUses,
          expiresInDays: inviteExpiryDays ? Number(inviteExpiryDays) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not create invite code.");
      setInviteLabel("");
      setInviteExpiryDays("");
      setInviteMaxUses(1);
      setAdminInvites(data.inviteCodes || []);
      setSuccess(`Created invite code ${data.invite?.code}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeInvite(inviteId: string) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/auth/admin?inviteId=${encodeURIComponent(inviteId)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not revoke invite.");
      setAdminInvites(data.inviteCodes || []);
      setSuccess("Invite code revoked.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAdminCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/auth/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_user",
          name: newAcctName,
          email: newAcctEmail,
          password: newAcctPassword,
          role: newAcctRole,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not create account.");
      setNewAcctName("");
      setNewAcctEmail("");
      setNewAcctPassword("");
      setNewAcctRole("member");
      setAdminUsers(data.users || []);
      setSuccess(`Created account for ${data.account?.email}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAdminUpdateUser(
    targetUserId: string,
    patch: { role?: "admin" | "member"; status?: "active" | "disabled"; resetPassword?: string }
  ) {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch("/api/auth/admin", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_user",
          userId: targetUserId,
          ...patch,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not update account.");
      setAdminUsers(data.users || []);
      setResetTargetId(null);
      setResetPasswordValue("");
      setSuccess(
        patch.resetPassword
          ? `Reset password and signed out existing sessions for ${data.account?.email}.`
          : `Updated account ${data.account?.email}.`
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAdminDeleteUser(target: AdminUserRecord) {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch(`/api/auth/admin?userId=${encodeURIComponent(target.id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || "Could not delete account.");
      setAdminUsers(data.users || []);
      setSuccess(`Deleted account ${target.email}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const activeAdminCount = adminUsers.filter(
    (u) => u.role === "admin" && u.status === "active"
  ).length;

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
            <p>
              Signed in as <strong>{user.name}</strong> ({user.email}) ·{" "}
              {user.role === "admin" ? "Administrator" : "Member"}
            </p>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose} disabled={busy} aria-label="Close">
            <X size={18} />
          </button>
        </header>

        <div className="studio-tab-pills" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "account"}
            className={tab === "account" ? "is-active" : ""}
            onClick={() => {
              setError("");
              setSuccess("");
              setTab("account");
            }}
          >
            <Shield size={15} /> Account
          </button>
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
            <HardDrive size={15} /> {capabilities.canUseDesktop ? "Desktop & Database" : "Data & Backup"}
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
          {capabilities.isAdmin && (
            <button
              type="button"
              role="tab"
              aria-selected={tab === "admin"}
              className={tab === "admin" ? "is-active" : ""}
              onClick={() => {
                setError("");
                setSuccess("");
                setTab("admin");
                void loadAdminDirectory();
              }}
            >
              <Users size={15} /> Users &amp; Access
            </button>
          )}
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

        {tab === "account" && (
          <div className="studio-modal-body">
            <form onSubmit={(e) => void handleSaveAccountProfile(e)} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <strong style={{ fontSize: "0.9rem" }}>Your Account</strong>
                <span className="badge">
                  {user.role === "admin" ? "Administrator" : "Member"}
                </span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label>
                  Display Name
                  <input
                    value={acctName}
                    onChange={(e) => setAcctName(e.target.value)}
                    disabled={busy}
                    required
                  />
                </label>
                <label>
                  Email Address
                  <input
                    type="email"
                    value={acctEmail}
                    onChange={(e) => setAcctEmail(e.target.value)}
                    disabled={busy}
                    required
                  />
                </label>
              </div>

              <label>
                Time Zone
                <input
                  value={acctTimezone}
                  onChange={(e) => setAcctTimezone(e.target.value)}
                  placeholder="America/New_York"
                  disabled={busy}
                />
              </label>

              <div className="studio-modal-footer">
                <button type="submit" className="btn-primary btn-sm" disabled={busy}>
                  <UserCheck size={14} /> Save Account Details
                </button>
              </div>
            </form>

            <form
              onSubmit={(e) => void handleChangePassword(e)}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 10,
                paddingTop: 12,
                borderTop: "1px solid var(--border)",
              }}
            >
              <strong style={{ fontSize: "0.9rem" }}>Change Password</strong>
              <label>
                Current Password
                <input
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  disabled={busy}
                  required
                />
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <label>
                  New Password (8+ chars)
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    disabled={busy}
                    required
                  />
                </label>
                <label>
                  Confirm New Password
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    disabled={busy}
                    required
                  />
                </label>
              </div>
              <div className="studio-modal-footer">
                <button type="submit" className="btn-sm" disabled={busy}>
                  <KeyRound size={14} /> Update Password
                </button>
              </div>
            </form>

            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
                paddingTop: 12,
                borderTop: "1px solid var(--border)",
              }}
            >
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={busy}
                onClick={() => void handleRevokeOtherSessions()}
              >
                Sign Out Other Devices
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                disabled={busy}
                onClick={() => void handleSignOutClick()}
              >
                <LogOut size={14} /> Sign Out
              </button>
            </div>

            <details className="studio-disclosure">
              <summary style={{ color: "var(--red)" }}>Danger Zone: Delete Account…</summary>
              <form
                onSubmit={(e) => void handleDeleteOwnAccount(e)}
                style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 10 }}
              >
                <p className="studio-hint">
                  Permanently deletes your account, notebooks, notes, uploaded sources, and stored
                  media from this server. This cannot be undone.
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <input
                    type="password"
                    placeholder="Confirm your password"
                    value={deleteConfirmPassword}
                    onChange={(e) => setDeleteConfirmPassword(e.target.value)}
                    disabled={busy}
                    style={{ flex: 1, minWidth: 180 }}
                  />
                  <button
                    type="submit"
                    className="btn-sm"
                    style={{ borderColor: "var(--red)", color: "var(--red)" }}
                    disabled={busy || !deleteConfirmPassword}
                  >
                    <Trash2 size={13} /> Delete My Account
                  </button>
                </div>
              </form>
            </details>
          </div>
        )}

        {tab === "database" && (
          <div className="studio-modal-body">
            {capabilities.canUseDesktop ? (
              <>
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
              </>
            ) : (
              <div className="card" style={{ margin: 0 }}>
                <strong style={{ fontSize: "0.9rem" }}>Portable Studio Backups</strong>
                <p className="studio-hint" style={{ marginTop: 6 }}>
                  Your notebooks, notes, uploaded books, and study decks are privately isolated in
                  your personal account. Export a portable JSON backup anytime or import one into
                  your workspace.
                </p>
              </div>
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
                    gemini-3.8-flash-lite-tts (Recommended · Fast &amp; 33% Lower Cost)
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

        {tab === "admin" && capabilities.isAdmin && (
          <div className="studio-modal-body">
            {adminLoading && !adminSettings ? (
              <p className="studio-hint">Loading accounts and access settings…</p>
            ) : (
              <>
                {adminSettings && (
                  <div className="card" style={{ margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <ShieldCheck size={15} style={{ color: "var(--accent)" }} />
                      <strong style={{ fontSize: "0.9rem" }}>Registration &amp; Host Access Policy</strong>
                    </div>

                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={adminSettings.allowSignup}
                        disabled={busy || adminSettings.envOverrides.allowSignupLockedOff}
                        onChange={(e) =>
                          void handleUpdateAdminSettings({ allowSignup: e.target.checked })
                        }
                      />
                      <span>
                        Allow self-service sign-ups
                        {adminSettings.envOverrides.allowSignupLockedOff ? " (Locked off by ALLOW_SIGNUP=false)" : ""}
                      </span>
                    </label>

                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={adminSettings.requireInviteCode}
                        disabled={busy || adminSettings.envOverrides.inviteCodeEnvActive}
                        onChange={(e) =>
                          void handleUpdateAdminSettings({ requireInviteCode: e.target.checked })
                        }
                      />
                      <span>
                        Require an invite code when signing up
                        {adminSettings.envOverrides.inviteCodeEnvActive ? " (Enforced by environment)" : ""}
                      </span>
                    </label>

                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={adminSettings.allowDesktopForAdmins}
                        disabled={busy || adminSettings.envOverrides.desktopLockedOff}
                        onChange={(e) =>
                          void handleUpdateAdminSettings({ allowDesktopForAdmins: e.target.checked })
                        }
                      />
                      <span>
                        Allow host ~/Desktop file &amp; .sqlite DB switching for Admins
                        {adminSettings.envOverrides.desktopLockedOff ? " (Disabled by ENABLE_DESKTOP_ACCESS=false)" : ""}
                      </span>
                    </label>
                  </div>
                )}

                {/* Invite Codes */}
                <details className="studio-disclosure">
                  <summary>
                    Invite Codes ({adminInvites.filter((c) => !c.revokedAt).length} active)
                  </summary>
                  <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 10 }}>
                    <form
                      onSubmit={(e) => void handleCreateInvite(e)}
                      style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}
                    >
                      <label style={{ flex: 2, minWidth: 140 }}>
                        Label
                        <input
                          placeholder="e.g. Cohort A"
                          value={inviteLabel}
                          onChange={(e) => setInviteLabel(e.target.value)}
                          disabled={busy}
                        />
                      </label>
                      <label style={{ minWidth: 100 }}>
                        Role
                        <select
                          value={inviteRole}
                          onChange={(e) =>
                            setInviteRole(e.target.value === "admin" ? "admin" : "member")
                          }
                          disabled={busy}
                        >
                          <option value="member">Member</option>
                          <option value="admin">Admin</option>
                        </select>
                      </label>
                      <label style={{ width: 82 }}>
                        Max uses
                        <input
                          type="number"
                          min={1}
                          max={1000}
                          value={inviteMaxUses}
                          onChange={(e) => setInviteMaxUses(Math.max(1, Number(e.target.value) || 1))}
                          disabled={busy}
                        />
                      </label>
                      <label style={{ width: 95 }}>
                        Expires (days)
                        <input
                          type="number"
                          min={1}
                          max={365}
                          placeholder="Never"
                          value={inviteExpiryDays}
                          onChange={(e) => setInviteExpiryDays(e.target.value)}
                          disabled={busy}
                        />
                      </label>
                      <button type="submit" className="btn-primary btn-sm" disabled={busy}>
                        <KeyRound size={13} /> Generate
                      </button>
                    </form>

                    {adminInvites.length > 0 && (
                      <div className="desktop-browser-box">
                        <div className="desktop-browser-list">
                          {adminInvites.map((inv) => {
                            const expired =
                              inv.expiresAt && Date.parse(inv.expiresAt) <= Date.now();
                            const exhausted = inv.usedCount >= inv.maxUses;
                            const statusLabel = inv.revokedAt
                              ? "Revoked"
                              : expired
                              ? "Expired"
                              : exhausted
                              ? "Used"
                              : "Active";
                            return (
                              <div key={inv.id} className="admin-invite-row">
                                <div style={{ flex: 1, minWidth: 0 }}>
                                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                    <code style={{ fontSize: "0.82rem", fontWeight: 600 }}>{inv.code}</code>
                                    <span className="badge">{inv.role}</span>
                                    <span className="badge">{statusLabel}</span>
                                  </div>
                                  <div className="desktop-entry-meta">
                                    {inv.label ? `${inv.label} · ` : ""}
                                    {inv.usedCount}/{inv.maxUses} uses
                                    {inv.expiresAt ? ` · expires ${formatShortDate(inv.expiresAt)}` : ""}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  className="btn-ghost btn-sm"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(inv.code);
                                    setCopiedInviteId(inv.id);
                                    setTimeout(() => setCopiedInviteId(null), 1600);
                                  }}
                                >
                                  {copiedInviteId === inv.id ? <Check size={13} /> : <Copy size={13} />}
                                </button>
                                {!inv.revokedAt && (
                                  <button
                                    type="button"
                                    className="btn-ghost btn-sm"
                                    disabled={busy}
                                    onClick={() => void handleRevokeInvite(inv.id)}
                                  >
                                    Revoke
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </details>

                {/* Create Account directly */}
                <details className="studio-disclosure">
                  <summary>
                    <UserPlus size={13} style={{ verticalAlign: "middle" }} /> Create Account Directly…
                  </summary>
                  <form
                    onSubmit={(e) => void handleAdminCreateUser(e)}
                    style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 10 }}
                  >
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <input
                        placeholder="Full Name"
                        value={newAcctName}
                        onChange={(e) => setNewAcctName(e.target.value)}
                        disabled={busy}
                        required
                      />
                      <input
                        type="email"
                        placeholder="Email Address"
                        value={newAcctEmail}
                        onChange={(e) => setNewAcctEmail(e.target.value)}
                        disabled={busy}
                        required
                      />
                    </div>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <input
                        type="password"
                        placeholder="Temporary Password (8+ chars)"
                        value={newAcctPassword}
                        onChange={(e) => setNewAcctPassword(e.target.value)}
                        disabled={busy}
                        required
                        style={{ flex: 1, minWidth: 180 }}
                      />
                      <select
                        value={newAcctRole}
                        onChange={(e) =>
                          setNewAcctRole(e.target.value === "admin" ? "admin" : "member")
                        }
                        disabled={busy}
                      >
                        <option value="member">Member</option>
                        <option value="admin">Admin</option>
                      </select>
                      <button type="submit" className="btn-primary btn-sm" disabled={busy}>
                        Create User
                      </button>
                    </div>
                  </form>
                </details>

                {/* Accounts list */}
                <div className="desktop-browser-box">
                  <div className="desktop-browser-bar">
                    <strong>Accounts ({adminUsers.length})</strong>
                  </div>
                  <div className="desktop-browser-list">
                    {adminUsers.map((acct) => {
                      const isSelf = acct.id === user.id;
                      const isSoleActiveAdmin =
                        acct.role === "admin" &&
                        acct.status === "active" &&
                        activeAdminCount <= 1;
                      return (
                        <div key={acct.id} className="admin-user-row">
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <strong style={{ fontSize: "0.86rem" }}>{acct.name}</strong>
                              <span className="badge">{acct.role}</span>
                              {acct.status === "disabled" && (
                                <span className="badge" style={{ color: "var(--red)" }}>
                                  disabled
                                </span>
                              )}
                              {isSelf && <span className="badge">you</span>}
                            </div>
                            <div className="desktop-entry-meta">
                              {acct.email} · {acct.notebookCount} notebooks · {acct.sourceCount} sources ·{" "}
                              {acct.noteCount} notes · Last login: {formatShortDate(acct.lastLoginAt)}
                            </div>

                            {resetTargetId === acct.id && (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  void handleAdminUpdateUser(acct.id, {
                                    resetPassword: resetPasswordValue,
                                  });
                                }}
                                style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}
                              >
                                <input
                                  type="password"
                                  placeholder="New password (8+ chars)"
                                  value={resetPasswordValue}
                                  onChange={(e) => setResetPasswordValue(e.target.value)}
                                  disabled={busy}
                                  autoFocus
                                  style={{ flex: 1, minWidth: 160 }}
                                />
                                <button
                                  type="submit"
                                  className="btn-primary btn-sm"
                                  disabled={busy || resetPasswordValue.length < 8}
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  className="btn-ghost btn-sm"
                                  onClick={() => {
                                    setResetTargetId(null);
                                    setResetPasswordValue("");
                                  }}
                                >
                                  Cancel
                                </button>
                              </form>
                            )}
                          </div>

                          <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              disabled={busy || isSoleActiveAdmin}
                              title={
                                isSoleActiveAdmin
                                  ? "Cannot demote the last active admin"
                                  : undefined
                              }
                              onClick={() =>
                                void handleAdminUpdateUser(acct.id, {
                                  role: acct.role === "admin" ? "member" : "admin",
                                })
                              }
                            >
                              {acct.role === "admin" ? "Demote" : "Make Admin"}
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              disabled={busy || isSoleActiveAdmin}
                              title={
                                isSoleActiveAdmin
                                  ? "Cannot disable the last active admin"
                                  : undefined
                              }
                              onClick={() =>
                                void handleAdminUpdateUser(acct.id, {
                                  status: acct.status === "active" ? "disabled" : "active",
                                })
                              }
                            >
                              {acct.status === "active" ? "Disable" : "Enable"}
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              disabled={busy}
                              onClick={() => {
                                setResetTargetId(resetTargetId === acct.id ? null : acct.id);
                                setResetPasswordValue("");
                              }}
                            >
                              Reset PW
                            </button>
                            {!isSelf && (
                              <button
                                type="button"
                                className="btn-ghost btn-sm"
                                disabled={busy || isSoleActiveAdmin}
                                style={{ color: "var(--red)" }}
                                title="Delete user account"
                                onClick={() => void handleAdminDeleteUser(acct)}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
