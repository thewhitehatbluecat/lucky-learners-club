import { getDb, uid, nowIso } from "./db.ts";
import {
  hashPassword,
  ensureUserWorkspace,
  type AuthUser,
  type UserRole,
  createSessionForUser,
} from "./security.ts";

/**
 * Ensures a newly created or unpopulated user workspace has a clean starter notebook
 * and welcome note if they have zero active spaces.
 */
export function ensureStarterNotebookForUser(userId: string, workspaceId: string): void {
  const db = getDb();
  const now = nowIso();
  const spaceCount = db
    .prepare(`SELECT COUNT(*) as c FROM spaces WHERE workspace_id = ? AND user_id = ? AND trashed_at IS NULL`)
    .get(workspaceId, userId) as { c: number };

  if (spaceCount.c === 0) {
    const notebookId = uid("spc");
    db.prepare(
      `INSERT INTO spaces (
        id, workspace_id, user_id, name, template_type, description,
        local_only, active_tab, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'study_research', ?, 1, 'pages', ?, ?)`
    ).run(
      notebookId,
      workspaceId,
      userId,
      "My First Notebook",
      "Upload PDFs, add YouTube links, take notes, and study with your local AI models.",
      now,
      now
    );

    const welcomeNote = [
      "# Welcome to Local Learners Club",
      "",
      "Your workspace is streamlined into three focused panes powered **100% by your local AI model** (`qwen4:latest`):",
      "",
      "1. **Sources (Left)** — Click **+ Add** to upload a PDF, Markdown, or text file, pull a YouTube transcript, or paste notes/articles.",
      "2. **Notes & Study (Center)** — Write clean Markdown notes, listen hands-free with the Speechify-style Follow-Along Reader, or switch to **Study & Quiz** to generate practice questions from your sources.",
      "3. **Ask Lucky (Right)** — Chat with your local agent grounded in your checked sources or active PDF page(s). Click any citation chip to jump straight to the exact passage, or click **Save as Note** to keep useful answers.",
    ].join("\n");

    const blocks = [{ id: uid("blk"), type: "text", content: welcomeNote }];
    db.prepare(
      `INSERT INTO pages (
        id, workspace_id, space_id, user_id, title, icon, blocks_json, plain_text, revision, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'Getting Started', 'FileText', ?, ?, 1, ?, ?)`
    ).run(uid("page"), workspaceId, notebookId, userId, JSON.stringify(blocks), welcomeNote, now, now);

    db.prepare(`UPDATE workspaces SET last_active_space_id = ? WHERE id = ?`).run(notebookId, workspaceId);
  }
}

export async function ensureDemoUserAndSeed(): Promise<{ user: AuthUser; token: string }> {
  const db = getDb();
  const now = nowIso();

  // Reuse existing primary user if connecting to an already-populated database file
  let userRow = db
    .prepare(`SELECT id, email, name, timezone, role FROM users ORDER BY created_at ASC LIMIT 1`)
    .get() as { id: string; email: string; name: string; timezone: string; role: string } | undefined;

  if (!userRow) {
    const userId = uid("usr");
    const email = "local@lifelonglearner.local";
    const name = "Local Studio";
    const role: UserRole = "admin";
    db.prepare(
      `INSERT INTO users (id, email, name, password_hash, timezone, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'America/New_York', ?, 'active', ?, ?)`
    ).run(userId, email, name, hashPassword("local-studio"), role, now, now);
    userRow = {
      id: userId,
      email,
      name,
      timezone: "America/New_York",
      role,
    };
  }

  const workspaceId = ensureUserWorkspace(userRow.id, "Notebook Studio");
  ensureStarterNotebookForUser(userRow.id, workspaceId);

  const token = createSessionForUser(userRow.id);
  return {
    user: {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      timezone: userRow.timezone,
      role: userRow.role === "admin" ? "admin" : "member",
      workspaceId,
    },
    token,
  };
}
