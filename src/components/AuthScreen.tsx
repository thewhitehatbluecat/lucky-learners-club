"use client";

import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  Moon,
  ShieldCheck,
  Sun,
  UserPlus,
} from "lucide-react";
import LlcLogo from "@/components/LlcLogo";
import LuckyCatMascot from "@/components/LuckyCatMascot";

export interface AuthScreenProps {
  needsInitialSetup: boolean;
  allowSignup: boolean;
  requireInviteCode: boolean;
  initialNotice?: string | null;
  onAuthenticated: () => Promise<void> | void;
}

export default function AuthScreen({
  needsInitialSetup,
  allowSignup,
  requireInviteCode,
  initialNotice,
  onAuthenticated,
}: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "register">(
    needsInitialSetup ? "register" : "login"
  );
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  // Form fields
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (needsInitialSetup) {
      setMode("register");
    } else if (!allowSignup && mode === "register") {
      setMode("login");
    }
  }, [needsInitialSetup, allowSignup, mode]);

  useEffect(() => {
    try {
      const current = document.documentElement.getAttribute("data-theme");
      const saved = window.localStorage.getItem("llc.auth.theme");
      const resolved: "dark" | "light" =
        saved === "light" || saved === "dark"
          ? saved
          : current === "light" || current === "dark"
          ? current
          : "dark";
      setTheme(resolved);
      document.documentElement.setAttribute("data-theme", resolved);
    } catch {
      // ignore
    }
  }, []);

  const toggleTheme = () => {
    const next: "dark" | "light" = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      window.localStorage.setItem("llc.auth.theme", next);
    } catch {
      // ignore
    }
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError("Enter your email address.");
      return;
    }

    if (mode === "register") {
      if (!name.trim()) {
        setError("Enter your display name.");
        return;
      }
      if (password.length < 8) {
        setError("Password must be at least 8 characters long.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
      if (!needsInitialSetup && requireInviteCode && !inviteCode.trim()) {
        setError("Enter an invite code to create an account.");
        return;
      }
    } else if (!password) {
      setError("Enter your password.");
      return;
    }

    setBusy(true);
    try {
      const endpoint = mode === "register" ? "/api/auth/register" : "/api/auth/login";
      const browserTz =
        typeof Intl !== "undefined"
          ? Intl.DateTimeFormat().resolvedOptions().timeZone
          : undefined;
      const payload =
        mode === "register"
          ? {
              name: name.trim(),
              email: cleanEmail,
              password,
              timezone: browserTz,
              inviteCode: inviteCode.trim() || undefined,
            }
          : {
              email: cleanEmail,
              password,
            };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        throw new Error(data.error || "Authentication failed.");
      }
      await onAuthenticated();
    } catch (err) {
      setError((err as Error).message || "Authentication failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-screen">
      <div className="auth-theme-corner">
        <button
          type="button"
          className="btn-ghost btn-sm"
          onClick={toggleTheme}
          title={theme === "dark" ? "Switch to Sunny Paper mode" : "Switch to Cozy Starlight mode"}
          aria-label="Toggle color theme"
        >
          {theme === "dark" ? (
            <Sun size={16} style={{ color: "var(--sunny)" }} />
          ) : (
            <Moon size={16} style={{ color: "var(--accent)" }} />
          )}
        </button>
      </div>

      <section className="auth-card" aria-label="Studio Sign In">
        <div className="auth-header">
          <div className="auth-brand-row">
            <LlcLogo size={40} />
            <div>
              <h1>Local Learners Club</h1>
              <p>Private notebook studio, study quizzes &amp; reader</p>
            </div>
            <div style={{ marginLeft: "auto" }}>
              <LuckyCatMascot variant="avatar" size={30} />
            </div>
          </div>

          {needsInitialSetup ? (
            <div className="auth-setup-banner" role="status">
              <ShieldCheck size={16} style={{ color: "var(--accent)", flexShrink: 0 }} />
              <div>
                <strong>First-Time Studio Setup</strong>
                <span>
                  Create the owner administrator account. Every user gets their own isolated
                  notebooks, files, notes, and AI history.
                </span>
              </div>
            </div>
          ) : (
            <div className="auth-tabs" role="tablist" aria-label="Account access">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "login"}
                className={mode === "login" ? "is-active" : ""}
                disabled={busy}
                onClick={() => {
                  setError("");
                  setMode("login");
                }}
              >
                <LogIn size={14} /> Sign In
              </button>
              {allowSignup && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "register"}
                  className={mode === "register" ? "is-active" : ""}
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setMode("register");
                  }}
                >
                  <UserPlus size={14} /> Create Account
                </button>
              )}
            </div>
          )}
        </div>

        {initialNotice && !error && (
          <div className="studio-alert studio-alert-ok" role="status">
            <CheckCircle2 size={14} /> <span>{initialNotice}</span>
          </div>
        )}

        {error && (
          <div className="studio-alert studio-alert-error" role="alert">
            <span>{error}</span>
          </div>
        )}

        <form className="auth-form" onSubmit={(e) => void handleSubmit(e)}>
          {mode === "register" && (
            <label className="auth-field">
              <span>Full Name</span>
              <input
                type="text"
                autoComplete="name"
                autoFocus
                placeholder="Ada Lovelace"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={busy}
                required
              />
            </label>
          )}

          <label className="auth-field">
            <span>Email Address</span>
            <input
              type="email"
              autoComplete="email"
              autoFocus={mode === "login"}
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
              required
            />
          </label>

          <label className="auth-field">
            <span>
              {mode === "register" ? "Password (minimum 8 characters)" : "Password"}
            </span>
            <div className="auth-password-wrap">
              <input
                type={showPassword ? "text" : "password"}
                autoComplete={mode === "register" ? "new-password" : "current-password"}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
                required
              />
              <button
                type="button"
                className="btn-ghost btn-sm auth-eye-btn"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </label>

          {mode === "register" && (
            <label className="auth-field">
              <span>Confirm Password</span>
              <input
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="••••••••"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={busy}
                required
              />
            </label>
          )}

          {mode === "register" && !needsInitialSetup && requireInviteCode && (
            <label className="auth-field">
              <span>Invite Code</span>
              <div className="auth-password-wrap">
                <input
                  type="text"
                  autoComplete="off"
                  placeholder="LLC-XXXX-XXXX-XXXX"
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value)}
                  disabled={busy}
                  required
                />
                <KeyRound size={14} className="auth-inline-icon" aria-hidden="true" />
              </div>
            </label>
          )}

          <button type="submit" className="btn-primary auth-submit-btn" disabled={busy}>
            <Lock size={15} />
            {busy
              ? mode === "register"
                ? "Creating account…"
                : "Signing in…"
              : needsInitialSetup
              ? "Create Admin Account & Enter Studio"
              : mode === "register"
              ? "Create Account & Enter Studio"
              : "Sign In to Studio"}
          </button>
        </form>

        {!needsInitialSetup && !allowSignup && (
          <p className="auth-footer-note">
            Self-registration is disabled by the workspace administrator. Contact your
            administrator to receive an account.
          </p>
        )}
      </section>
    </main>
  );
}
