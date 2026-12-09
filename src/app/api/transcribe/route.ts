import { NextRequest, NextResponse } from "next/server";
import { requireRequestUser } from "@/lib/request-auth";
import { getDb, nowIso, uid } from "@/lib/db";
import { getGeminiTtsCredentials } from "@/lib/gemini-tts";
import {
  buildSummaryPageMarkdown,
  DEFAULT_STT_MODEL,
  generateMeetingSummaryWithLocalGemma,
  transcribeAudioLocally,
  transcribeAudioWithGeminiCloud,
  type LocalTranscriptionResult,
  type NoteSummaryTemplate,
  type TranscriptionEngine,
} from "@/lib/transcribe";

export const runtime = "nodejs";
export const maxDuration = 300;

function resolveNoteCategory(template: NoteSummaryTemplate): string {
  if (template === "actionable_project") return "Project";
  if (template === "lecture_study") return "Study";
  return "Meeting";
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return attachCookie(
        NextResponse.json(
          { error: "Provide an audio file or recording to transcribe." },
          { status: 400 }
        )
      );
    }

    const db = getDb();
    let spaceId = String(formData.get("notebookId") || formData.get("spaceId") || "").trim();
    if (!spaceId) {
      const fallbackSpace = db
        .prepare(
          `SELECT id FROM spaces WHERE workspace_id = ? AND user_id = ? AND trashed_at IS NULL ORDER BY created_at ASC LIMIT 1`
        )
        .get(user.workspaceId, user.id) as { id: string } | undefined;
      spaceId = fallbackSpace?.id || "";
    }
    if (!spaceId) {
      return attachCookie(
        NextResponse.json({ error: "No active notebook found for this transcription." }, { status: 400 })
      );
    }

    const rawTitle = String(formData.get("title") || "").trim();
    const defaultDateLabel = new Date().toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    const meetingTitle =
      rawTitle ||
      file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() ||
      `Meeting — ${defaultDateLabel}`;

    const language = String(formData.get("language") || "").trim() || undefined;
    const sttModel = String(formData.get("model") || "").trim() || DEFAULT_STT_MODEL;
    const liveNotes = String(formData.get("liveNotes") || "").trim();
    const generateSummary = String(formData.get("generateSummary") ?? "1") !== "0";
    const diarize = String(formData.get("diarize") ?? "1") !== "0";

    const rawEngine = String(formData.get("engine") || "auto").trim();
    const engine: TranscriptionEngine =
      rawEngine === "cloud" || rawEngine === "local" ? rawEngine : "auto";

    const rawTemplate = String(formData.get("noteTemplate") || "actionable_project").trim();
    const noteTemplate: NoteSummaryTemplate =
      rawTemplate === "meeting_summary" ||
      rawTemplate === "lecture_study" ||
      rawTemplate === "actionable_project"
        ? rawTemplate
        : "actionable_project";

    const audioBuffer = Buffer.from(await file.arrayBuffer());
    const hasCloudKey = Boolean(getGeminiTtsCredentials(user.workspaceId).apiKey);

    // 1. Transcribe audio via Cloud Audio (Gemini 3.5 Transcribe) or Local MLX Whisper
    let transcription: LocalTranscriptionResult;
    if (engine === "cloud") {
      transcription = await transcribeAudioWithGeminiCloud({
        workspaceId: user.workspaceId,
        audioBuffer,
        filename: file.name || "meeting-recording.wav",
        language,
        diarize,
        signal: req.signal,
      });
    } else if (engine === "local") {
      transcription = await transcribeAudioLocally({
        audioBuffer,
        filename: file.name || "meeting-recording.wav",
        language,
        model: sttModel,
        signal: req.signal,
      });
    } else {
      // Auto: prefer Cloud Audio when Google AI Studio key is configured, with seamless local fallback
      if (hasCloudKey) {
        try {
          transcription = await transcribeAudioWithGeminiCloud({
            workspaceId: user.workspaceId,
            audioBuffer,
            filename: file.name || "meeting-recording.wav",
            language,
            diarize,
            signal: req.signal,
          });
        } catch {
          transcription = await transcribeAudioLocally({
            audioBuffer,
            filename: file.name || "meeting-recording.wav",
            language,
            model: sttModel,
            signal: req.signal,
          });
        }
      } else {
        transcription = await transcribeAudioLocally({
          audioBuffer,
          filename: file.name || "meeting-recording.wav",
          language,
          model: sttModel,
          signal: req.signal,
        });
      }
    }

    const noteCategory = resolveNoteCategory(noteTemplate);
    const engineLabel =
      transcription.engine === "gemini_cloud"
        ? "Cloud Audio (Gemini 3.5 Transcribe)"
        : "Local Audio (MLX Whisper)";

    // 2. Save the unaltered verbatim transcript as a dedicated Note page under Notes
    const transcriptNoteTitle = `${meetingTitle} — Transcript`;
    const transcriptNoteId = uid("page");
    const transcriptNow = nowIso();
    const transcriptBlocks = [
      { id: uid("blk"), type: "text", content: transcription.formattedTranscript },
    ];

    const todayIso = new Date().toISOString().slice(0, 10);
    db.prepare(
      `INSERT INTO pages (
        id, workspace_id, space_id, user_id, title, icon, status, category, note_date, blocks_json, plain_text, revision, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'Mic', 'completed', ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      transcriptNoteId,
      user.workspaceId,
      spaceId,
      user.id,
      transcriptNoteTitle,
      noteCategory,
      todayIso,
      JSON.stringify(transcriptBlocks),
      transcription.formattedTranscript,
      transcriptNow,
      transcriptNow
    );

    // 3. Optionally generate Actionable Notes / AI Summary as a second dedicated Note page under Notes
    let summaryNoteId: string | null = null;
    let summaryNoteTitle: string | null = null;
    let summaryMarkdown: string | null = null;
    let summaryModelId: string | null = null;
    let summaryError: string | null = null;

    if (generateSummary) {
      let summaryBody: string | null = null;
      try {
        const ai = await generateMeetingSummaryWithLocalGemma({
          workspaceId: user.workspaceId,
          title: meetingTitle,
          transcriptText: transcription.formattedTranscript,
          userNotes: liveNotes || undefined,
          noteTemplate,
          signal: req.signal,
        });
        summaryBody = ai.summaryMarkdown;
        summaryModelId = ai.modelId;
      } catch (err) {
        summaryError = (err as Error).message || "Local AI summary unavailable.";
      }

      const titleSuffix =
        noteTemplate === "actionable_project"
          ? "Actionable Notes"
          : noteTemplate === "lecture_study"
          ? "Study Notes"
          : "AI Summary";
      summaryNoteTitle = `${meetingTitle} — ${titleSuffix}`;
      summaryMarkdown = buildSummaryPageMarkdown({
        title: meetingTitle,
        transcriptTitle: transcriptNoteTitle,
        durationSec: transcription.durationSec,
        segmentCount: transcription.segments.length,
        summaryBody,
        summaryError,
        noteTemplate,
        engineLabel,
        speakerCount: transcription.speakerCount,
      });

      summaryNoteId = uid("page");
      // Offset updated_at by 1ms so summary sorts right beside its Transcript in Notes
      const summaryNow = new Date(Date.now() + 1).toISOString();
      const summaryBlocks = [{ id: uid("blk"), type: "text", content: summaryMarkdown }];

      db.prepare(
        `INSERT INTO pages (
          id, workspace_id, space_id, user_id, title, icon, status, category, note_date, blocks_json, plain_text, revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'Sparkles', 'in_progress', ?, ?, ?, ?, 1, ?, ?)`
      ).run(
        summaryNoteId,
        user.workspaceId,
        spaceId,
        user.id,
        summaryNoteTitle,
        noteCategory,
        todayIso,
        JSON.stringify(summaryBlocks),
        summaryMarkdown,
        summaryNow,
        summaryNow
      );
    }

    return attachCookie(
      NextResponse.json({
        ok: true,
        transcriptNoteId,
        transcriptNoteTitle,
        noteId: summaryNoteId || transcriptNoteId,
        noteTitle: summaryNoteTitle || transcriptNoteTitle,
        hasSummaryNote: Boolean(summaryNoteId),
        transcriptText: transcription.formattedTranscript,
        summaryMarkdown,
        durationSec: transcription.durationSec,
        segmentCount: transcription.segments.length,
        speakerCount: transcription.speakerCount || 0,
        engineUsed: transcription.engine || "local_mlx",
        noteTemplate,
        language: transcription.language,
        sttModel: transcription.model,
        summaryModelId,
        summaryError,
      })
    );
  } catch (err) {
    if ((err as Error).name === "AbortError") {
      return new NextResponse(null, { status: 499 });
    }
    return NextResponse.json(
      { error: (err as Error).message || "Transcription failed." },
      { status: 500 }
    );
  }
}
