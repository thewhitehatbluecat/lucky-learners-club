import { NextRequest, NextResponse } from "next/server";
import { canUseHostDesktopFeatures } from "@/lib/auth";
import { requireRequestUser } from "@/lib/request-auth";
import { ingestSource, retryIngestionJob, type IngestSourceInput } from "@/lib/ingestion";
import { importYoutubeSource, YoutubeInputError } from "@/lib/youtube-source";
import { connectOrSyncLocalSourceFile } from "@/lib/desktop-files";
import { getDb, nowIso, uid } from "@/lib/db";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;
    const sourceId = req.nextUrl.searchParams.get("sourceId");
    if (!sourceId) {
      return attachCookie(NextResponse.json({ error: "sourceId is required." }, { status: 400 }));
    }
    const db = getDb();
    const src = db
      .prepare(
        `SELECT id, current_version FROM sources WHERE id = ? AND workspace_id = ? AND user_id = ? AND trashed_at IS NULL`
      )
      .get(sourceId, user.workspaceId, user.id) as { id: string; current_version: number } | undefined;
    if (!src) {
      return attachCookie(NextResponse.json({ error: "Source not found." }, { status: 404 }));
    }
    const chunks = db
      .prepare(
        `SELECT id, source_id, source_version_id, version, chunk_index, evidence_id, content, page_number, section_heading, timestamp_start, timestamp_end
         FROM source_chunks
         WHERE source_id = ? AND version = ? AND workspace_id = ? AND user_id = ?
         ORDER BY chunk_index ASC`
      )
      .all(src.id, src.current_version, user.workspaceId, user.id);

    return attachCookie(
      NextResponse.json(
        { ok: true, sourceId: src.id, version: src.current_version, chunks },
        { headers: { "Cache-Control": "no-store" } }
      )
    );
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;

    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file") as File | null;
      const title = String(formData.get("title") || file?.name?.replace(/\.[^.]+$/, "") || "Uploaded Source");
      const ext = file?.name?.split(".").pop()?.toLowerCase() || "";
      const defaultType: IngestSourceInput["sourceType"] =
        ext === "pdf"
          ? "pdf"
          : ext === "srt" || ext === "vtt"
          ? "transcript"
          : ext === "md" || ext === "markdown"
          ? "markdown"
          : "text";
      const sourceType = (formData.get("sourceType")
        ? String(formData.get("sourceType"))
        : defaultType) as IngestSourceInput["sourceType"];
      const spaceId = formData.get("spaceId") ? String(formData.get("spaceId")) : undefined;
      const rawText = formData.get("rawText") ? String(formData.get("rawText")) : undefined;

      let fileBuffer: Buffer | undefined;
      if (file) {
        const arr = await file.arrayBuffer();
        fileBuffer = Buffer.from(arr);
      }

      const result = await ingestSource({
        workspaceId: user.workspaceId,
        userId: user.id,
        spaceIds: spaceId ? [spaceId] : [],
        title,
        sourceType,
        rawText: rawText || (!fileBuffer ? "" : sourceType !== "pdf" ? fileBuffer.toString("utf8") : undefined),
        fileBuffer,
        originalFilename: file?.name,
        mimeType: file?.type || "application/octet-stream",
      });

      return attachCookie(NextResponse.json({ ok: true, ...result }));
    }

    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action || "ingest");

    if (action === "connect_local_file" || action === "sync_local_file") {
      if (!canUseHostDesktopFeatures(user)) {
        return attachCookie(
          NextResponse.json(
            { error: "Connecting or syncing host Desktop files is restricted to administrators." },
            { status: 403 }
          )
        );
      }
      const filePath = String(body.filePath || "").trim();
      const spaceIds = Array.isArray(body.spaceIds)
        ? body.spaceIds.map(String)
        : body.spaceId
        ? [String(body.spaceId)]
        : [];
      const result = await connectOrSyncLocalSourceFile({
        workspaceId: user.workspaceId,
        userId: user.id,
        filePath,
        title: body.title ? String(body.title) : undefined,
        spaceIds,
        refreshSourceId: body.refreshSourceId ? String(body.refreshSourceId) : undefined,
      });
      return attachCookie(NextResponse.json({ ok: true, ...result }));
    }

    if (action === "import_youtube" || body.sourceType === "youtube") {
      const result = await importYoutubeSource({
        userId: user.id,
        workspaceId: user.workspaceId,
        spaceIds: Array.isArray(body.spaceIds)
          ? body.spaceIds.map(String)
          : body.spaceId
          ? [String(body.spaceId)]
          : [],
        url: String(body.originUrl || body.url || ""),
        title: body.title ? String(body.title) : undefined,
        transcript: body.rawText ? String(body.rawText) : undefined,
        language: body.language ? String(body.language) : undefined,
        signal: req.signal,
        youtubeUseType: "learning",
      });
      return attachCookie(NextResponse.json({ ok: true, ...result }));
    }

    if (action === "add_note_as_source") {
      const noteId = String(body.noteId || "").trim();
      if (!noteId) {
        return attachCookie(NextResponse.json({ error: "noteId is required." }, { status: 400 }));
      }
      const db = getDb();
      const note = db
        .prepare(
          `SELECT id, space_id, title, plain_text, blocks_json
           FROM pages
           WHERE id = ? AND workspace_id = ? AND user_id = ? AND trashed_at IS NULL`
        )
        .get(noteId, user.workspaceId, user.id) as
        | {
            id: string;
            space_id: string;
            title: string;
            plain_text: string;
            blocks_json: string;
          }
        | undefined;

      if (!note) {
        return attachCookie(NextResponse.json({ error: "Note not found." }, { status: 404 }));
      }

      let noteMarkdown =
        typeof body.content === "string" && body.content.trim().length > 0
          ? body.content
          : note.plain_text || "";
      if (!noteMarkdown.trim() && note.blocks_json) {
        try {
          const parsed = JSON.parse(note.blocks_json) as Array<{ content?: string }>;
          if (Array.isArray(parsed)) {
            noteMarkdown = parsed
              .map((b) => (typeof b.content === "string" ? b.content : ""))
              .filter(Boolean)
              .join("\n\n");
          }
        } catch {
          // ignore malformed blocks
        }
      }

      if (!noteMarkdown.trim()) {
        return attachCookie(
          NextResponse.json(
            { error: "This note is empty. Write some content before adding it as a source." },
            { status: 400 }
          )
        );
      }

      const noteTitle =
        typeof body.title === "string" && body.title.trim()
          ? body.title.trim()
          : note.title?.trim() || "Untitled Note";
      const targetSpaceId = String(body.spaceId || note.space_id || "").trim();
      const spaceIds = targetSpaceId ? [targetSpaceId] : [];
      const originUrl = `note://${note.id}`;

      const existing = db
        .prepare(
          `SELECT id FROM sources
           WHERE workspace_id = ? AND user_id = ? AND origin_url = ? AND trashed_at IS NULL
           LIMIT 1`
        )
        .get(user.workspaceId, user.id, originUrl) as { id: string } | undefined;

      const result = await ingestSource({
        workspaceId: user.workspaceId,
        userId: user.id,
        spaceIds,
        title: noteTitle,
        sourceType: "markdown",
        rawText: noteMarkdown,
        originUrl,
        refreshSourceId: existing?.id,
        deduplicateContent: false,
      });

      if (existing) {
        const now = nowIso();
        db.prepare(`UPDATE sources SET title = ?, updated_at = ? WHERE id = ?`).run(
          noteTitle,
          now,
          result.sourceId
        );
        if (targetSpaceId) {
          db.prepare(
            `INSERT OR IGNORE INTO source_space_links (id, source_id, space_id, user_id, created_at)
             VALUES (?, ?, ?, ?, ?)`
          ).run(uid("ssl"), result.sourceId, targetSpaceId, user.id, now);
        }
      }

      return attachCookie(
        NextResponse.json({
          ok: true,
          updated: Boolean(existing),
          ...result,
          statusMessage: existing
            ? `Synced note "${noteTitle}" to your local AI sources.`
            : `Added note "${noteTitle}" as a source for your local models.`,
        })
      );
    }

    if (action === "retry_job") {
      const video = getDb()
        .prepare(
          `SELECT s.origin_url, s.title FROM ingestion_jobs j
           JOIN sources s ON s.id = j.source_id
           WHERE j.id = ? AND j.user_id = ? AND s.user_id = ? AND s.source_type = 'youtube' AND s.trashed_at IS NULL`
        )
        .get(String(body.jobId), user.id, user.id) as { origin_url: string; title: string } | undefined;
      if (video) {
        const result = await importYoutubeSource({
          userId: user.id,
          workspaceId: user.workspaceId,
          spaceIds: [],
          url: video.origin_url,
          title: video.title,
          signal: req.signal,
        });
        return attachCookie(NextResponse.json({ ok: true, ...result }));
      }
      const result = await retryIngestionJob(
        String(body.jobId),
        user.id,
        body.overrideRawText ? String(body.overrideRawText) : undefined
      );
      return attachCookie(NextResponse.json({ ok: true, ...result }));
    }

    const fileBuffer = body.fileBase64 ? Buffer.from(String(body.fileBase64), "base64") : undefined;
    const result = await ingestSource({
      workspaceId: user.workspaceId,
      userId: user.id,
      spaceIds: Array.isArray(body.spaceIds)
        ? body.spaceIds.map(String)
        : body.spaceId
        ? [String(body.spaceId)]
        : [],
      title: String(body.title || "Untitled Source"),
      sourceType: (body.sourceType || "text") as IngestSourceInput["sourceType"],
      rawText: body.rawText !== undefined ? String(body.rawText) : undefined,
      fileBuffer,
      originalFilename: body.originalFilename ? String(body.originalFilename) : undefined,
      originUrl: body.originUrl ? String(body.originUrl) : undefined,
      refreshSourceId: body.refreshSourceId ? String(body.refreshSourceId) : undefined,
    });

    return attachCookie(NextResponse.json({ ok: true, ...result }));
  } catch (err) {
    if (err instanceof YoutubeInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
