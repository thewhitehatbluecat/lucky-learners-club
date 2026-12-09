import { NextRequest, NextResponse } from "next/server";
import { getDb, nowIso, uid } from "@/lib/db";
import {
  AUDIO_OVERVIEW_LENGTHS,
  AUDIO_OVERVIEW_STYLES,
  DEFAULT_PODCAST_TTS_MODEL,
  deleteSavedAudioOverview,
  formatPodcastScriptMarkdown,
  generateAudioOverview,
  listSavedAudioOverviews,
  type AudioOverviewLengthId,
  type AudioOverviewStyleId,
} from "@/lib/audio-overview";
import { PODCAST_HOST_VOICES } from "@/lib/audio-overview-presets";
import { getGeminiTtsCredentials } from "@/lib/gemini-tts";
import { requireRequestUser } from "@/lib/request-auth";
import { sanitizeHtmlOrMarkdown } from "@/lib/security";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;
    const includeLegacy = user.role === "admin";
    const creds = getGeminiTtsCredentials(user.workspaceId);
    const overviews = listSavedAudioOverviews(25, user.id, includeLegacy);
    return attachCookie(
      NextResponse.json({
        cloudConfigured: Boolean(creds.apiKey),
        defaultTtsModel: DEFAULT_PODCAST_TTS_MODEL,
        styles: AUDIO_OVERVIEW_STYLES,
        lengths: AUDIO_OVERVIEW_LENGTHS,
        voices: PODCAST_HOST_VOICES,
        overviews,
      })
    );
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Could not load audio overviews." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;
    const includeLegacy = user.role === "admin";
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action || "generate");

    // Save an existing Audio Overview's dialogue transcript as a Note
    if (action === "save_transcript_note") {
      const overviewId = String(body.overviewId || "").trim();
      const notebookId = String(body.notebookId || "").trim();
      const all = listSavedAudioOverviews(50, user.id, includeLegacy);
      const found = all.find((o) => o.id === overviewId);
      if (!found) {
        return attachCookie(
          NextResponse.json({ error: "Audio overview not found." }, { status: 404 })
        );
      }

      const db = getDb();
      let targetSpaceId = notebookId || found.notebookId || "";
      if (!targetSpaceId) {
        const firstSpace = db
          .prepare(
            `SELECT id FROM spaces WHERE workspace_id = ? AND user_id = ? AND trashed_at IS NULL ORDER BY created_at ASC LIMIT 1`
          )
          .get(user.workspaceId, user.id) as { id: string } | undefined;
        targetSpaceId = firstSpace?.id || "";
      }
      if (!targetSpaceId) {
        return attachCookie(
          NextResponse.json({ error: "No active notebook found to save transcript." }, { status: 400 })
        );
      }

      const md = sanitizeHtmlOrMarkdown(formatPodcastScriptMarkdown(found));
      const noteId = uid("pag");
      const now = nowIso();
      const noteTitle = `${found.title} — Audio Overview`;
      const category = found.style === "project_brief" ? "Project" : "Study";

      db.prepare(
        `INSERT INTO pages (
          id, workspace_id, space_id, user_id, title, blocks_json, plain_text,
          status, category, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'in_progress', ?, ?, ?)`
      ).run(
        noteId,
        user.workspaceId,
        targetSpaceId,
        user.id,
        noteTitle,
        JSON.stringify([{ id: uid("blk"), type: "text", content: md }]),
        md,
        category,
        now,
        now
      );

      return attachCookie(NextResponse.json({ ok: true, noteId, noteTitle }));
    }

    const db = getDb();
    const notebookId = body.notebookId ? String(body.notebookId).trim() : null;
    const allNotebooks = body.scopeMode === "all_library" || Boolean(body.allNotebooks);

    let notebookName = body.notebookName ? String(body.notebookName).trim() : "";
    if (!notebookName && notebookId) {
      const sp = db
        .prepare(`SELECT name FROM spaces WHERE id = ? AND user_id = ?`)
        .get(notebookId, user.id) as { name: string } | undefined;
      notebookName = sp?.name || "Notebook";
    }
    if (!notebookName) notebookName = allNotebooks ? "All Books & Notes" : "Studio";

    const selectedSourceIds = Array.isArray(body.selectedSourceIds)
      ? body.selectedSourceIds.map(String).filter(Boolean)
      : undefined;

    const overview = await generateAudioOverview({
      userId: user.id,
      workspaceId: user.workspaceId,
      notebookId,
      notebookName,
      selectedSourceIds,
      allNotebooks,
      style: (body.style as AudioOverviewStyleId) || "deep_dive",
      length: (body.length as AudioOverviewLengthId) || "standard",
      focusPrompt: body.focusPrompt ? String(body.focusPrompt) : undefined,
      hostAName: body.hostAName ? String(body.hostAName) : "Alex",
      hostAVoice: body.hostAVoice ? String(body.hostAVoice) : "Fola",
      hostBName: body.hostBName ? String(body.hostBName) : "Jordan",
      hostBVoice: body.hostBVoice ? String(body.hostBVoice) : "Puck",
      ttsModel: body.ttsModel ? String(body.ttsModel) : DEFAULT_PODCAST_TTS_MODEL,
      signal: req.signal,
    });

    return attachCookie(NextResponse.json({ ok: true, overview }));
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Audio overview generation failed." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;
    const includeLegacy = user.role === "admin";
    const id = req.nextUrl.searchParams.get("id") || "";
    const deleted = deleteSavedAudioOverview(id, user.id, includeLegacy);
    if (!deleted) {
      return attachCookie(
        NextResponse.json({ error: "Audio overview not found." }, { status: 404 })
      );
    }
    return attachCookie(NextResponse.json({ ok: true, id }));
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Could not delete audio overview." },
      { status: 500 }
    );
  }
}
