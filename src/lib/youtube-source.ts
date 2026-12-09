import { getDb, uid, nowIso } from "./db.ts";
import { ingestSource, type IngestSourceResult } from "./ingestion.ts";
import { normalizeYoutubeUrl } from "./youtube-url.ts";
import { getYoutubeTranscript } from "./youtube-transcript.ts";

export class YoutubeInputError extends Error {}

export async function importYoutubeSource(input: { userId: string; workspaceId: string; spaceIds: string[]; url: string; title?: string; transcript?: string; language?: string; refreshCaptions?: boolean; signal?: AbortSignal; youtubeUseType?: "learning" | "creator" }): Promise<IngestSourceResult> {
  const db = getDb();
  let normalized: ReturnType<typeof normalizeYoutubeUrl>;
  try { normalized = normalizeYoutubeUrl(input.url); } catch (error) { throw new YoutubeInputError((error as Error).message); }
  if (!db.prepare("SELECT id FROM workspaces WHERE id = ? AND user_id = ?").get(input.workspaceId, input.userId)) throw new YoutubeInputError("Workspace not found.");
  const spaceIds = [...new Set(input.spaceIds)];
  for (const id of spaceIds) {
    if (!db.prepare("SELECT id FROM spaces WHERE id = ? AND user_id = ? AND workspace_id = ? AND trashed_at IS NULL").get(id, input.userId, input.workspaceId)) throw new YoutubeInputError("Choose an active space in your workspace.");
  }
  if (input.transcript && input.transcript.length > 2_000_000) throw new YoutubeInputError("This transcript is too long. Please split it into smaller transcript sources.");
  if (input.transcript?.trim() && !input.transcript.replace(/^WEBVTT[^\n]*$/gm, "").replace(/^\s*\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d+)?\s*-->.*$/gm, "").replace(/^\s*\d+\s*$/gm, "").trim()) throw new YoutubeInputError("This transcript contains timestamps but no spoken text.");
  if (input.language && !/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(input.language)) throw new YoutubeInputError("Use a language code such as en or es, or leave it blank.");
  type Existing = { id: string; current_version: number; status: IngestSourceResult["status"]; status_message: string | null; title: string };
  const findExisting = () => {
    const candidates = db.prepare("SELECT id,current_version,status,status_message,title,origin_url FROM sources WHERE user_id = ? AND workspace_id = ? AND source_type = 'youtube' AND trashed_at IS NULL ORDER BY (status = 'ready') DESC").all(input.userId, input.workspaceId) as Array<Existing & { origin_url: string | null }>;
    return candidates.find((candidate) => { try { return normalizeYoutubeUrl(candidate.origin_url || "").videoId === normalized.videoId; } catch { return false; } });
  };
  const link = (id: string) => {
    for (const spaceId of spaceIds) db.prepare("INSERT OR IGNORE INTO source_space_links (id,source_id,space_id,user_id,created_at) VALUES (?,?,?,?,?)").run(uid("ssl"), id, spaceId, input.userId, nowIso());
  };
  const existingResult = (source: Existing): IngestSourceResult => {
    link(source.id);
    const job = db.prepare("SELECT id FROM ingestion_jobs WHERE source_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1").get(source.id, input.userId) as { id: string } | undefined;
    const count = db.prepare("SELECT COUNT(*) AS count FROM source_chunks WHERE source_id = ? AND version = ?").get(source.id, source.current_version) as { count: number };
    return { sourceId: source.id, version: source.current_version, status: source.status, statusMessage: source.status_message || "Video already saved.", deduplicated: true, chunkCount: count.count, jobId: job?.id || "" };
  };
  let existing = findExisting();
  if (existing?.status === "ready" && !input.transcript?.trim() && !input.refreshCaptions) return existingResult(existing);
  let text = input.transcript?.trim() || "";
  let title = input.title?.trim().slice(0, 300) || existing?.title || "";
  let author: string | undefined;
  let language = input.language || "";
  let captionError = "";
  if (!text) {
    try {
      const result = await getYoutubeTranscript(normalized.url, input.language, input.signal);
      text = result.text; title ||= result.title; author = result.author; language = result.language;
    } catch (error) { captionError = (error as Error).message; }
  }
  // Recheck after the network request so repeated imports share one source.
  existing = findExisting();
  if (existing?.status === "ready" && !input.transcript?.trim() && !input.refreshCaptions) return existingResult(existing);
  if (existing && !text) {
    const message = `Video saved; transcript needed. ${captionError}`;
    db.prepare("UPDATE sources SET status_message = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(message, nowIso(), existing.id, input.userId);
    return existingResult({ ...existing, status_message: message });
  }
  const finalTitle = (title || `YouTube video ${normalized.videoId}`).slice(0, 300);
  const result = await ingestSource({ userId: input.userId, workspaceId: input.workspaceId, spaceIds, title: finalTitle, sourceType: "youtube", originUrl: normalized.url, rawText: text, authorChannel: author?.slice(0, 200), refreshSourceId: existing?.id, deduplicateContent: false, youtubeUseType: input.youtubeUseType,
    extractionMethod: text ? (input.transcript?.trim() ? "youtube_user_supplied_transcript" : "youtube_public_captions") : undefined,
    extractionMetadata: { videoId: normalized.videoId, language, transcriptOrigin: input.transcript?.trim() ? "user_supplied" : "youtube_public_captions", capturedAt: nowIso() },
  });
  if (result.status === "partial") {
    result.statusMessage = `Video saved; transcript needed. ${captionError}`;
    db.prepare("UPDATE sources SET status_message = ? WHERE id = ? AND user_id = ?").run(result.statusMessage, result.sourceId, input.userId);
  }
  if (existing && result.status === "ready") db.prepare("UPDATE sources SET title = ?, origin_url = ?, author_channel = COALESCE(?, author_channel) WHERE id = ? AND user_id = ?").run(finalTitle, normalized.url, author?.slice(0, 200) || null, result.sourceId, input.userId);
  return result;
}
