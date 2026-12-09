import { getDb, uid, nowIso } from "./db.ts";

export interface StoredChatMessage {
  id: string;
  conversation_id: string;
  user_id: string;
  role: "user" | "assistant";
  content: string;
  mode: string;
  provider_id: string;
  model_id: string;
  scope_summary: string;
  citations_json: string;
  conflicts_json: string;
  context_summarized: number;
  created_at: string;
}

/**
 * Rewinds a conversation from a target user message onward so an edited message
 * can be re-sent cleanly without leaving stale downstream turns in context.
 */
export function rewindConversationForEdit(input: {
  userId: string;
  workspaceId: string;
  conversationId: string;
  spaceId?: string | null;
  messageId?: string;
  messageIndex?: number;
  newPrompt: string;
}): { remainingMessages: Array<{ id: string; role: string; content: string }>; isFirstTurn: boolean } {
  const db = getDb();
  const trimmed = input.newPrompt.trim();
  if (!trimmed) {
    throw new Error("Message cannot be empty.");
  }

  const conv = db
    .prepare(
      `SELECT id FROM conversations WHERE id = ? AND user_id = ? AND workspace_id = ? AND (? IS NULL OR space_id IS ?)`
    )
    .get(
      input.conversationId,
      input.userId,
      input.workspaceId,
      input.spaceId ?? null,
      input.spaceId ?? null
    ) as { id: string } | undefined;

  if (!conv) {
    throw new Error("Chat not found in this workspace.");
  }

  const allMessages = db
    .prepare(
      `SELECT rowid as _rowid, id, role, content FROM messages
       WHERE conversation_id = ? AND user_id = ?
       ORDER BY created_at ASC, rowid ASC`
    )
    .all(input.conversationId, input.userId) as Array<{
    _rowid: number;
    id: string;
    role: string;
    content: string;
  }>;

  let targetIdx = -1;
  if (input.messageId) {
    targetIdx = allMessages.findIndex((m) => m.id === input.messageId && m.role === "user");
  }
  if (targetIdx === -1 && typeof input.messageIndex === "number" && input.messageIndex >= 0) {
    if (input.messageIndex < allMessages.length && allMessages[input.messageIndex]?.role === "user") {
      targetIdx = input.messageIndex;
    }
  }

  if (targetIdx === -1) {
    throw new Error("Could not find the selected user message to edit.");
  }

  const targetRowId = allMessages[targetIdx]._rowid;
  db.prepare(`DELETE FROM messages WHERE conversation_id = ? AND user_id = ? AND rowid >= ?`).run(
    input.conversationId,
    input.userId,
    targetRowId
  );

  const isFirstTurn = targetIdx === 0;
  if (isFirstTurn) {
    db.prepare(`UPDATE conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?`).run(
      trimmed.slice(0, 60),
      nowIso(),
      input.conversationId,
      input.userId
    );
  }

  const remainingMessages = allMessages.slice(0, targetIdx).map(({ id, role, content }) => ({
    id,
    role,
    content,
  }));

  return { remainingMessages, isFirstTurn };
}

export function appendUserMessage(input: {
  conversationId: string;
  userId: string;
  content: string;
  mode: string;
  providerKey: string;
  modelId: string;
  scopeSummary?: string;
}): string {
  const db = getDb();
  const id = uid("msg");
  db.prepare(
    `INSERT INTO messages (
      id, conversation_id, user_id, role, content, mode, provider_id, model_id,
      scope_summary, citations_json, conflicts_json, context_summarized, created_at
    ) VALUES (?, ?, ?, 'user', ?, ?, ?, ?, ?, '[]', '[]', 0, ?)`
  ).run(
    id,
    input.conversationId,
    input.userId,
    input.content,
    input.mode,
    input.providerKey,
    input.modelId,
    input.scopeSummary || "",
    nowIso()
  );
  return id;
}
