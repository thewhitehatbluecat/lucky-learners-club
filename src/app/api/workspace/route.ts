import os from "node:os";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import {
  formatFriendlyPath,
  getDatabasePath,
  getDefaultDatabasePath,
  getDb,
  nowIso,
  uid,
} from "@/lib/db";
import {
  ensureDefaultProvidersAndPresets,
  getAuthUserFromRequest,
  isGemmaModelId,
  LOCAL_MODEL_ID,
  sanitizeHtmlOrMarkdown,
  type AuthUser,
} from "@/lib/security";
import { ensureDemoUserAndSeed } from "@/lib/seed-data";
import { permanentlyDeleteSource } from "@/lib/ingestion";
import {
  exportSpaceAsMarkdown,
  exportWorkspaceBundle,
  importWorkspaceBundle,
} from "@/lib/portability";
import { generateQuizItemsWithGemma, testProviderConnection } from "@/lib/providers";
import { retrieveAuthorizedEvidence } from "@/lib/retrieval";
import { readPersonalization } from "@/lib/personalization";
import { getActiveSourceSpaceLinks } from "@/lib/source-links";
import { normalizeNoteStatus } from "@/lib/note-properties";
import { SchemaUpgradeError } from "@/lib/migrations";
import { diagnoseUpgradeFailure } from "@/lib/schema-diagnostics";
import {
  computeNextSm2,
  mergeQuestionSrsIntoJson,
  parseQuestionSrs,
  type Sm2Rating,
} from "@/lib/spaced-repetition";
import { chunkPlainOrMarkdown } from "@/lib/ingestion";

/** Syncs the topic-level `review_schedules` row from all per-card SM-2 schedules in that topic. */
function syncTopicReviewSchedule(
  db: ReturnType<typeof getDb>,
  userId: string,
  topicId: string,
  spaceId: string,
  now: string
) {
  const rows = db
    .prepare(
      `SELECT option_explanations_json, in_missed_queue FROM questions WHERE topic_id = ? AND user_id = ?`
    )
    .all(topicId, userId) as Array<{ option_explanations_json: string; in_missed_queue: number }>;

  if (rows.length === 0) return;

  let earliestDue = new Date(Date.now() + 365 * 86400 * 1000).toISOString();
  let minInterval = 365;
  let totalReps = 0;
  let easeSum = 0;

  for (const r of rows) {
    const srs = parseQuestionSrs(r.option_explanations_json, r.in_missed_queue);
    const due = srs.nextDueAt || now;
    if (due < earliestDue) earliestDue = due;
    if (srs.intervalDays < minInterval) minInterval = srs.intervalDays;
    totalReps += srs.repetitionCount;
    easeSum += srs.easeFactor;
  }

  const avgEase = Number((easeSum / rows.length).toFixed(2));
  const intervalDays = Math.max(1, minInterval);
  const avgReps = Math.round(totalReps / rows.length);

  db.prepare(
    `INSERT INTO review_schedules (
      id, topic_id, space_id, user_id, interval_days, repetition_count,
      ease_factor, next_due_at, timezone, manual_override, last_reviewed_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'America/New_York', 0, ?, ?)
    ON CONFLICT(topic_id) DO UPDATE SET
      interval_days = excluded.interval_days,
      repetition_count = excluded.repetition_count,
      ease_factor = excluded.ease_factor,
      next_due_at = excluded.next_due_at,
      last_reviewed_at = excluded.last_reviewed_at,
      updated_at = excluded.updated_at`
  ).run(
    uid("rev"),
    topicId,
    spaceId,
    userId,
    intervalDays,
    avgReps,
    avgEase,
    earliestDue,
    now,
    now
  );
}

function normalizePageMarkdown(page: Record<string, unknown>): string {
  const plain = typeof page.plain_text === "string" ? page.plain_text.trim() : "";
  try {
    const blocks = JSON.parse(String(page.blocks_json || "[]")) as Array<{
      type?: string;
      content?: string;
      checked?: boolean;
      details?: string;
    }>;
    if (Array.isArray(blocks) && blocks.length > 0) {
      if (blocks.length === 1 && blocks[0].type === "text") {
        return String(blocks[0].content || plain);
      }
      const rendered = blocks
        .map((b) => {
          const text = String(b.content || "").trim();
          if (!text) return "";
          if (b.type === "heading") return text.startsWith("#") ? text : `## ${text}`;
          if (b.type === "checkbox") return `- [${b.checked ? "x" : " "}] ${text}`;
          if (b.type === "list") return text.startsWith("- ") ? text : `- ${text}`;
          if (b.type === "quote" || b.type === "callout") return `> ${text.replace(/\n/g, "\n> ")}`;
          if (b.type === "code") return `\`\`\`\n${text}\n\`\`\``;
          if (b.type === "toggle") return `### ${text}\n${b.details || ""}`.trim();
          return text;
        })
        .filter(Boolean)
        .join("\n\n");
      if (rendered) return rendered;
    }
  } catch {
    // fallback to plain_text
  }
  return plain;
}

export async function GET(req: NextRequest) {
  try {
    let user = getAuthUserFromRequest(req);
    let newSessionToken = "";
    if (!user) {
      const demo = await ensureDemoUserAndSeed();
      user = demo.user;
      newSessionToken = demo.token;
    }

    ensureDefaultProvidersAndPresets(user.workspaceId, user.id);
    const db = getDb();

    const workspace = db
      .prepare(`SELECT * FROM workspaces WHERE id = ? AND user_id = ?`)
      .get(user.workspaceId, user.id) as Record<string, unknown> | undefined;

    const notebooks = db
      .prepare(
        `SELECT * FROM spaces WHERE workspace_id = ? AND user_id = ? AND trashed_at IS NULL ORDER BY created_at ASC`
      )
      .all(user.workspaceId, user.id);

    const rawPages = db
      .prepare(
        `SELECT * FROM pages WHERE workspace_id = ? AND user_id = ? AND trashed_at IS NULL ORDER BY updated_at DESC`
      )
      .all(user.workspaceId, user.id) as Array<Record<string, unknown>>;

    const pages = rawPages.map((p) => ({
      ...p,
      markdown: normalizePageMarkdown(p),
    }));

    const rawSources = db
      .prepare(
        `SELECT * FROM sources WHERE workspace_id = ? AND user_id = ? AND trashed_at IS NULL ORDER BY updated_at DESC`
      )
      .all(user.workspaceId, user.id) as Array<Record<string, unknown>>;

    const sources = rawSources.map((s) => ({
      ...s,
      friendly_local_path:
        typeof s.local_file_path === "string" && s.local_file_path
          ? formatFriendlyPath(s.local_file_path)
          : null,
    }));

    const isLight = req.nextUrl.searchParams.get("light") === "1";
    const sourceChunks = isLight
      ? []
      : db
          .prepare(
            `SELECT id, source_id, source_version_id, version, chunk_index, evidence_id, content, page_number, section_heading, timestamp_start, timestamp_end
             FROM source_chunks WHERE workspace_id = ? AND user_id = ? ORDER BY version DESC, chunk_index ASC`
          )
          .all(user.workspaceId, user.id);

    const sourceSpaceLinks = getActiveSourceSpaceLinks(user.workspaceId, user.id);

    const citations = db
      .prepare(`SELECT * FROM citations WHERE workspace_id = ? AND user_id = ? ORDER BY created_at DESC`)
      .all(user.workspaceId, user.id);

    const conversations = db
      .prepare(`SELECT * FROM conversations WHERE workspace_id = ? AND user_id = ? ORDER BY updated_at DESC`)
      .all(user.workspaceId, user.id);

    const messages = db
      .prepare(
        `SELECT m.* FROM messages m
         JOIN conversations c ON c.id = m.conversation_id
         WHERE c.workspace_id = ? AND m.user_id = ? ORDER BY m.created_at ASC`
      )
      .all(user.workspaceId, user.id);

    const localConn = db
      .prepare(
        `SELECT base_url, default_model, last_test_status, last_test_message, updated_at
         FROM provider_connections WHERE workspace_id = ? AND user_id = ? AND provider_key = 'local' LIMIT 1`
      )
      .get(user.workspaceId, user.id) as
      | {
          base_url: string;
          default_model: string;
          last_test_status: string;
          last_test_message: string | null;
          updated_at: string;
        }
      | undefined;

    const studyTopics = db
      .prepare(`SELECT * FROM study_topics WHERE workspace_id = ? AND user_id = ? ORDER BY order_index ASC`)
      .all(user.workspaceId, user.id);

    const rawQuestions = db
      .prepare(
        `SELECT q.* FROM questions q
         JOIN study_topics st ON st.id = q.topic_id
         WHERE st.workspace_id = ? AND q.user_id = ? ORDER BY q.id DESC`
      )
      .all(user.workspaceId, user.id) as Array<Record<string, unknown>>;

    const attempts = db
      .prepare(
        `SELECT a.* FROM attempts a
         JOIN study_topics st ON st.id = a.topic_id
         WHERE st.workspace_id = ? AND a.user_id = ? ORDER BY a.created_at DESC`
      )
      .all(user.workspaceId, user.id);

    const activeDb = getDatabasePath();
    const defaultDb = getDefaultDatabasePath();

    let lanIp = "";
    try {
      const nets = os.networkInterfaces();
      for (const iface of Object.values(nets)) {
        for (const info of iface || []) {
          if (info.family === "IPv4" && !info.internal && !info.address.startsWith("169.254.")) {
            lanIp = info.address;
            break;
          }
        }
        if (lanIp) break;
      }
    } catch {
      // ignore interface lookup errors
    }
    const reqPort = req.nextUrl.port || process.env.PORT || "3000";
    const mobileAccessUrl = lanIp ? `http://${lanIp}:${reqPort}` : null;

    const res = NextResponse.json({
      user,
      personalization: readPersonalization(user.id),
      workspace,
      mobileAccessUrl,
      dbConnection: {
        dbPath: activeDb,
        friendlyPath: formatFriendlyPath(activeDb),
        isDefault: path.resolve(activeDb) === path.resolve(defaultDb),
      },
      gemma: {
        baseUrl: localConn?.base_url || "http://127.0.0.1:11434",
        defaultModel: LOCAL_MODEL_ID,
        status: localConn?.last_test_status || "unverified",
        statusMessage: localConn?.last_test_message || null,
        models: [LOCAL_MODEL_ID],
      },
      notebooks,
      pages,
      sources,
      sourceChunks,
      sourceSpaceLinks,
      citations,
      conversations,
      messages,
      studyTopics,
      questions: rawQuestions,
      attempts,
    });

    if (newSessionToken) {
      res.cookies.set("lll_session", newSessionToken, {
        httpOnly: false,
        path: "/",
        sameSite: "lax",
        maxAge: 60 * 60 * 24 * 30,
      });
    }
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (err) {
    if (err instanceof SchemaUpgradeError) {
      const diagnostics = diagnoseUpgradeFailure(err);
      return NextResponse.json(
        { error: diagnostics.error, code: "SCHEMA_UPGRADE_ERROR", diagnostics },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { error: (err as Error).message || "Could not load workspace." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(req: NextRequest) {
  let newSessionToken = "";
  const attachCookie = (res: NextResponse) => {
    if (newSessionToken) {
      res.cookies.set("lll_session", newSessionToken, {
        httpOnly: false,
        path: "/",
        sameSite: "lax",
        maxAge: 60 * 60 * 24 * 30,
      });
    }
    return res;
  };

  try {
    let user: AuthUser | null = getAuthUserFromRequest(req);
    if (!user) {
      const demo = await ensureDemoUserAndSeed();
      user = demo.user;
      newSessionToken = demo.token;
    }

    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action || "").trim();
    const db = getDb();
    const now = nowIso();

    if (action === "update_appearance") {
      if (body.theme === "dark" || body.theme === "light") {
        db.prepare(`UPDATE workspaces SET theme = ?, updated_at = ? WHERE id = ? AND user_id = ?`).run(
          body.theme,
          now,
          user.workspaceId,
          user.id
        );
      }
      if (typeof body.sidebarCollapsed === "boolean") {
        db.prepare(
          `UPDATE workspaces SET sidebar_collapsed = ?, updated_at = ? WHERE id = ? AND user_id = ?`
        ).run(body.sidebarCollapsed ? 1 : 0, now, user.workspaceId, user.id);
      }
      if (typeof body.lastActiveSpaceId === "string") {
        db.prepare(
          `UPDATE workspaces SET last_active_space_id = ?, updated_at = ? WHERE id = ? AND user_id = ?`
        ).run(body.lastActiveSpaceId, now, user.workspaceId, user.id);
      }
      return attachCookie(NextResponse.json({ ok: true }));
    }

    if (action === "create_notebook") {
      const name = String(body.name || "").trim();
      if (!name) return attachCookie(NextResponse.json({ error: "Enter a notebook name." }, { status: 400 }));
      const description = String(body.description || "").trim();
      const notebookId = uid("spc");

      db.prepare(
        `INSERT INTO spaces (
          id, workspace_id, user_id, name, template_type, description,
          local_only, active_tab, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'study_research', ?, 1, 'pages', ?, ?)`
      ).run(notebookId, user.workspaceId, user.id, name, description, now, now);

      const noteId = uid("page");
      const starterMd = `# ${name}\n\nStart writing notes here, or ask Lucky (qwen4:latest) on the right — Lucky can read both your notes and books automatically.`;
      const blocks = [{ id: uid("blk"), type: "text", content: starterMd }];
      db.prepare(
        `INSERT INTO pages (
          id, workspace_id, space_id, user_id, title, icon, blocks_json, plain_text, revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'FileText', ?, ?, 1, ?, ?)`
      ).run(noteId, user.workspaceId, notebookId, user.id, `${name} Notes`, JSON.stringify(blocks), starterMd, now, now);

      db.prepare(`UPDATE workspaces SET last_active_space_id = ?, updated_at = ? WHERE id = ?`).run(
        notebookId,
        now,
        user.workspaceId
      );

      return attachCookie(NextResponse.json({ ok: true, notebookId, noteId }));
    }

    if (action === "update_notebook") {
      const notebookId = String(body.notebookId || "");
      const name = String(body.name || "").trim();
      const description = body.description !== undefined ? String(body.description).trim() : undefined;
      if (!name) return attachCookie(NextResponse.json({ error: "Notebook name cannot be empty." }, { status: 400 }));

      if (description !== undefined) {
        db.prepare(
          `UPDATE spaces SET name = ?, description = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND user_id = ?`
        ).run(name, description, now, notebookId, user.workspaceId, user.id);
      } else {
        db.prepare(
          `UPDATE spaces SET name = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND user_id = ?`
        ).run(name, now, notebookId, user.workspaceId, user.id);
      }
      return attachCookie(NextResponse.json({ ok: true }));
    }

    if (action === "delete_notebook") {
      const notebookId = String(body.notebookId || "");
      const countRow = db
        .prepare(`SELECT COUNT(*) as c FROM spaces WHERE workspace_id = ? AND user_id = ? AND trashed_at IS NULL`)
        .get(user.workspaceId, user.id) as { c: number };
      if (countRow.c <= 1) {
        return attachCookie(
          NextResponse.json({ error: "Keep at least one active notebook in your studio." }, { status: 400 })
        );
      }
      db.prepare(
        `UPDATE spaces SET trashed_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND user_id = ?`
      ).run(now, now, notebookId, user.workspaceId, user.id);
      return attachCookie(NextResponse.json({ ok: true }));
    }

    if (action === "create_note") {
      const notebookId = String(body.notebookId || "");
      const title = String(body.title || "Untitled Note").trim() || "Untitled Note";
      const content = sanitizeHtmlOrMarkdown(String(body.content ?? ""));
      const status = body.status !== undefined ? normalizeNoteStatus(body.status) : "in_progress";
      const category =
        typeof body.category === "string" && body.category.trim()
          ? body.category.trim().slice(0, 48)
          : "Study";
      const noteDate =
        typeof body.noteDate === "string" && body.noteDate.trim()
          ? body.noteDate.trim().slice(0, 20)
          : new Date().toISOString().slice(0, 10);
      const noteId = uid("page");
      const blocks = [{ id: uid("blk"), type: "text", content }];
      db.prepare(
        `INSERT INTO pages (
          id, workspace_id, space_id, user_id, title, icon, status, category, note_date,
          blocks_json, plain_text, revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'FileText', ?, ?, ?, ?, ?, 1, ?, ?)`
      ).run(
        noteId,
        user.workspaceId,
        notebookId,
        user.id,
        title,
        status,
        category,
        noteDate,
        JSON.stringify(blocks),
        content,
        now,
        now
      );
      return attachCookie(NextResponse.json({ ok: true, noteId }));
    }

    if (action === "update_note_meta") {
      const noteId = String(body.noteId || "");
      const existing = db
        .prepare(
          `SELECT id, title, status, category, note_date FROM pages WHERE id = ? AND workspace_id = ? AND user_id = ? AND trashed_at IS NULL`
        )
        .get(noteId, user.workspaceId, user.id) as
        | {
            id: string;
            title: string;
            status: string | null;
            category: string | null;
            note_date: string | null;
          }
        | undefined;
      if (!existing) {
        return attachCookie(NextResponse.json({ error: "Note not found." }, { status: 404 }));
      }
      const nextTitle =
        typeof body.title === "string" && body.title.trim() ? body.title.trim() : existing.title;
      const nextStatus =
        body.status !== undefined
          ? normalizeNoteStatus(body.status)
          : normalizeNoteStatus(existing.status);
      const nextCategory =
        typeof body.category === "string" && body.category.trim()
          ? body.category.trim().slice(0, 48)
          : existing.category || "Study";
      const nextDate =
        body.noteDate !== undefined
          ? typeof body.noteDate === "string" && body.noteDate.trim()
            ? body.noteDate.trim().slice(0, 20)
            : null
          : existing.note_date;

      db.prepare(
        `UPDATE pages SET title = ?, status = ?, category = ?, note_date = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ? AND user_id = ?`
      ).run(nextTitle, nextStatus, nextCategory, nextDate, now, noteId, user.workspaceId, user.id);
      return attachCookie(
        NextResponse.json({
          ok: true,
          noteId,
          title: nextTitle,
          status: nextStatus,
          category: nextCategory,
          noteDate: nextDate,
          updatedAt: now,
        })
      );
    }

    if (action === "save_note") {
      const noteId = String(body.noteId || "");
      const title = String(body.title || "Untitled Note").trim() || "Untitled Note";
      const content = sanitizeHtmlOrMarkdown(String(body.content ?? ""));
      const existing = db
        .prepare(
          `SELECT revision, status, category, note_date FROM pages WHERE id = ? AND workspace_id = ? AND user_id = ? AND trashed_at IS NULL`
        )
        .get(noteId, user.workspaceId, user.id) as
        | { revision: number; status: string | null; category: string | null; note_date: string | null }
        | undefined;
      if (!existing) {
        return attachCookie(NextResponse.json({ error: "Note not found." }, { status: 404 }));
      }
      const nextRev = existing.revision + 1;
      const nextStatus =
        body.status !== undefined
          ? normalizeNoteStatus(body.status)
          : normalizeNoteStatus(existing.status);
      const nextCategory =
        typeof body.category === "string" && body.category.trim()
          ? body.category.trim().slice(0, 48)
          : existing.category || "Study";
      const nextDate =
        body.noteDate !== undefined
          ? typeof body.noteDate === "string" && body.noteDate.trim()
            ? body.noteDate.trim().slice(0, 20)
            : null
          : existing.note_date;
      const blocks = [{ id: uid("blk"), type: "text", content }];
      db.prepare(
        `UPDATE pages SET title = ?, status = ?, category = ?, note_date = ?, blocks_json = ?, plain_text = ?, revision = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ? AND user_id = ?`
      ).run(
        title,
        nextStatus,
        nextCategory,
        nextDate,
        JSON.stringify(blocks),
        content,
        nextRev,
        now,
        noteId,
        user.workspaceId,
        user.id
      );
      return attachCookie(NextResponse.json({ ok: true, revision: nextRev, updatedAt: now }));
    }

    if (action === "delete_note") {
      const noteId = String(body.noteId || "");
      db.prepare(
        `UPDATE pages SET trashed_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND user_id = ?`
      ).run(now, now, noteId, user.workspaceId, user.id);
      return attachCookie(NextResponse.json({ ok: true }));
    }

    if (action === "link_source") {
      const sourceId = String(body.sourceId || "");
      const notebookId = String(body.notebookId || "");
      db.prepare(
        `INSERT OR IGNORE INTO source_space_links (id, source_id, space_id, user_id, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).run(uid("ssl"), sourceId, notebookId, user.id, now);
      return attachCookie(NextResponse.json({ ok: true }));
    }

    if (action === "unlink_source") {
      const sourceId = String(body.sourceId || "");
      const notebookId = String(body.notebookId || "");
      db.prepare(`DELETE FROM source_space_links WHERE source_id = ? AND space_id = ? AND user_id = ?`).run(
        sourceId,
        notebookId,
        user.id
      );
      return attachCookie(NextResponse.json({ ok: true }));
    }

    if (action === "delete_source") {
      const sourceId = String(body.sourceId || "");
      permanentlyDeleteSource(sourceId, user.id);
      return attachCookie(NextResponse.json({ ok: true }));
    }

    if (action === "update_gemma") {
      const baseUrl = String(body.baseUrl || "http://127.0.0.1:11434").trim().replace(/\/$/, "");
      const defaultModel = String(body.defaultModel || LOCAL_MODEL_ID).trim();
      if (!isGemmaModelId(defaultModel)) {
        return attachCookie(
          NextResponse.json(
            { error: `Only the local ${LOCAL_MODEL_ID} model is supported.` },
            { status: 400 }
          )
        );
      }
      db.prepare(
        `UPDATE provider_connections SET base_url = ?, default_model = ?, updated_at = ?
         WHERE workspace_id = ? AND user_id = ? AND provider_key = 'local'`
      ).run(baseUrl, LOCAL_MODEL_ID, now, user.workspaceId, user.id);

      db.prepare(
        `DELETE FROM model_configs WHERE workspace_id = ? AND provider_key = 'local' AND LOWER(model_id) != ?`
      ).run(user.workspaceId, LOCAL_MODEL_ID);

      const exists = db
        .prepare(`SELECT id FROM model_configs WHERE workspace_id = ? AND provider_key = 'local' AND model_id = ?`)
        .get(user.workspaceId, LOCAL_MODEL_ID);
      if (!exists) {
        db.prepare(
          `INSERT INTO model_configs (
            id, workspace_id, user_id, provider_key, model_id, display_name,
            context_window, supports_streaming, supports_tools, supports_structured,
            supports_vision, supports_embeddings, input_price_per_1m, output_price_per_1m,
            pricing_date, created_at
          ) VALUES (?, ?, ?, 'local', ?, ?, 32768, 1, 0, 1, 0, 0, NULL, NULL, NULL, ?)`
        ).run(uid("mcfg"), user.workspaceId, user.id, LOCAL_MODEL_ID, `${LOCAL_MODEL_ID} (Local)`, now);
      }

      const testResult = await testProviderConnection(user.workspaceId, user.id, "local");
      return attachCookie(NextResponse.json({ ok: true, ...testResult }));
    }

    if (action === "test_gemma") {
      const testResult = await testProviderConnection(user.workspaceId, user.id, "local");
      return attachCookie(NextResponse.json({ ok: true, ...testResult }));
    }

    if (action === "generate_quiz") {
      const notebookId = String(body.notebookId || "");
      const selectedSourceIds = Array.isArray(body.selectedSourceIds)
        ? body.selectedSourceIds.map(String)
        : undefined;
      const topicFocus = body.topicFocus ? String(body.topicFocus).trim() : "";
      const count = body.count ? Number(body.count) : 4;
      const modelId = body.modelId ? String(body.modelId) : undefined;
      const useTestHarness = Boolean(body.useTestHarness);

      const retrieved = retrieveAuthorizedEvidence(topicFocus || "key concepts definitions principles", {
        userId: user.id,
        workspaceId: user.workspaceId,
        spaceId: notebookId,
        selectedSourceIds,
        includeNotes: body.includeNotes !== false,
        limit: 10,
        fallbackToSelectedChunks: true,
      });

      const generated = await generateQuizItemsWithGemma({
        workspaceId: user.workspaceId,
        modelId,
        topicFocus,
        count,
        passages: retrieved.passages,
        useTestHarness,
      });

      // Ensure a study topic container exists for this notebook
      let topicRow = db
        .prepare(`SELECT id FROM study_topics WHERE space_id = ? AND user_id = ? LIMIT 1`)
        .get(notebookId, user.id) as { id: string } | undefined;

      if (!topicRow) {
        const topicId = uid("top");
        db.prepare(
          `INSERT INTO study_topics (
            id, workspace_id, space_id, user_id, title, coverage_status, order_index,
            opened_read, demonstrated_recall, learn_summary, worked_example,
            learner_explanation, concept_outline, linked_source_ids_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'Notebook Quiz Deck', 'covered', 1, 1, 0, '', '', '', '', '[]', ?, ?)`
        ).run(topicId, user.workspaceId, notebookId, user.id, now, now);
        topicRow = { id: topicId };
      }

      const insQ = db.prepare(
        `INSERT INTO questions (
          id, topic_id, space_id, user_id, question_type, prompt, options_json,
          correct_answer, option_explanations_json, in_missed_queue,
          supporting_evidence_id, supporting_source_id, created_at
        ) VALUES (?, ?, ?, ?, 'mcq', ?, ?, ?, ?, 0, ?, ?, ?)`
      );

      for (const item of generated.items) {
        insQ.run(
          uid("qst"),
          topicRow.id,
          notebookId,
          user.id,
          item.prompt,
          JSON.stringify(item.options),
          item.correctAnswer,
          JSON.stringify({ explanation: item.explanation }),
          item.evidenceId,
          item.sourceId,
          now
        );
      }

      return attachCookie(
        NextResponse.json({
          ok: true,
          addedCount: generated.items.length,
          modelId: generated.modelId,
        })
      );
    }

    if (action === "create_quiz_question") {
      const notebookId = String(body.notebookId || "");
      const prompt = String(body.prompt || "").trim();
      const answer = String(body.correctAnswer || "").trim();
      const options = Array.isArray(body.options)
        ? body.options.map((o) => String(o).trim()).filter(Boolean)
        : [];
      const explanation = String(body.explanation || "").trim();

      if (!prompt || !answer) {
        return attachCookie(
          NextResponse.json({ error: "Enter both a question prompt and an answer." }, { status: 400 })
        );
      }

      let topicRow = db
        .prepare(`SELECT id FROM study_topics WHERE space_id = ? AND user_id = ? LIMIT 1`)
        .get(notebookId, user.id) as { id: string } | undefined;

      if (!topicRow) {
        const topicId = uid("top");
        db.prepare(
          `INSERT INTO study_topics (
            id, workspace_id, space_id, user_id, title, coverage_status, order_index,
            opened_read, demonstrated_recall, learn_summary, worked_example,
            learner_explanation, concept_outline, linked_source_ids_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'Notebook Quiz Deck', 'covered', 1, 1, 0, '', '', '', '', '[]', ?, ?)`
        ).run(topicId, user.workspaceId, notebookId, user.id, now, now);
        topicRow = { id: topicId };
      }

      const qType = options.length >= 2 ? "mcq" : "flashcard";
      const finalOpts = qType === "mcq" ? (options.includes(answer) ? options : [answer, ...options]) : [];
      const qId = uid("qst");

      db.prepare(
        `INSERT INTO questions (
          id, topic_id, space_id, user_id, question_type, prompt, options_json,
          correct_answer, option_explanations_json, in_missed_queue, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      ).run(
        qId,
        topicRow.id,
        notebookId,
        user.id,
        qType,
        prompt,
        JSON.stringify(finalOpts),
        answer,
        JSON.stringify({ explanation }),
        now
      );

      return attachCookie(NextResponse.json({ ok: true, questionId: qId }));
    }

    if (action === "submit_quiz_answer") {
      const questionId = String(body.questionId || "");
      const submittedAnswer = String(body.submittedAnswer || "").trim();
      const q = db
        .prepare(`SELECT * FROM questions WHERE id = ? AND user_id = ?`)
        .get(questionId, user.id) as
        | {
            id: string;
            topic_id: string;
            space_id: string;
            correct_answer: string;
            option_explanations_json: string;
            in_missed_queue: number;
          }
        | undefined;
      if (!q) {
        return attachCookie(NextResponse.json({ error: "Question not found." }, { status: 404 }));
      }

      const isCorrect =
        typeof body.selfAssessedCorrect === "boolean"
          ? body.selfAssessedCorrect
          : submittedAnswer.toLowerCase() === q.correct_answer.trim().toLowerCase();

      let explanation = "";
      try {
        const parsed = JSON.parse(q.option_explanations_json || "{}") as Record<string, string>;
        explanation = parsed.explanation || parsed[q.correct_answer] || "";
      } catch {
        explanation = "";
      }

      const rating: Sm2Rating =
        typeof body.rating === "number" && [1, 2, 3, 4].includes(body.rating)
          ? (body.rating as Sm2Rating)
          : isCorrect
          ? 3
          : 1;
      const prevSrs = parseQuestionSrs(q.option_explanations_json, q.in_missed_queue);
      const nextSrs = computeNextSm2(prevSrs, rating, new Date(now));
      const updatedExpJson = mergeQuestionSrsIntoJson(q.option_explanations_json, nextSrs);

      const attemptId = uid("att");
      db.prepare(
        `INSERT INTO attempts (
          id, question_id, topic_id, user_id, submitted_answer, is_correct,
          user_overridden, confidence_rating, feedback, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      ).run(
        attemptId,
        q.id,
        q.topic_id,
        user.id,
        submittedAnswer,
        isCorrect ? 1 : 0,
        rating,
        explanation || (isCorrect ? "Correct!" : `Correct answer: ${q.correct_answer}`),
        now
      );

      db.prepare(
        `UPDATE questions SET in_missed_queue = ?, option_explanations_json = ? WHERE id = ?`
      ).run(isCorrect ? 0 : 1, updatedExpJson, q.id);

      syncTopicReviewSchedule(db, user.id, q.topic_id, q.space_id, now);

      return attachCookie(
        NextResponse.json({
          ok: true,
          attemptId,
          isCorrect,
          correctAnswer: q.correct_answer,
          explanation,
          srs: nextSrs,
        })
      );
    }

    if (action === "rate_srs_card") {
      const questionId = String(body.questionId || "");
      const ratingNum = Number(body.rating);
      if (![1, 2, 3, 4].includes(ratingNum)) {
        return attachCookie(
          NextResponse.json({ error: "Rating must be 1 (Again), 2 (Hard), 3 (Good), or 4 (Easy)." }, { status: 400 })
        );
      }
      const rating = ratingNum as Sm2Rating;
      const q = db
        .prepare(`SELECT * FROM questions WHERE id = ? AND user_id = ?`)
        .get(questionId, user.id) as
        | {
            id: string;
            topic_id: string;
            space_id: string;
            correct_answer: string;
            option_explanations_json: string;
            in_missed_queue: number;
          }
        | undefined;
      if (!q) {
        return attachCookie(NextResponse.json({ error: "Card not found." }, { status: 404 }));
      }

      const prevSrs = parseQuestionSrs(q.option_explanations_json, q.in_missed_queue);
      const nextSrs = computeNextSm2(prevSrs, rating, new Date(now));
      const updatedExpJson = mergeQuestionSrsIntoJson(q.option_explanations_json, nextSrs);
      const isCorrect = rating >= 2;
      const ratingLabels: Record<Sm2Rating, string> = {
        1: "Again",
        2: "Hard",
        3: "Good",
        4: "Easy",
      };

      const attemptId = uid("att");
      db.prepare(
        `INSERT INTO attempts (
          id, question_id, topic_id, user_id, submitted_answer, is_correct,
          user_overridden, confidence_rating, feedback, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      ).run(
        attemptId,
        q.id,
        q.topic_id,
        user.id,
        `SRS: ${ratingLabels[rating]}`,
        isCorrect ? 1 : 0,
        rating,
        `Rated ${ratingLabels[rating]} · Next review in ${nextSrs.intervalDays <= 0 ? "10 min" : `${nextSrs.intervalDays}d`}.`,
        now
      );

      db.prepare(
        `UPDATE questions SET in_missed_queue = ?, option_explanations_json = ? WHERE id = ?`
      ).run(rating === 1 ? 1 : 0, updatedExpJson, q.id);

      syncTopicReviewSchedule(db, user.id, q.topic_id, q.space_id, now);

      return attachCookie(
        NextResponse.json({
          ok: true,
          attemptId,
          rating,
          isCorrect,
          srs: nextSrs,
        })
      );
    }

    if (action === "generate_cards_from_note") {
      const noteId = String(body.noteId || "").trim();
      const count = Math.max(2, Math.min(8, Number(body.count) || 4));
      const modelId = body.modelId ? String(body.modelId) : undefined;
      const cardFormat = body.cardFormat === "mcq" ? "mcq" : "flashcard";

      const page = db
        .prepare(
          `SELECT id, space_id, title, plain_text, blocks_json FROM pages
           WHERE id = ? AND workspace_id = ? AND user_id = ? AND trashed_at IS NULL`
        )
        .get(noteId, user.workspaceId, user.id) as
        | { id: string; space_id: string; title: string; plain_text: string; blocks_json: string }
        | undefined;
      if (!page) {
        return attachCookie(NextResponse.json({ error: "Note not found." }, { status: 404 }));
      }
      const md = normalizePageMarkdown(page).trim();
      if (!md) {
        return attachCookie(
          NextResponse.json({ error: "This note is empty. Add content before generating cards." }, { status: 400 })
        );
      }

      const chunks = chunkPlainOrMarkdown(md).slice(0, 8);
      const passages = chunks.map((ch, idx) => ({
        chunkId: `note_chk_${page.id}_${idx}`,
        sourceId: `note:${page.id}`,
        sourceTitle: page.title || "Note",
        sourceType: "note",
        sourceVersionId: `note_ver_${page.id}`,
        version: 1,
        currentSourceVersion: 1,
        isStaleVersion: false,
        evidenceId: `EV-NOTE-${page.id.slice(-4).toUpperCase()}-${idx + 1}`,
        content: ch.content,
        pageNumber: null,
        sectionHeading: ch.sectionHeading || page.title,
        timestampStart: null,
        timestampEnd: null,
        score: 1,
        retrievalMethod: "keyword_fts" as const,
      }));

      const generated = await generateQuizItemsWithGemma({
        workspaceId: user.workspaceId,
        modelId,
        topicFocus: `High-yield active-recall study cards from note: ${page.title}`,
        count,
        passages,
      });

      let topicRow = db
        .prepare(`SELECT id FROM study_topics WHERE space_id = ? AND user_id = ? LIMIT 1`)
        .get(page.space_id, user.id) as { id: string } | undefined;

      if (!topicRow) {
        const topicId = uid("top");
        db.prepare(
          `INSERT INTO study_topics (
            id, workspace_id, space_id, user_id, title, coverage_status, order_index,
            opened_read, demonstrated_recall, learn_summary, worked_example,
            learner_explanation, concept_outline, linked_source_ids_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'Notebook Quiz Deck', 'covered', 1, 1, 0, '', '', '', '', '[]', ?, ?)`
        ).run(topicId, user.workspaceId, page.space_id, user.id, now, now);
        topicRow = { id: topicId };
      }

      const insQ = db.prepare(
        `INSERT INTO questions (
          id, topic_id, space_id, user_id, question_type, prompt, options_json,
          correct_answer, option_explanations_json, in_missed_queue,
          supporting_evidence_id, supporting_source_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      );

      for (const item of generated.items) {
        insQ.run(
          uid("qst"),
          topicRow.id,
          page.space_id,
          user.id,
          cardFormat,
          item.prompt,
          cardFormat === "mcq" ? JSON.stringify(item.options) : "[]",
          item.correctAnswer,
          JSON.stringify({ explanation: item.explanation }),
          item.evidenceId,
          `note:${page.id}`,
          now
        );
      }

      syncTopicReviewSchedule(db, user.id, topicRow.id, page.space_id, now);

      return attachCookie(
        NextResponse.json({
          ok: true,
          addedCount: generated.items.length,
          modelId: generated.modelId,
          noteTitle: page.title,
        })
      );
    }

    if (action === "clip_to_note") {
      const rawQuote = sanitizeHtmlOrMarkdown(String(body.quote || "").trim());
      if (!rawQuote) {
        return attachCookie(
          NextResponse.json({ error: "Select some text to clip first." }, { status: 400 })
        );
      }

      const requestedNotebookId = body.notebookId ? String(body.notebookId).trim() : "";
      const requestedNoteId = body.noteId ? String(body.noteId).trim() : "";
      const sourceTitle = body.sourceTitle ? String(body.sourceTitle).trim() : "";
      const sourceId = body.sourceId ? String(body.sourceId).trim() : "";
      const pageNumber =
        typeof body.pageNumber === "number" && Number.isFinite(body.pageNumber) && body.pageNumber > 0
          ? Math.floor(body.pageNumber)
          : null;

      // Resolve target notebook (prefer requested, then source's linked notebook, then first notebook)
      let targetSpaceId = requestedNotebookId;
      if (!targetSpaceId && sourceId) {
        const linked = db
          .prepare(
            `SELECT ssl.space_id FROM source_space_links ssl
             JOIN spaces sp ON sp.id = ssl.space_id AND sp.trashed_at IS NULL
             WHERE ssl.source_id = ? AND ssl.user_id = ? LIMIT 1`
          )
          .get(sourceId, user.id) as { space_id: string } | undefined;
        if (linked?.space_id) targetSpaceId = linked.space_id;
      }
      if (!targetSpaceId) {
        const firstNb = db
          .prepare(
            `SELECT id FROM spaces WHERE workspace_id = ? AND user_id = ? AND trashed_at IS NULL ORDER BY created_at ASC LIMIT 1`
          )
          .get(user.workspaceId, user.id) as { id: string } | undefined;
        targetSpaceId = firstNb?.id || "";
      }
      if (!targetSpaceId) {
        return attachCookie(
          NextResponse.json({ error: "No notebook found to store clipping." }, { status: 400 })
        );
      }

      const quotedLines = rawQuote
        .split(/\r?\n/)
        .map((line) => `> ${line}`)
        .join("\n");
      const citationParts: string[] = [];
      if (sourceTitle) citationParts.push(`**${sourceTitle}**`);
      if (pageNumber) citationParts.push(`p. ${pageNumber}`);
      const readerLink = sourceId
        ? `[Open in Reader](/reader?sourceId=${encodeURIComponent(sourceId)}${pageNumber ? `&page=${pageNumber}` : ""})`
        : "";
      if (readerLink) citationParts.push(readerLink);

      const clipMarkdown =
        citationParts.length > 0
          ? `${quotedLines}\n>\n> — ${citationParts.join(" · ")}`
          : quotedLines;

      let targetPage:
        | { id: string; title: string; space_id: string; plain_text: string; blocks_json: string }
        | undefined;

      if (requestedNoteId) {
        targetPage = db
          .prepare(
            `SELECT id, title, space_id, plain_text, blocks_json FROM pages
             WHERE id = ? AND workspace_id = ? AND user_id = ? AND trashed_at IS NULL`
          )
          .get(requestedNoteId, user.workspaceId, user.id) as typeof targetPage;
      }

      if (!targetPage) {
        // Prefer an existing "Reading Clippings" note in this notebook
        const clipNoteTitle = sourceTitle
          ? `Reading Clippings — ${sourceTitle.slice(0, 48)}`
          : "Reading Clippings";
        targetPage = db
          .prepare(
            `SELECT id, title, space_id, plain_text, blocks_json FROM pages
             WHERE space_id = ? AND workspace_id = ? AND user_id = ? AND trashed_at IS NULL
               AND (title = ? OR title = 'Reading Clippings')
             ORDER BY updated_at DESC LIMIT 1`
          )
          .get(targetSpaceId, user.workspaceId, user.id, clipNoteTitle) as typeof targetPage;

        if (!targetPage) {
          const newNoteId = uid("pag");
          const initialMd = `# ${clipNoteTitle}\n\n${clipMarkdown}\n`;
          db.prepare(
            `INSERT INTO pages (
              id, workspace_id, space_id, user_id, title, blocks_json, plain_text,
              status, category, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'in_progress', 'Study', ?, ?)`
          ).run(
            newNoteId,
            user.workspaceId,
            targetSpaceId,
            user.id,
            clipNoteTitle,
            JSON.stringify([{ id: uid("blk"), type: "text", content: initialMd }]),
            initialMd,
            now,
            now
          );
          return attachCookie(
            NextResponse.json({
              ok: true,
              noteId: newNoteId,
              noteTitle: clipNoteTitle,
              spaceId: targetSpaceId,
              created: true,
            })
          );
        }
      }

      const existingMd = normalizePageMarkdown(targetPage).trim();
      const nextMd = existingMd ? `${existingMd}\n\n---\n\n${clipMarkdown}\n` : `${clipMarkdown}\n`;
      db.prepare(
        `UPDATE pages SET blocks_json = ?, plain_text = ?, updated_at = ? WHERE id = ? AND user_id = ?`
      ).run(
        JSON.stringify([{ id: uid("blk"), type: "text", content: nextMd }]),
        nextMd,
        now,
        targetPage.id,
        user.id
      );

      return attachCookie(
        NextResponse.json({
          ok: true,
          noteId: targetPage.id,
          noteTitle: targetPage.title,
          spaceId: targetPage.space_id,
          created: false,
        })
      );
    }

    if (action === "delete_quiz_question") {
      const questionId = String(body.questionId || "");
      db.prepare(`DELETE FROM questions WHERE id = ? AND user_id = ?`).run(questionId, user.id);
      return attachCookie(NextResponse.json({ ok: true }));
    }

    if (action === "export_notebook_markdown") {
      const notebookId = String(body.notebookId || "");
      const markdown = exportSpaceAsMarkdown(notebookId, user.id);
      return attachCookie(NextResponse.json({ ok: true, markdown }));
    }

    if (action === "export_workspace_bundle") {
      const bundle = exportWorkspaceBundle(user.workspaceId, user.id);
      return attachCookie(NextResponse.json({ ok: true, bundle }));
    }

    if (action === "import_workspace_bundle") {
      const result = importWorkspaceBundle(
        body.bundle as Parameters<typeof importWorkspaceBundle>[0],
        user.workspaceId,
        user.id
      );
      return attachCookie(NextResponse.json({ ok: true, ...result }));
    }

    if (action === "save_reading_progress") {
      const sourceId = String(body.sourceId || "").trim();
      if (!sourceId) {
        return attachCookie(NextResponse.json({ error: "sourceId is required." }, { status: 400 }));
      }
      const page = Math.max(1, Math.floor(Number(body.page) || 1));
      db.prepare(
        `UPDATE sources SET last_read_page = ?
         WHERE id = ? AND workspace_id = ? AND user_id = ? AND trashed_at IS NULL`
      ).run(page, sourceId, user.workspaceId, user.id);
      return attachCookie(NextResponse.json({ ok: true, sourceId, page }));
    }

    return attachCookie(NextResponse.json({ error: `Unsupported action: ${action}` }, { status: 400 }));
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Workspace request failed." },
      { status: 500 }
    );
  }
}
