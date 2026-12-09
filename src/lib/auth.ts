import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDb, getStorageDir, nowIso, uid } from "./db.ts";
import {
  createSessionForUser,
  ensureUserWorkspace,
  hashPassword,
  needsPasswordRehash,
  revokeAllUserSessions,
  verifyPassword,
  type AuthUser,
  type UserRole,
} from "./security.ts";
import { ensureStarterNotebookForUser } from "./seed-data.ts";

export class AuthError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AuthError";
    this.status = status;
    this.code = code;
  }
}

export interface AuthSettingsState {
  allowSignup: boolean;
  requireInviteCode: boolean;
  allowDesktopForAdmins: boolean;
  envOverrides: {
    allowSignupLockedOff: boolean;
    inviteCodeEnvActive: boolean;
    desktopLockedOff: boolean;
  };
}

export interface PublicAuthStatus {
  authMode: "accounts" | "local";
  needsInitialSetup: boolean;
  allowSignup: boolean;
  requireInviteCode: boolean;
  userCount: number;
}

export interface AccountSummary {
  id: string;
  email: string;
  name: string;
  timezone: string;
  role: UserRole;
  status: "active" | "disabled";
  lastLoginAt: string | null;
  createdAt: string;
  notebookCount: number;
  sourceCount: number;
  noteCount: number;
}

export interface InviteCodeRecord {
  id: string;
  code: string;
  label: string;
  role: UserRole;
  maxUses: number;
  usedCount: number;
  expiresAt: string | null;
  createdByUserId: string | null;
  revokedAt: string | null;
  createdAt: string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
let cachedDummyHash: string | null = null;
function getDummyPasswordHash(): string {
  if (!cachedDummyHash) {
    cachedDummyHash = hashPassword("dummy-timing-guard-secret-2026");
  }
  return cachedDummyHash;
}

function constantTimeStringMatch(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function sanitizeUserStorageSegment(userId: string): string {
  const cleaned = String(userId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleaned) {
    throw new Error("Invalid user storage identifier.");
  }
  return cleaned;
}

function cleanupUserStorageFiles(userId: string): void {
  try {
    const safeSeg = sanitizeUserStorageSegment(userId);
    const storageRoot = path.resolve(getStorageDir());
    const candidates = [
      path.resolve(storageRoot, safeSeg),
      path.resolve(storageRoot, "users", safeSeg),
    ];
    for (const candidate of candidates) {
      if (candidate.startsWith(storageRoot + path.sep) && fs.existsSync(candidate)) {
        fs.rmSync(candidate, { recursive: true, force: true });
      }
    }
  } catch {
    // non-fatal filesystem cleanup
  }
}

export function isLocalAutoLoginEnabled(): boolean {
  return process.env.AUTH_MODE?.trim().toLowerCase() === "local";
}

function ensureAuthSettingsRow(): {
  allow_signup: number;
  require_invite_code: number;
  allow_desktop_for_admins: number;
} {
  const db = getDb();
  const existing = db
    .prepare(
      `SELECT allow_signup, require_invite_code, allow_desktop_for_admins
       FROM auth_settings WHERE id = 1`
    )
    .get() as
    | {
        allow_signup: number;
        require_invite_code: number;
        allow_desktop_for_admins: number;
      }
    | undefined;

  if (existing) return existing;

  const now = nowIso();
  db.prepare(
    `INSERT OR IGNORE INTO auth_settings (
      id, allow_signup, require_invite_code, allow_desktop_for_admins, updated_at
    ) VALUES (1, 1, 0, 1, ?)`
  ).run(now);

  return (
    (db
      .prepare(
        `SELECT allow_signup, require_invite_code, allow_desktop_for_admins
         FROM auth_settings WHERE id = 1`
      )
      .get() as
      | {
          allow_signup: number;
          require_invite_code: number;
          allow_desktop_for_admins: number;
        }
      | undefined) || {
      allow_signup: 1,
      require_invite_code: 0,
      allow_desktop_for_admins: 1,
    }
  );
}

export function getAuthSettings(): AuthSettingsState {
  const row = ensureAuthSettingsRow();
  const allowSignupLockedOff = process.env.ALLOW_SIGNUP?.trim().toLowerCase() === "false";
  const inviteCodeEnvActive =
    Boolean(process.env.INVITE_CODE?.trim()) ||
    process.env.REQUIRE_INVITE_CODE?.trim().toLowerCase() === "true";
  const desktopLockedOff = process.env.ENABLE_DESKTOP_ACCESS?.trim().toLowerCase() === "false";

  return {
    allowSignup: !allowSignupLockedOff && row.allow_signup === 1,
    requireInviteCode: inviteCodeEnvActive || row.require_invite_code === 1,
    allowDesktopForAdmins: !desktopLockedOff && row.allow_desktop_for_admins === 1,
    envOverrides: {
      allowSignupLockedOff,
      inviteCodeEnvActive,
      desktopLockedOff,
    },
  };
}

export function getPublicAuthStatus(): PublicAuthStatus {
  const db = getDb();
  const settings = getAuthSettings();
  const countRow = db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number };
  const userCount = Number(countRow?.c || 0);
  return {
    authMode: isLocalAutoLoginEnabled() ? "local" : "accounts",
    needsInitialSetup: userCount === 0,
    allowSignup: settings.allowSignup,
    requireInviteCode: settings.requireInviteCode,
    userCount,
  };
}

export function canUseHostDesktopFeatures(user: Pick<AuthUser, "role"> | null): boolean {
  if (!user) return false;
  if (process.env.ENABLE_DESKTOP_ACCESS?.trim().toLowerCase() === "false") {
    return false;
  }
  if (user.role !== "admin") return false;
  return getAuthSettings().allowDesktopForAdmins;
}

// --- Sliding-window login rate limiter ---
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_PER_ACCOUNT_KEY = 10;
const MAX_ATTEMPTS_PER_IP = 30;
const failedLoginBuckets = new Map<string, number[]>();

function pruneBucket(timestamps: number[], nowMs: number): number[] {
  const cutoff = nowMs - RATE_WINDOW_MS;
  return timestamps.filter((t) => t > cutoff);
}

function checkLoginRateLimit(ip: string, email: string): void {
  const nowMs = Date.now();
  const accountKey = `${ip}:${email}`;
  const ipKey = `ip:${ip}`;

  const acctHits = pruneBucket(failedLoginBuckets.get(accountKey) || [], nowMs);
  if (acctHits.length === 0) failedLoginBuckets.delete(accountKey);
  else failedLoginBuckets.set(accountKey, acctHits);

  const ipHits = pruneBucket(failedLoginBuckets.get(ipKey) || [], nowMs);
  if (ipHits.length === 0) failedLoginBuckets.delete(ipKey);
  else failedLoginBuckets.set(ipKey, ipHits);

  if (acctHits.length >= MAX_ATTEMPTS_PER_ACCOUNT_KEY || ipHits.length >= MAX_ATTEMPTS_PER_IP) {
    throw new AuthError(
      429,
      "RATE_LIMITED",
      "Too many failed sign-in attempts. Please wait 15 minutes and try again."
    );
  }
}

function recordFailedLoginAttempt(ip: string, email: string): void {
  const nowMs = Date.now();
  const accountKey = `${ip}:${email}`;
  const ipKey = `ip:${ip}`;

  const acctHits = pruneBucket(failedLoginBuckets.get(accountKey) || [], nowMs);
  acctHits.push(nowMs);
  failedLoginBuckets.set(accountKey, acctHits);

  const ipHits = pruneBucket(failedLoginBuckets.get(ipKey) || [], nowMs);
  ipHits.push(nowMs);
  failedLoginBuckets.set(ipKey, ipHits);
}

function clearLoginRateLimit(ip: string, email: string): void {
  failedLoginBuckets.delete(`${ip}:${email}`);
}

export function resetAuthRateLimiterForTesting(): void {
  failedLoginBuckets.clear();
}

// --- Validation helpers ---
function normalizeEmail(raw: string): string {
  const clean = String(raw || "").trim().toLowerCase();
  if (!clean || clean.length > 254 || !EMAIL_RE.test(clean)) {
    throw new AuthError(400, "INVALID_EMAIL", "Enter a valid email address.");
  }
  return clean;
}

function validateDisplayName(raw: string): string {
  const clean = String(raw || "").trim().replace(/\s+/g, " ");
  if (clean.length < 1 || clean.length > 80) {
    throw new AuthError(400, "INVALID_NAME", "Enter a name between 1 and 80 characters.");
  }
  return clean;
}

function validatePasswordStrength(password: string): string {
  const value = String(password || "");
  if (value.length < 8) {
    throw new AuthError(400, "WEAK_PASSWORD", "Password must be at least 8 characters long.");
  }
  if (value.length > 128) {
    throw new AuthError(400, "WEAK_PASSWORD", "Password must be 128 characters or fewer.");
  }
  return value;
}

function normalizeTimezone(raw?: string | null): string {
  const clean = String(raw || "").trim();
  if (!clean || clean.length > 80) return "America/New_York";
  return clean;
}

function countOtherActiveAdmins(excludeUserId: string): number {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COUNT(*) as c FROM users
       WHERE role = 'admin' AND status = 'active' AND id != ?`
    )
    .get(excludeUserId) as { c: number };
  return Number(row?.c || 0);
}

// --- Registration & Login ---
export function registerAccount(params: {
  name: string;
  email: string;
  password: string;
  timezone?: string;
  inviteCode?: string;
  userAgent?: string | null;
}): { user: AuthUser; token: string } {
  const name = validateDisplayName(params.name);
  const email = normalizeEmail(params.email);
  const password = validatePasswordStrength(params.password);
  const timezone = normalizeTimezone(params.timezone);
  const trimmedInvite = String(params.inviteCode || "").trim();

  const db = getDb();
  // Ensure auth_settings row exists before entering transaction
  const settings = getAuthSettings();

  db.exec("BEGIN IMMEDIATE");
  try {
    const userCountRow = db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number };
    const isFirstUser = Number(userCountRow?.c || 0) === 0;

    let assignedRole: UserRole = isFirstUser ? "admin" : "member";

    if (!isFirstUser) {
      if (!settings.allowSignup) {
        throw new AuthError(
          403,
          "SIGNUP_DISABLED",
          "New account registration is currently disabled. Ask an administrator to create or invite you."
        );
      }

      if (settings.requireInviteCode && !trimmedInvite) {
        throw new AuthError(
          400,
          "INVITE_REQUIRED",
          "An invite code is required to create an account."
        );
      }

      if (trimmedInvite) {
        const envInvite = process.env.INVITE_CODE?.trim();
        const matchesEnvInvite = Boolean(envInvite && constantTimeStringMatch(trimmedInvite, envInvite));
        if (!matchesEnvInvite) {
          const normalizedCode = trimmedInvite.toUpperCase();
          const inviteRow = db
            .prepare(
              `SELECT id, role, max_uses, used_count, expires_at, revoked_at
               FROM auth_invite_codes WHERE UPPER(code) = ? LIMIT 1`
            )
            .get(normalizedCode) as
            | {
                id: string;
                role: string;
                max_uses: number;
                used_count: number;
                expires_at: string | null;
                revoked_at: string | null;
              }
            | undefined;

          if (!inviteRow) {
            throw new AuthError(
              403,
              "INVALID_INVITE",
              "That invite code is invalid, expired, or has already been used."
            );
          }
          if (inviteRow.revoked_at) {
            throw new AuthError(
              403,
              "INVALID_INVITE",
              "This invite code has been revoked."
            );
          }
          if (inviteRow.expires_at) {
            const exp = Date.parse(inviteRow.expires_at);
            if (!Number.isFinite(exp) || exp <= Date.now()) {
              throw new AuthError(403, "INVALID_INVITE", "This invite code has expired.");
            }
          }
          if (inviteRow.used_count >= inviteRow.max_uses) {
            throw new AuthError(
              403,
              "INVALID_INVITE",
              "This invite code has reached its maximum number of uses."
            );
          }

          assignedRole = inviteRow.role === "admin" ? "admin" : "member";
          db.prepare(`UPDATE auth_invite_codes SET used_count = used_count + 1 WHERE id = ?`).run(
            inviteRow.id
          );
        }
      }
    }

    const existing = db
      .prepare(`SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1`)
      .get(email) as { id: string } | undefined;
    if (existing) {
      throw new AuthError(409, "EMAIL_EXISTS", "An account with this email already exists.");
    }

    const userId = uid("usr");
    const now = nowIso();
    const passwordHash = hashPassword(password);

    db.prepare(
      `INSERT INTO users (
        id, email, name, password_hash, timezone, role, status, last_login_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
    ).run(userId, email, name, passwordHash, timezone, assignedRole, now, now, now);

    const workspaceId = ensureUserWorkspace(userId, `${name}'s Studio`);
    ensureStarterNotebookForUser(userId, workspaceId);
    const token = createSessionForUser(userId, params.userAgent);

    db.exec("COMMIT");

    return {
      user: {
        id: userId,
        email,
        name,
        timezone,
        role: assignedRole,
        workspaceId,
      },
      token,
    };
  } catch (err) {
    if (db.isTransaction) {
      db.exec("ROLLBACK");
    }
    throw err;
  }
}

export function loginWithPassword(params: {
  email: string;
  password: string;
  ip?: string;
  userAgent?: string | null;
}): { user: AuthUser; token: string } {
  const email = normalizeEmail(params.email);
  const password = String(params.password || "");
  if (!password) {
    throw new AuthError(400, "MISSING_PASSWORD", "Enter your password.");
  }

  const ip = String(params.ip || "local").trim() || "local";
  checkLoginRateLimit(ip, email);

  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, email, name, password_hash, timezone, role, status
       FROM users WHERE LOWER(email) = ? LIMIT 1`
    )
    .get(email) as
    | {
        id: string;
        email: string;
        name: string;
        password_hash: string;
        timezone: string;
        role: string;
        status: string;
      }
    | undefined;

  const isMatch = verifyPassword(password, row ? row.password_hash : getDummyPasswordHash());
  if (!row || !isMatch) {
    recordFailedLoginAttempt(ip, email);
    throw new AuthError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }

  if (row.status !== "active") {
    throw new AuthError(
      403,
      "ACCOUNT_DISABLED",
      "This account has been disabled. Contact an administrator."
    );
  }

  clearLoginRateLimit(ip, email);

  const now = nowIso();
  if (needsPasswordRehash(row.password_hash)) {
    db.prepare(`UPDATE users SET password_hash = ?, last_login_at = ?, updated_at = ? WHERE id = ?`).run(
      hashPassword(password),
      now,
      now,
      row.id
    );
  } else {
    db.prepare(`UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?`).run(
      now,
      now,
      row.id
    );
  }

  const workspaceId = ensureUserWorkspace(row.id, `${row.name}'s Studio`);
  ensureStarterNotebookForUser(row.id, workspaceId);
  const token = createSessionForUser(row.id, params.userAgent);

  return {
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      timezone: row.timezone,
      role: row.role === "admin" ? "admin" : "member",
      workspaceId,
    },
    token,
  };
}

// --- Self-service account updates ---
export function updateOwnAccount(
  userId: string,
  updates: { name?: string; email?: string; timezone?: string }
): AuthUser {
  const db = getDb();
  const row = db
    .prepare(`SELECT id, email, name, timezone, role, status FROM users WHERE id = ?`)
    .get(userId) as
    | {
        id: string;
        email: string;
        name: string;
        timezone: string;
        role: string;
        status: string;
      }
    | undefined;

  if (!row || row.status !== "active") {
    throw new AuthError(404, "USER_NOT_FOUND", "Account not found.");
  }

  const nextName = updates.name !== undefined ? validateDisplayName(updates.name) : row.name;
  const nextEmail = updates.email !== undefined ? normalizeEmail(updates.email) : row.email;
  const nextTimezone =
    updates.timezone !== undefined ? normalizeTimezone(updates.timezone) : row.timezone;

  if (nextEmail !== row.email.toLowerCase()) {
    const conflict = db
      .prepare(`SELECT id FROM users WHERE LOWER(email) = ? AND id != ? LIMIT 1`)
      .get(nextEmail, userId) as { id: string } | undefined;
    if (conflict) {
      throw new AuthError(409, "EMAIL_EXISTS", "Another account already uses this email.");
    }
  }

  db.prepare(`UPDATE users SET name = ?, email = ?, timezone = ?, updated_at = ? WHERE id = ?`).run(
    nextName,
    nextEmail,
    nextTimezone,
    nowIso(),
    userId
  );

  const workspaceId = ensureUserWorkspace(userId, `${nextName}'s Studio`);
  return {
    id: row.id,
    email: nextEmail,
    name: nextName,
    timezone: nextTimezone,
    role: row.role === "admin" ? "admin" : "member",
    workspaceId,
  };
}

export function changeOwnPassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  currentSessionToken?: string | null
): { revokedOtherSessions: number } {
  const db = getDb();
  const row = db
    .prepare(`SELECT id, password_hash, status FROM users WHERE id = ?`)
    .get(userId) as { id: string; password_hash: string; status: string } | undefined;

  if (!row || row.status !== "active") {
    throw new AuthError(404, "USER_NOT_FOUND", "Account not found.");
  }

  if (!verifyPassword(String(currentPassword || ""), row.password_hash)) {
    throw new AuthError(401, "INVALID_PASSWORD", "Current password is incorrect.");
  }

  const validatedNew = validatePasswordStrength(newPassword);
  db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(
    hashPassword(validatedNew),
    nowIso(),
    userId
  );

  const revokedOtherSessions = revokeAllUserSessions(userId, currentSessionToken);
  return { revokedOtherSessions };
}

export function deleteOwnAccount(userId: string, password: string): void {
  const db = getDb();
  const row = db
    .prepare(`SELECT id, password_hash, role, status FROM users WHERE id = ?`)
    .get(userId) as
    | { id: string; password_hash: string; role: string; status: string }
    | undefined;

  if (!row) {
    throw new AuthError(404, "USER_NOT_FOUND", "Account not found.");
  }

  if (!verifyPassword(String(password || ""), row.password_hash)) {
    throw new AuthError(401, "INVALID_PASSWORD", "Password is incorrect.");
  }

  if (row.role === "admin" && row.status === "active" && countOtherActiveAdmins(userId) === 0) {
    throw new AuthError(
      400,
      "LAST_ADMIN",
      "You are the last active administrator. Promote another user to admin before deleting your account."
    );
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`DELETE FROM source_chunks_fts WHERE user_id = ?`).run(userId);
    db.prepare(`DELETE FROM users WHERE id = ?`).run(userId);
    db.exec("COMMIT");
  } catch (err) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw err;
  }

  cleanupUserStorageFiles(userId);
}

// --- Admin user & policy management ---
export function listAllAccounts(): AccountSummary[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.timezone, u.role, u.status, u.last_login_at, u.created_at,
        (SELECT COUNT(*) FROM spaces sp WHERE sp.user_id = u.id AND sp.trashed_at IS NULL) as notebook_count,
        (SELECT COUNT(*) FROM sources sr WHERE sr.user_id = u.id AND sr.trashed_at IS NULL) as source_count,
        (SELECT COUNT(*) FROM pages pg WHERE pg.user_id = u.id AND pg.trashed_at IS NULL) as note_count
       FROM users u
       ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.created_at ASC`
    )
    .all() as Array<{
    id: string;
    email: string;
    name: string;
    timezone: string;
    role: string;
    status: string;
    last_login_at: string | null;
    created_at: string;
    notebook_count: number;
    source_count: number;
    note_count: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    timezone: r.timezone,
    role: r.role === "admin" ? "admin" : "member",
    status: r.status === "disabled" ? "disabled" : "active",
    lastLoginAt: r.last_login_at,
    createdAt: r.created_at,
    notebookCount: Number(r.notebook_count || 0),
    sourceCount: Number(r.source_count || 0),
    noteCount: Number(r.note_count || 0),
  }));
}

export function adminCreateAccount(
  _adminUserId: string,
  params: { name: string; email: string; password: string; role?: UserRole; timezone?: string }
): AccountSummary {
  const name = validateDisplayName(params.name);
  const email = normalizeEmail(params.email);
  const password = validatePasswordStrength(params.password);
  const timezone = normalizeTimezone(params.timezone);
  const role: UserRole = params.role === "admin" ? "admin" : "member";

  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = db
      .prepare(`SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1`)
      .get(email) as { id: string } | undefined;
    if (existing) {
      throw new AuthError(409, "EMAIL_EXISTS", "An account with this email already exists.");
    }

    const userId = uid("usr");
    const now = nowIso();
    db.prepare(
      `INSERT INTO users (
        id, email, name, password_hash, timezone, role, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`
    ).run(userId, email, name, hashPassword(password), timezone, role, now, now);

    const workspaceId = ensureUserWorkspace(userId, `${name}'s Studio`);
    ensureStarterNotebookForUser(userId, workspaceId);
    db.exec("COMMIT");

    return {
      id: userId,
      email,
      name,
      timezone,
      role,
      status: "active",
      lastLoginAt: null,
      createdAt: now,
      notebookCount: 1,
      sourceCount: 0,
      noteCount: 1,
    };
  } catch (err) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw err;
  }
}

export function adminUpdateAccount(
  _adminUserId: string,
  targetUserId: string,
  updates: {
    name?: string;
    role?: UserRole;
    status?: "active" | "disabled";
    resetPassword?: string;
  }
): AccountSummary {
  const db = getDb();
  const target = db
    .prepare(
      `SELECT id, email, name, timezone, role, status, last_login_at, created_at
       FROM users WHERE id = ?`
    )
    .get(targetUserId) as
    | {
        id: string;
        email: string;
        name: string;
        timezone: string;
        role: string;
        status: string;
        last_login_at: string | null;
        created_at: string;
      }
    | undefined;

  if (!target) {
    throw new AuthError(404, "USER_NOT_FOUND", "Target account not found.");
  }

  const nextName = updates.name !== undefined ? validateDisplayName(updates.name) : target.name;
  const nextRole: UserRole =
    updates.role !== undefined
      ? updates.role === "admin"
        ? "admin"
        : "member"
      : target.role === "admin"
      ? "admin"
      : "member";
  const nextStatus: "active" | "disabled" =
    updates.status !== undefined
      ? updates.status === "disabled"
        ? "disabled"
        : "active"
      : target.status === "disabled"
      ? "disabled"
      : "active";

  const wasActiveAdmin = target.role === "admin" && target.status === "active";
  const remainsActiveAdmin = nextRole === "admin" && nextStatus === "active";
  if (wasActiveAdmin && !remainsActiveAdmin && countOtherActiveAdmins(targetUserId) === 0) {
    throw new AuthError(
      400,
      "LAST_ADMIN",
      "At least one active administrator account is required."
    );
  }

  let newPasswordHash: string | null = null;
  if (updates.resetPassword !== undefined && updates.resetPassword !== "") {
    newPasswordHash = hashPassword(validatePasswordStrength(updates.resetPassword));
  }

  const now = nowIso();
  if (newPasswordHash) {
    db.prepare(
      `UPDATE users SET name = ?, role = ?, status = ?, password_hash = ?, updated_at = ? WHERE id = ?`
    ).run(nextName, nextRole, nextStatus, newPasswordHash, now, targetUserId);
  } else {
    db.prepare(
      `UPDATE users SET name = ?, role = ?, status = ?, updated_at = ? WHERE id = ?`
    ).run(nextName, nextRole, nextStatus, now, targetUserId);
  }

  if (nextStatus === "disabled" || newPasswordHash) {
    revokeAllUserSessions(targetUserId);
  }

  const counts = db
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM spaces sp WHERE sp.user_id = ? AND sp.trashed_at IS NULL) as notebook_count,
        (SELECT COUNT(*) FROM sources sr WHERE sr.user_id = ? AND sr.trashed_at IS NULL) as source_count,
        (SELECT COUNT(*) FROM pages pg WHERE pg.user_id = ? AND pg.trashed_at IS NULL) as note_count`
    )
    .get(targetUserId, targetUserId, targetUserId) as {
    notebook_count: number;
    source_count: number;
    note_count: number;
  };

  return {
    id: target.id,
    email: target.email,
    name: nextName,
    timezone: target.timezone,
    role: nextRole,
    status: nextStatus,
    lastLoginAt: target.last_login_at,
    createdAt: target.created_at,
    notebookCount: Number(counts?.notebook_count || 0),
    sourceCount: Number(counts?.source_count || 0),
    noteCount: Number(counts?.note_count || 0),
  };
}

export function adminDeleteAccount(adminUserId: string, targetUserId: string): void {
  if (adminUserId === targetUserId) {
    throw new AuthError(
      400,
      "CANNOT_DELETE_SELF",
      "Use Account Settings to delete your own account."
    );
  }

  const db = getDb();
  const target = db
    .prepare(`SELECT id, role, status FROM users WHERE id = ?`)
    .get(targetUserId) as { id: string; role: string; status: string } | undefined;

  if (!target) {
    throw new AuthError(404, "USER_NOT_FOUND", "Target account not found.");
  }

  if (target.role === "admin" && target.status === "active" && countOtherActiveAdmins(targetUserId) === 0) {
    throw new AuthError(
      400,
      "LAST_ADMIN",
      "Cannot delete the last active administrator account."
    );
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(`DELETE FROM source_chunks_fts WHERE user_id = ?`).run(targetUserId);
    db.prepare(`DELETE FROM users WHERE id = ?`).run(targetUserId);
    db.exec("COMMIT");
  } catch (err) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw err;
  }

  cleanupUserStorageFiles(targetUserId);
}

export function adminUpdateAuthSettings(patch: {
  allowSignup?: boolean;
  requireInviteCode?: boolean;
  allowDesktopForAdmins?: boolean;
}): AuthSettingsState {
  const current = ensureAuthSettingsRow();
  const nextAllowSignup =
    typeof patch.allowSignup === "boolean" ? (patch.allowSignup ? 1 : 0) : current.allow_signup;
  const nextRequireInvite =
    typeof patch.requireInviteCode === "boolean"
      ? patch.requireInviteCode
        ? 1
        : 0
      : current.require_invite_code;
  const nextAllowDesktop =
    typeof patch.allowDesktopForAdmins === "boolean"
      ? patch.allowDesktopForAdmins
        ? 1
        : 0
      : current.allow_desktop_for_admins;

  getDb()
    .prepare(
      `UPDATE auth_settings
       SET allow_signup = ?, require_invite_code = ?, allow_desktop_for_admins = ?, updated_at = ?
       WHERE id = 1`
    )
    .run(nextAllowSignup, nextRequireInvite, nextAllowDesktop, nowIso());

  return getAuthSettings();
}

export function adminListInviteCodes(): InviteCodeRecord[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT id, code, label, role, max_uses, used_count, expires_at, created_by_user_id, revoked_at, created_at
       FROM auth_invite_codes
       ORDER BY created_at DESC`
    )
    .all() as Array<{
    id: string;
    code: string;
    label: string;
    role: string;
    max_uses: number;
    used_count: number;
    expires_at: string | null;
    created_by_user_id: string | null;
    revoked_at: string | null;
    created_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    label: r.label,
    role: r.role === "admin" ? "admin" : "member",
    maxUses: Number(r.max_uses),
    usedCount: Number(r.used_count),
    expiresAt: r.expires_at,
    createdByUserId: r.created_by_user_id,
    revokedAt: r.revoked_at,
    createdAt: r.created_at,
  }));
}

export function adminCreateInviteCode(
  adminUserId: string,
  params?: { label?: string; role?: UserRole; maxUses?: number; expiresInDays?: number | null }
): InviteCodeRecord {
  const db = getDb();
  const id = uid("inv");
  const rawToken = crypto.randomBytes(6).toString("hex").toUpperCase();
  const code = `LLC-${rawToken.slice(0, 4)}-${rawToken.slice(4, 8)}-${rawToken.slice(8, 12)}`;
  const label = String(params?.label || "").trim().slice(0, 80);
  const role: UserRole = params?.role === "admin" ? "admin" : "member";
  const maxUses = Math.max(1, Math.min(1000, Math.floor(Number(params?.maxUses) || 1)));
  const expiresInDays =
    params?.expiresInDays !== undefined && params?.expiresInDays !== null && Number(params.expiresInDays) > 0
      ? Math.min(365, Number(params.expiresInDays))
      : null;
  const expiresAt = expiresInDays
    ? new Date(Date.now() + expiresInDays * 86400 * 1000).toISOString()
    : null;
  const now = nowIso();

  db.prepare(
    `INSERT INTO auth_invite_codes (
      id, code, label, role, max_uses, used_count, expires_at, created_by_user_id, revoked_at, created_at
    ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, NULL, ?)`
  ).run(id, code, label, role, maxUses, expiresAt, adminUserId, now);

  return {
    id,
    code,
    label,
    role,
    maxUses,
    usedCount: 0,
    expiresAt,
    createdByUserId: adminUserId,
    revokedAt: null,
    createdAt: now,
  };
}

export function adminRevokeInviteCode(inviteId: string): boolean {
  const res = getDb()
    .prepare(`UPDATE auth_invite_codes SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?`)
    .run(nowIso(), inviteId);
  return Number(res.changes || 0) > 0;
}
