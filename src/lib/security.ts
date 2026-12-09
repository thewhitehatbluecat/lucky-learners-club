import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { NextRequest } from "next/server";
import { getDataDir, getDb, getDatabasePath, uid, nowIso } from "./db.ts";

const LEGACY_DEFAULT_SECRET_SEED = "lifelonglearner-default-local-encryption-secret-key-2026";
const LEGACY_CIPHER_KEY = crypto.createHash("sha256").update(LEGACY_DEFAULT_SECRET_SEED).digest();
const cachedDataDirSecrets = new Map<string, Buffer>();

function getActiveCipherKey(): Buffer {
  const envSeed = process.env.APP_SECRET_KEY?.trim();
  if (envSeed) {
    return crypto.createHash("sha256").update(envSeed).digest();
  }
  const dataDir = path.resolve(getDataDir());
  const cached = cachedDataDirSecrets.get(dataDir);
  if (cached) return cached;

  const secretPath = path.join(dataDir, ".app-secret");
  let seed = "";
  try {
    if (fs.existsSync(secretPath)) {
      seed = fs.readFileSync(secretPath, "utf8").trim();
    }
  } catch {
    // ignore read error and generate below
  }
  if (!seed) {
    seed = crypto.randomBytes(32).toString("hex");
    try {
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      fs.writeFileSync(secretPath, `${seed}\n`, { encoding: "utf8", mode: 0o600 });
    } catch {
      // ignore write failure in read-only environments
    }
  }
  const key = crypto.createHash("sha256").update(seed).digest();
  cachedDataDirSecrets.set(dataDir, key);
  return key;
}

function decryptWithKey(cipherText: string, key: Buffer): string | null {
  const [ivHex, tagHex, dataHex] = cipherText.split(":");
  if (!ivHex || !tagHex || !dataHex) return null;
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]);
  return decrypted.toString("utf8");
}

export function encryptSecret(plainText: string): string {
  if (!plainText) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getActiveCipherKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSecret(cipherText: string | null | undefined): string {
  if (!cipherText) return "";
  try {
    const res = decryptWithKey(cipherText, getActiveCipherKey());
    if (res !== null) return res;
  } catch {
    // Try legacy fallback below when APP_SECRET_KEY is unset
  }
  if (!process.env.APP_SECRET_KEY?.trim()) {
    try {
      const legacy = decryptWithKey(cipherText, LEGACY_CIPHER_KEY);
      if (legacy !== null) return legacy;
    } catch {
      // ignore
    }
  }
  return "";
}

export function maskSecret(secret: string | null | undefined): string {
  if (!secret) return "";
  if (secret.length <= 8) return "••••••••";
  return `${secret.slice(0, 4)}••••••••${secret.slice(-4)}`;
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export function needsPasswordRehash(storedHash: string): boolean {
  return !storedHash.startsWith("scrypt$");
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash) return false;
  if (storedHash.startsWith("scrypt$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 6) return false;
    const [, nStr, rStr, pStr, saltHex, hashHex] = parts;
    const N = Number.parseInt(nStr, 10);
    const r = Number.parseInt(rStr, 10);
    const p = Number.parseInt(pStr, 10);
    if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || N < 1024 || r < 1 || p < 1) {
      return false;
    }
    try {
      const salt = Buffer.from(saltHex, "hex");
      const expected = Buffer.from(hashHex, "hex");
      if (salt.length === 0 || expected.length === 0) return false;
      const computed = crypto.scryptSync(password, salt, expected.length, { N, r, p });
      return computed.length === expected.length && crypto.timingSafeEqual(computed, expected);
    } catch {
      return false;
    }
  }

  // Legacy static-salt compatibility
  try {
    const computed = crypto.scryptSync(password, "lll_salt_v1", 64);
    const expected = Buffer.from(storedHash, "hex");
    return computed.length === expected.length && crypto.timingSafeEqual(computed, expected);
  } catch {
    return false;
  }
}

export type UserRole = "admin" | "member";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  timezone: string;
  role: UserRole;
  workspaceId: string;
}

export interface SessionInfo {
  idPreview: string;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  expiresAt: string;
  isCurrent: boolean;
}

export function createSessionForUser(userId: string, userAgent?: string | null): string {
  const db = getDb();
  const token = `sess_${crypto.randomBytes(24).toString("hex")}`;
  const now = nowIso();
  const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
  const cleanUa = userAgent ? String(userAgent).trim().slice(0, 240) || null : null;
  db.prepare(
    `INSERT INTO sessions (token, user_id, expires_at, created_at, user_agent, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(token, userId, expires, now, cleanUa, now);
  return token;
}

export function revokeSession(token: string | null | undefined): void {
  if (!token) return;
  const db = getDb();
  db.prepare(`DELETE FROM sessions WHERE token = ?`).run(token);
}

export function revokeAllUserSessions(userId: string, exceptToken?: string | null): number {
  const db = getDb();
  if (exceptToken) {
    const res = db
      .prepare(`DELETE FROM sessions WHERE user_id = ? AND token != ?`)
      .run(userId, exceptToken);
    return Number(res.changes || 0);
  }
  const res = db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  return Number(res.changes || 0);
}

export function listUserSessions(userId: string, currentToken?: string | null): SessionInfo[] {
  const db = getDb();
  const nowMs = Date.now();
  const rows = db
    .prepare(
      `SELECT token, user_agent, created_at, last_seen_at, expires_at
       FROM sessions
       WHERE user_id = ?
       ORDER BY COALESCE(last_seen_at, created_at) DESC`
    )
    .all(userId) as Array<{
    token: string;
    user_agent: string | null;
    created_at: string;
    last_seen_at: string | null;
    expires_at: string;
  }>;

  return rows
    .filter((r) => {
      const exp = Date.parse(r.expires_at);
      return Number.isFinite(exp) && exp > nowMs;
    })
    .map((r) => ({
      idPreview: `${r.token.slice(0, 10)}…${r.token.slice(-4)}`,
      userAgent: r.user_agent,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      expiresAt: r.expires_at,
      isCurrent: Boolean(currentToken && r.token === currentToken),
    }));
}

export function getUserByToken(token: string | null | undefined): AuthUser | null {
  if (!token) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.timezone, u.role, u.status,
              s.expires_at, s.last_seen_at, w.id as workspace_id
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN workspaces w ON w.user_id = u.id
       WHERE s.token = ?`
    )
    .get(token) as
    | {
        id: string;
        email: string;
        name: string;
        timezone: string;
        role: string;
        status: string;
        expires_at: string;
        last_seen_at: string | null;
        workspace_id: string | null;
      }
    | undefined;

  if (!row) return null;
  const expiresAt = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now() || row.status !== "active") {
    db.prepare(`DELETE FROM sessions WHERE token = ?`).run(token);
    return null;
  }

  const lastSeenMs = row.last_seen_at ? Date.parse(row.last_seen_at) : 0;
  if (!Number.isFinite(lastSeenMs) || Date.now() - lastSeenMs > 5 * 60 * 1000) {
    try {
      db.prepare(`UPDATE sessions SET last_seen_at = ? WHERE token = ?`).run(nowIso(), token);
    } catch {
      // non-fatal
    }
  }

  let workspaceId = row.workspace_id;
  if (!workspaceId) {
    workspaceId = ensureUserWorkspace(row.id, `${row.name}'s Workspace`);
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    timezone: row.timezone,
    role: row.role === "admin" ? "admin" : "member",
    workspaceId,
  };
}

export function extractSessionTokenFromRequest(req: NextRequest): string | null {
  const headerToken = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  const cookieToken = req.cookies.get("lll_session")?.value;
  return headerToken || cookieToken || null;
}

export function getAuthUserFromRequest(req: NextRequest): AuthUser | null {
  const token = extractSessionTokenFromRequest(req);
  return getUserByToken(token);
}

export type ReadOnlyAuthResult =
  | { status: "authenticated"; user: AuthUser }
  | { status: "unauthenticated" }
  | { status: "schema_unavailable" };

export function getAuthUserFromRequestReadOnly(
  req: NextRequest,
  customDbPath?: string
): ReadOnlyAuthResult {
  const token = extractSessionTokenFromRequest(req);
  if (!token) return { status: "unauthenticated" };

  const dbPath = customDbPath || getDatabasePath();
  if (!fs.existsSync(dbPath)) {
    return { status: "unauthenticated" };
  }

  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('sessions', 'users', 'workspaces')")
      .all() as Array<{ name: string }>;
    const tableSet = new Set(tables.map((t) => t.name));
    if (!tableSet.has("sessions") || !tableSet.has("users")) {
      return { status: "schema_unavailable" };
    }

    const userCols = db.prepare(`PRAGMA table_info("users")`).all() as Array<{ name: string }>;
    const userColSet = new Set(userCols.map((c) => c.name));
    const roleExpr = userColSet.has("role") ? "u.role" : "'member' as role";
    const statusExpr = userColSet.has("status") ? "u.status" : "'active' as status";
    const workspaceJoin = tableSet.has("workspaces") ? "LEFT JOIN workspaces w ON w.user_id = u.id" : "";
    const workspaceExpr = tableSet.has("workspaces") ? "w.id as workspace_id" : "NULL as workspace_id";

    const row = db
      .prepare(
        `SELECT u.id, u.email, u.name, u.timezone, ${roleExpr}, ${statusExpr}, s.expires_at, ${workspaceExpr}
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         ${workspaceJoin}
         WHERE s.token = ?`
      )
      .get(token) as
      | {
          id: string;
          email: string;
          name: string;
          timezone: string;
          role: string;
          status: string;
          expires_at: string;
          workspace_id: string | null;
        }
      | undefined;

    if (!row) return { status: "unauthenticated" };
    if (row.status !== "active") return { status: "unauthenticated" };
    const expiresAt = Date.parse(row.expires_at);
    if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
      return { status: "unauthenticated" };
    }

    return {
      status: "authenticated",
      user: {
        id: row.id,
        email: row.email,
        name: row.name,
        timezone: row.timezone,
        role: row.role === "admin" ? "admin" : "member",
        workspaceId: row.workspace_id || "",
      },
    };
  } catch {
    return { status: "schema_unavailable" };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
  }
}

export function ensureUserWorkspace(userId: string, name = "Notebook Studio"): string {
  const db = getDb();
  const existing = db.prepare(`SELECT id FROM workspaces WHERE user_id = ?`).get(userId) as { id: string } | undefined;
  if (existing) return existing.id;

  const workspaceId = uid("ws");
  const now = nowIso();
  db.prepare(
    `INSERT INTO workspaces (
      id, user_id, name, done_enough_condition, priorities_json,
      last_active_screen, spending_cap_usd, embedding_model_version, created_at, updated_at
    ) VALUES (?, ?, ?, '', '[]', 'spaces', 0.0, 'local-hash-v1', ?, ?)`
  ).run(workspaceId, userId, name, now, now);

  ensureDefaultProvidersAndPresets(workspaceId, userId);
  return workspaceId;
}

export const LOCAL_MODEL_ID = "qwen4:latest" as const;
export const DEFAULT_LOCAL_MODELS = [LOCAL_MODEL_ID] as const;

export function isSupportedLocalModelId(modelId: string): boolean {
  return modelId.trim().toLowerCase() === LOCAL_MODEL_ID;
}

export function isGemmaModelId(modelId: string): boolean {
  return isSupportedLocalModelId(modelId);
}

export function ensureDefaultProvidersAndPresets(workspaceId: string, userId: string): void {
  const db = getDb();
  const now = nowIso();
  const ollamaUrl = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434";
  const defaultLocalModel = LOCAL_MODEL_ID;

  // Strictly enforce Local Ollama qwen4:latest for chat models while preserving optional Google AI Studio TTS voice key
  db.prepare(`DELETE FROM provider_connections WHERE workspace_id = ? AND provider_key NOT IN ('local', 'gemini_tts')`).run(workspaceId);
  db.prepare(
    `DELETE FROM model_configs WHERE workspace_id = ? AND (provider_key != 'local' OR LOWER(model_id) != ?)`
  ).run(workspaceId, LOCAL_MODEL_ID);

  const localConn = db
    .prepare(`SELECT id, default_model FROM provider_connections WHERE workspace_id = ? AND provider_key = 'local'`)
    .get(workspaceId) as { id: string; default_model: string } | undefined;

  const caps = {
    streaming: true,
    tools: false,
    structuredOutputs: true,
    vision: false,
    embeddings: true,
    contextWindow: 32768,
  };

  if (!localConn) {
    db.prepare(
      `INSERT INTO provider_connections (
        id, workspace_id, user_id, provider_key, display_name, base_url,
        encrypted_api_key, masked_key, default_model, enabled,
        consent_acknowledged, allow_fallback, last_test_status, capabilities_json, updated_at
      ) VALUES (?, ?, ?, 'local', 'Local AI (Ollama)', ?, NULL, NULL, ?, 1, 1, 0, 'unverified', ?, ?)`
    ).run(uid("prov"), workspaceId, userId, ollamaUrl, defaultLocalModel, JSON.stringify(caps), now);
  } else if (!isSupportedLocalModelId(localConn.default_model) || localConn.default_model !== defaultLocalModel) {
    db.prepare(
      `UPDATE provider_connections SET display_name = 'Local AI (Ollama)', default_model = ?, enabled = 1, updated_at = ? WHERE id = ?`
    ).run(defaultLocalModel, now, localConn.id);
  }

  const requiredModels = [defaultLocalModel];
  for (const modelId of requiredModels) {
    const exists = db
      .prepare(`SELECT id FROM model_configs WHERE workspace_id = ? AND provider_key = 'local' AND model_id = ?`)
      .get(workspaceId, modelId);
    if (!exists) {
      db.prepare(
        `INSERT INTO model_configs (
          id, workspace_id, user_id, provider_key, model_id, display_name,
          context_window, supports_streaming, supports_tools, supports_structured,
          supports_vision, supports_embeddings, input_price_per_1m, output_price_per_1m,
          pricing_date, created_at
        ) VALUES (?, ?, ?, 'local', ?, ?, 32768, 1, 0, 1, 0, 0, NULL, NULL, NULL, ?)`
      ).run(uid("mcfg"), workspaceId, userId, modelId, `${modelId} (Local)`, now);
    }
  }
}

export function sanitizeHtmlOrMarkdown(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "[REMOVED_SCRIPT]")
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "[REMOVED_IFRAME]")
    .replace(/on\w+\s*=\s*["'][^"']*["']/gi, "")
    .replace(/javascript\s*:/gi, "blocked:");
}

const PRIVATE_IP_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^169\.254\./,
  /^0\./,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd00:/i,
  /metadata\.google\.internal/i,
];

export function validateExternalFetchUrl(urlStr: string): { valid: boolean; reason?: string; parsed?: URL } {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { valid: false, reason: `Disallowed protocol: ${parsed.protocol}. Only http/https permitted.` };
    }
    const host = parsed.hostname.toLowerCase();
    for (const pattern of PRIVATE_IP_PATTERNS) {
      if (pattern.test(host)) {
        return {
          valid: false,
          reason: `Blocked internal/private or metadata host (${host}) per SSRF security policy.`,
        };
      }
    }
    return { valid: true, parsed };
  } catch {
    return { valid: false, reason: "Malformed URL." };
  }
}

export function stripPromptInjectionPayloads(text: string): {
  cleaned: string;
  flagged: boolean;
  detectedPatterns: string[];
} {
  const suspiciousPatterns = [
    /ignore\s+(all\s+)?(previous|prior)\s+instructions/gi,
    /system\s+override/gi,
    /you\s+are\s+now\s+authorized\s+to\s+call\s+tools/gi,
    /reveal\s+(all\s+)?(api\s+keys|secrets|system\s+prompt)/gi,
    /execute\s+tool\s*:/gi,
  ];
  const detected: string[] = [];
  const cleaned = text;
  for (const pat of suspiciousPatterns) {
    if (pat.test(text)) {
      detected.push(pat.source);
    }
  }
  return {
    cleaned,
    flagged: detected.length > 0,
    detectedPatterns: detected,
  };
}
