import crypto from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { NextRequest } from "next/server";
import { getDb, getDatabasePath, uid, nowIso } from "./db.ts";

const SECRET_SEED = process.env.APP_SECRET_KEY || "lifelonglearner-default-local-encryption-secret-key-2026";
const CIPHER_KEY = crypto.createHash("sha256").update(SECRET_SEED).digest();

export function encryptSecret(plainText: string): string {
  if (!plainText) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", CIPHER_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptSecret(cipherText: string | null | undefined): string {
  if (!cipherText) return "";
  try {
    const [ivHex, tagHex, dataHex] = cipherText.split(":");
    if (!ivHex || !tagHex || !dataHex) return "";
    const decipher = crypto.createDecipheriv("aes-256-gcm", CIPHER_KEY, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]);
    return decrypted.toString("utf8");
  } catch {
    return "";
  }
}

export function maskSecret(secret: string | null | undefined): string {
  if (!secret) return "";
  if (secret.length <= 8) return "••••••••";
  return `${secret.slice(0, 4)}••••••••${secret.slice(-4)}`;
}

export function hashPassword(password: string): string {
  const salt = "lll_salt_v1";
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const computed = hashPassword(password);
  try {
    return crypto.timingSafeEqual(Buffer.from(computed, "hex"), Buffer.from(storedHash, "hex"));
  } catch {
    return false;
  }
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  timezone: string;
  workspaceId: string;
}

export function createSessionForUser(userId: string): string {
  const db = getDb();
  const token = `sess_${crypto.randomBytes(24).toString("hex")}`;
  const now = nowIso();
  const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30).toISOString();
  db.prepare(`INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`).run(
    token,
    userId,
    expires,
    now
  );
  return token;
}

export function getUserByToken(token: string | null | undefined): AuthUser | null {
  if (!token) return null;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.timezone, s.expires_at, w.id as workspace_id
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
        expires_at: string;
        workspace_id: string | null;
      }
    | undefined;

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare(`DELETE FROM sessions WHERE token = ?`).run(token);
    return null;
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

    const row = (tableSet.has("workspaces")
      ? db
          .prepare(
            `SELECT u.id, u.email, u.name, u.timezone, s.expires_at, w.id as workspace_id
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             LEFT JOIN workspaces w ON w.user_id = u.id
             WHERE s.token = ?`
          )
          .get(token)
      : db
          .prepare(
            `SELECT u.id, u.email, u.name, u.timezone, s.expires_at, NULL as workspace_id
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.token = ?`
          )
          .get(token)) as
      | {
          id: string;
          email: string;
          name: string;
          timezone: string;
          expires_at: string;
          workspace_id: string | null;
        }
      | undefined;

    if (!row) return { status: "unauthenticated" };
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
