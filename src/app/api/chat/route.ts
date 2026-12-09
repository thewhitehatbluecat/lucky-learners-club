import { NextRequest, NextResponse } from "next/server";
import { getDb, uid, nowIso } from "@/lib/db";
import { sanitizeHtmlOrMarkdown } from "@/lib/security";
import { requireRequestUser } from "@/lib/request-auth";
import {
  buildContextInventory,
  isOverviewQuery,
  retrieveAuthorizedEvidence,
  type ConsultedSourceInfo,
  type RetrievedEvidence,
} from "@/lib/retrieval";
import {
  executeGroundedGeneration,
  type ChatMode,
  isYouTubeOrCreativePrompt,
  resolveActiveGemmaModel,
} from "@/lib/providers";
import type { TopicLensId } from "@/lib/topic-profiles";
import { rewindConversationForEdit } from "@/lib/chat-messages";

interface IncomingPageReference {
  sourceId?: string | null;
  sourceTitle?: string;
  startPage?: number;
  endPage?: number;
  pagesText?: Array<{ pageNumber: number; text: string }>;
}

function buildPageReferencedEvidence(params: {
  userId: string;
  workspaceId: string;
  pageRef: IncomingPageReference;
}): { passages: RetrievedEvidence[]; scopeLabel: string } {
  const { userId, workspaceId, pageRef } = params;
  const startPage = Math.max(1, Math.floor(Number(pageRef.startPage || 1)));
  const endPage = Math.max(startPage, Math.floor(Number(pageRef.endPage || startPage)));
  const title = (pageRef.sourceTitle || "Document").trim() || "Document";
  const rangeText = startPage === endPage ? `Page ${startPage}` : `Pages ${startPage}–${endPage}`;
  const passages: RetrievedEvidence[] = [];
  const coveredPages = new Set<number>();

  if (pageRef.sourceId) {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT c.id as chunk_id, c.source_id, s.title as source_title, s.source_type,
                c.source_version_id, c.version, s.current_version, c.evidence_id,
                c.content, c.page_number, c.section_heading, c.timestamp_start, c.timestamp_end
         FROM source_chunks c
         JOIN sources s ON s.id = c.source_id
         WHERE c.user_id = ? AND c.workspace_id = ? AND c.source_id = ?
           AND c.version = s.current_version AND s.trashed_at IS NULL
           AND c.page_number >= ? AND c.page_number <= ?
         ORDER BY c.page_number ASC, c.chunk_index ASC
         LIMIT 14`
      )
      .all(userId, workspaceId, pageRef.sourceId, startPage, endPage) as Array<{
      chunk_id: string;
      source_id: string;
      source_title: string;
      source_type: string;
      source_version_id: string;
      version: number;
      current_version: number;
      evidence_id: string;
      content: string;
      page_number: number | null;
      section_heading: string | null;
      timestamp_start: string | null;
      timestamp_end: string | null;
    }>;

    // Only use DB page chunks if we aren't looking at a legacy PDF where every page was marked Page 1 while startPage > 1,
    // OR when live pdf.js page text isn't supplied. If live pdf.js page text IS supplied, prefer exact live page text when DB lacks specific page chunks!
    const hasLiveText = Array.isArray(pageRef.pagesText) && pageRef.pagesText.some((p) => p.text?.trim());
    if (!hasLiveText || (rows.length > 0 && !(startPage === 1 && endPage === 1 && rows.length > 8))) {
      for (const r of rows) {
        if (r.page_number) coveredPages.add(r.page_number);
        passages.push({
          chunkId: r.chunk_id,
          sourceId: r.source_id,
          sourceTitle: r.source_title,
          sourceType: r.source_type,
          sourceVersionId: r.source_version_id,
          version: r.version,
          currentSourceVersion: r.current_version,
          isStaleVersion: false,
          evidenceId: r.evidence_id,
          content: r.content,
          pageNumber: r.page_number,
          sectionHeading: r.section_heading,
          timestampStart: r.timestamp_start,
          timestampEnd: r.timestamp_end,
          score: 1,
          retrievalMethod: "keyword_fts",
        });
      }
    }
  }

  // Inject exact live PDF / Reader page text from pdf.js so Gemma reads the exact words on the referenced page(s)
  if (Array.isArray(pageRef.pagesText)) {
    for (const pg of pageRef.pagesText) {
      const pNum = Math.max(1, Math.floor(Number(pg.pageNumber || 1)));
      const cleanText = String(pg.text || "").trim();
      if (!cleanText || pNum < startPage || pNum > endPage) continue;
      if (coveredPages.has(pNum)) continue;

      // Split very dense pages into ~1800-char blocks so citations stay focused
      const maxLen = 1800;
      const parts: string[] = [];
      for (let offset = 0; offset < cleanText.length && parts.length < 4; offset += maxLen) {
        parts.push(cleanText.slice(offset, offset + maxLen));
      }
      parts.forEach((part, idx) => {
        const suffix = parts.length > 1 ? `-${idx + 1}` : "";
        const evId = `EV-PAGE-${pNum}${suffix}`;
        passages.push({
          chunkId: `live_p${pNum}_${idx}`,
          sourceId: pageRef.sourceId || "reader_doc",
          sourceTitle: title,
          sourceType: "pdf",
          sourceVersionId: "live_v1",
          version: 1,
          currentSourceVersion: 1,
          isStaleVersion: false,
          evidenceId: evId,
          content: part,
          pageNumber: pNum,
          sectionHeading: `Page ${pNum}`,
          timestampStart: null,
          timestampEnd: null,
          score: 1,
          retrievalMethod: "keyword_fts",
        });
      });
    }
  }

  return {
    passages: passages.slice(0, 12),
    scopeLabel: `${title} (${rangeText})`,
  };
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;

    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action || "send_message");
    const db = getDb();
    const now = nowIso();

    if (action === "delete_conversation") {
      const conversationId = String(body.conversationId || "");
      db.prepare("DELETE FROM conversations WHERE id = ? AND user_id = ? AND workspace_id = ?").run(
        conversationId,
        user.id,
        user.workspaceId
      );
      return attachCookie(NextResponse.json({ ok: true, deletedConversationId: conversationId }));
    }

    // Standalone Reader page-grounded Q&A (works on any open PDF, whole doc, or All Books & Notes)
    if (action === "ask_reader_pages") {
      const prompt = String(body.prompt || "").trim();
      if (!prompt) {
        return attachCookie(NextResponse.json({ error: "Enter a question about the page(s)." }, { status: 400 }));
      }
      const mode = ((body.mode as ChatMode) || "sources_explanation") as ChatMode;
      const topicLens = (body.topicLens ? String(body.topicLens) : "auto") as TopicLensId;
      const includeNotes = body.includeNotes !== false;
      const { modelId } = resolveActiveGemmaModel(
        user.workspaceId,
        body.modelId ? String(body.modelId) : undefined
      );
      const history = Array.isArray(body.history)
        ? (body.history as Array<{ role: string; content: string }>)
        : [];
      const pageRef = (body.pageReference || {}) as IncomingPageReference;
      const allLibraryRequested = body.scopeMode === "all_library";
      const wholeDocRequested =
        body.scopeMode === "whole_document" ||
        (Boolean(pageRef.sourceId) && isOverviewQuery(prompt) && !/\bpages?\b/i.test(prompt));

      let passages: RetrievedEvidence[] = [];
      let scopeLabel = "";

      const inventory = buildContextInventory({
        userId: user.id,
        workspaceId: user.workspaceId,
        allNotebooks: allLibraryRequested,
        includeNotes,
        selectedSourceIds: !allLibraryRequested && pageRef.sourceId ? [pageRef.sourceId] : undefined,
      });

      if (allLibraryRequested) {
        const libRetrieval = retrieveAuthorizedEvidence(prompt, {
          userId: user.id,
          workspaceId: user.workspaceId,
          allNotebooks: true,
          includeNotes,
          limit: 10,
          fallbackToSelectedChunks: true,
        });
        passages = libRetrieval.passages;
        scopeLabel = libRetrieval.scopeLabel;
      } else if (wholeDocRequested && pageRef.sourceId) {
        const docRetrieval = retrieveAuthorizedEvidence(prompt, {
          userId: user.id,
          workspaceId: user.workspaceId,
          selectedSourceIds: [pageRef.sourceId],
          includeNotes,
          limit: 10,
          fallbackToSelectedChunks: true,
        });
        passages = docRetrieval.passages;
        scopeLabel = docRetrieval.scopeLabel;
      } else {
        const pageScoped = buildPageReferencedEvidence({
          userId: user.id,
          workspaceId: user.workspaceId,
          pageRef,
        });
        passages = pageScoped.passages;
        scopeLabel = pageScoped.scopeLabel;

        // If current page is a blank/cover page (< 90 chars) and source is indexed in Library, supplement with book overview/search!
        const totalChars = passages.reduce((sum, p) => sum + p.content.trim().length, 0);
        if (totalChars < 90 && pageRef.sourceId) {
          const fallbackDoc = retrieveAuthorizedEvidence(prompt, {
            userId: user.id,
            workspaceId: user.workspaceId,
            selectedSourceIds: [pageRef.sourceId],
            includeNotes,
            limit: 6,
            fallbackToSelectedChunks: true,
          });
          if (fallbackDoc.passages.length > 0) {
            passages = [...passages, ...fallbackDoc.passages].slice(0, 10);
            scopeLabel = `${pageScoped.scopeLabel} + Book Overview`;
          }
        }
      }

      const gen = await executeGroundedGeneration({
        workspaceId: user.workspaceId,
        userId: user.id,
        notebookName: pageRef.sourceTitle || "Reader",
        topicLens,
        contextManifest: inventory.manifestText,
        providerKey: "local",
        modelId,
        mode,
        prompt,
        history,
        passages,
        conflicts: [],
        activityType: "reader_page_qa",
        useAuthorizedTestHarness: Boolean(body.useAuthorizedTestHarness),
      });

      if (gen.status !== "ok") {
        return attachCookie(
          NextResponse.json({
            ok: false,
            status: gen.status,
            setupMessage: gen.setupMessage,
            scopeLabel,
          })
        );
      }

      return attachCookie(
        NextResponse.json({
          ok: true,
          status: "ok",
          answer: gen.answer,
          modelId: gen.modelId,
          effectiveTopicLens: gen.effectiveTopicLens,
          scopeLabel,
          verifiedCitations: gen.verifiedCitations,
        })
      );
    }

    if (action === "save_output") {
      const spaceId = String(body.spaceId || "");
      const title = String(body.title || "Saved Studio Note").trim() || "Saved Studio Note";
      const content = sanitizeHtmlOrMarkdown(String(body.content || ""));
      const citations = Array.isArray(body.citations) ? body.citations : [];
      const { modelId } = resolveActiveGemmaModel(
        user.workspaceId,
        body.modelId ? String(body.modelId) : undefined
      );
      const mode = String(body.mode || "sources_only");

      const provenance = {
        providerKey: "local",
        modelId,
        mode,
        generatedAt: now,
        citationCount: citations.length,
      };

      const createdId = uid("page");
      const blocks = [{ id: uid("blk"), type: "text", content }];
      db.prepare(
        `INSERT INTO pages (
          id, workspace_id, space_id, user_id, title, icon, blocks_json, plain_text, revision, provenance_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'FileText', ?, ?, 1, ?, ?, ?)`
      ).run(
        createdId,
        user.workspaceId,
        spaceId,
        user.id,
        title,
        JSON.stringify(blocks),
        content,
        JSON.stringify(provenance),
        now,
        now
      );

      for (const c of citations as Array<Record<string, unknown>>) {
        // Only insert relational citations when referencing a persisted book/source chunk (not live PDF or live Note chunks)
        const cid = String(c.chunkId || "");
        const sid = String(c.sourceId || "");
        if (cid.startsWith("live_") || cid.startsWith("note_chk_") || sid.startsWith("note:")) continue;
        db.prepare(
          `INSERT INTO citations (
            id, user_id, workspace_id, target_type, target_id, source_id,
            source_version_id, source_version, chunk_id, evidence_id, quote,
            page_number, timestamp_start, section_heading, created_at
          ) VALUES (?, ?, ?, 'note', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          uid("cit"),
          user.id,
          user.workspaceId,
          createdId,
          sid,
          String(c.sourceVersionId),
          Number(c.sourceVersion || 1),
          cid,
          String(c.evidenceId),
          String(c.quote || ""),
          (c.pageNumber as number | null) ?? null,
          (c.timestampStart as string | null) ?? null,
          (c.sectionHeading as string | null) ?? null,
          now
        );
      }

      return attachCookie(NextResponse.json({ ok: true, createdId, provenance }));
    }

    // Default: send_message to local Qwen in Notebook Studio
    const spaceId = body.spaceId ? String(body.spaceId) : null;
    const requestedMode = (body.mode || "sources_only") as ChatMode;
    const scopeMode = String(body.scopeMode || "notebook_sources");
    const allNotebooks = scopeMode === "all_library";
    const includeNotes = body.includeNotes !== false;
    const topicLens = (body.topicLens ? String(body.topicLens) : "auto") as TopicLensId;
    const { modelId } = resolveActiveGemmaModel(
      user.workspaceId,
      body.modelId ? String(body.modelId) : undefined
    );
    const selectedSourceIds = Array.isArray(body.selectedSourceIds)
      ? (body.selectedSourceIds as string[])
      : undefined;
    const pageReference =
      body.pageReference && typeof body.pageReference === "object"
        ? (body.pageReference as IncomingPageReference)
        : null;
    const prompt = String(body.prompt || "").trim();

    if (!prompt) {
      return attachCookie(NextResponse.json({ error: "Enter a question or prompt." }, { status: 400 }));
    }

    const mode: ChatMode = requestedMode;
    let conversationId = body.conversationId ? String(body.conversationId) : "";

    if (!conversationId) {
      conversationId = uid("conv");
      db.prepare(
        `INSERT INTO conversations (
          id, workspace_id, space_id, user_id, title, mode, scope_type,
          selected_source_ids_json, provider_id, model_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'local', ?, ?, ?)`
      ).run(
        conversationId,
        user.workspaceId,
        spaceId,
        user.id,
        prompt.slice(0, 64),
        mode,
        allNotebooks ? "workspace_wide" : "selected_sources",
        JSON.stringify(selectedSourceIds || []),
        modelId,
        now,
        now
      );
    } else {
      const existing = db
        .prepare("SELECT id FROM conversations WHERE id = ? AND user_id = ? AND workspace_id = ?")
        .get(conversationId, user.id, user.workspaceId);
      if (!existing) {
        return attachCookie(NextResponse.json({ error: "Conversation not found." }, { status: 404 }));
      }
      db.prepare(
        `UPDATE conversations SET mode = ?, provider_id = 'local', model_id = ?, selected_source_ids_json = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      ).run(mode, modelId, JSON.stringify(selectedSourceIds || []), now, conversationId, user.id);

      if (action === "edit_message") {
        rewindConversationForEdit({
          userId: user.id,
          workspaceId: user.workspaceId,
          conversationId,
          spaceId,
          messageId: body.messageId ? String(body.messageId) : undefined,
          messageIndex: typeof body.messageIndex === "number" ? body.messageIndex : undefined,
          newPrompt: prompt,
        });
      }
    }

    const userMsgId = uid("msg");
    db.prepare(
      `INSERT INTO messages (
        id, conversation_id, user_id, role, content, mode, provider_id, model_id,
        scope_summary, citations_json, conflicts_json, context_summarized, created_at
      ) VALUES (?, ?, ?, 'user', ?, ?, 'local', ?, '', '[]', '[]', 0, ?)`
    ).run(userMsgId, conversationId, user.id, prompt, mode, modelId, now);

    const priorMessages = db
      .prepare(
        `SELECT role, content FROM messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC`
      )
      .all(conversationId, user.id) as Array<{ role: string; content: string }>;

    const inventory = buildContextInventory({
      userId: user.id,
      workspaceId: user.workspaceId,
      spaceId,
      selectedSourceIds: allNotebooks ? undefined : selectedSourceIds,
      includeNotes,
      allNotebooks,
    });

    let retrievalPassages: RetrievedEvidence[] = [];
    let retrievalConflicts: ReturnType<typeof retrieveAuthorizedEvidence>["conflicts"] = [];
    let consultedSources: ConsultedSourceInfo[] = [];
    let scopeLabel = "";

    const wholeBookQuestionWhileReading =
      Boolean(pageReference?.sourceId) &&
      isOverviewQuery(prompt) &&
      !/\bpages?\b/i.test(prompt);

    if (
      !allNotebooks &&
      pageReference &&
      !wholeBookQuestionWhileReading &&
      (pageReference.startPage || (pageReference.pagesText && pageReference.pagesText.length > 0))
    ) {
      const pageScoped = buildPageReferencedEvidence({
        userId: user.id,
        workspaceId: user.workspaceId,
        pageRef: pageReference,
      });
      retrievalPassages = pageScoped.passages;
      scopeLabel = pageScoped.scopeLabel;
      if (pageReference.sourceId) {
        consultedSources = [
          {
            id: pageReference.sourceId,
            title: pageReference.sourceTitle || "Document",
            sourceType: "pdf",
          },
        ];
      }

      // If the active page is a sparse cover/divider page (< 90 chars), supplement from the full source + notes
      const pageChars = retrievalPassages.reduce((acc, p) => acc + p.content.trim().length, 0);
      if (pageChars < 90 && pageReference.sourceId) {
        const supp = retrieveAuthorizedEvidence(prompt, {
          userId: user.id,
          workspaceId: user.workspaceId,
          spaceId,
          selectedSourceIds: [pageReference.sourceId],
          includeNotes,
          limit: 6,
          fallbackToSelectedChunks: true,
        });
        if (supp.passages.length > 0) {
          retrievalPassages = [...retrievalPassages, ...supp.passages].slice(0, 10);
          scopeLabel = `${pageScoped.scopeLabel} + Source Context`;
        }
      }
    } else {
      const broadFallback =
        mode === "brainstorm" ||
        (mode === "sources_explanation" && isYouTubeOrCreativePrompt(prompt)) ||
        isOverviewQuery(prompt);

      const effectiveSelectedIds = allNotebooks
        ? undefined
        : wholeBookQuestionWhileReading && pageReference?.sourceId
        ? [pageReference.sourceId]
        : selectedSourceIds;

      const retrieval = retrieveAuthorizedEvidence(prompt, {
        userId: user.id,
        workspaceId: user.workspaceId,
        spaceId,
        selectedSourceIds: effectiveSelectedIds,
        allNotebooks,
        includeNotes,
        limit: broadFallback || allNotebooks ? 11 : 10,
        fallbackToSelectedChunks: broadFallback,
      });
      retrievalPassages = retrieval.passages;
      retrievalConflicts = retrieval.conflicts;
      consultedSources = retrieval.consultedSources;
      scopeLabel = retrieval.scopeLabel;
    }

    const gen = await executeGroundedGeneration({
      workspaceId: user.workspaceId,
      userId: user.id,
      spaceId,
      notebookName: inventory.activeNotebookName,
      topicLens,
      contextManifest: inventory.manifestText,
      providerKey: "local",
      modelId,
      mode,
      prompt,
      history: priorMessages.slice(0, -1),
      passages: retrievalPassages,
      conflicts: retrievalConflicts,
      activityType: pageReference ? "chat_page_ref" : `chat_${mode}`,
      useAuthorizedTestHarness: Boolean(body.useAuthorizedTestHarness),
    });

    if (gen.status !== "ok") {
      return attachCookie(
        NextResponse.json({
          ok: false,
          status: gen.status,
          setupMessage: gen.setupMessage,
          conversationId,
          userMessageId: userMsgId,
          scopeLabel,
        })
      );
    }

    const assistantMsgId = uid("msg");
    db.prepare(
      `INSERT INTO messages (
        id, conversation_id, user_id, role, content, mode, provider_id, model_id,
        scope_summary, citations_json, conflicts_json, context_summarized, created_at
      ) VALUES (?, ?, ?, 'assistant', ?, ?, 'local', ?, ?, ?, ?, ?, ?)`
    ).run(
      assistantMsgId,
      conversationId,
      user.id,
      gen.answer,
      mode,
      gen.modelId,
      scopeLabel,
      JSON.stringify(gen.verifiedCitations),
      JSON.stringify(gen.conflicts),
      gen.contextSummarized ? 1 : 0,
      nowIso()
    );

    return attachCookie(
      NextResponse.json({
        ok: true,
        status: "ok",
        conversationId,
        userMessageId: userMsgId,
        messageId: assistantMsgId,
        answer: gen.answer,
        providerKey: "local",
        modelId: gen.modelId,
        mode,
        effectiveTopicLens: gen.effectiveTopicLens,
        scopeLabel,
        consultedSources,
        verifiedCitations: gen.verifiedCitations,
        conflicts: gen.conflicts,
      })
    );
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
