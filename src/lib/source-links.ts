import { getDb } from "./db.ts";

export interface SourceSpaceLink {
  id: string;
  source_id: string;
  space_id: string;
  user_id: string;
  sort_order: number;
  progress_pct: number;
  created_at: string;
}

/** Keep links to trashed items in storage for restore, but not in active views. */
export function getActiveSourceSpaceLinks(workspaceId: string, userId: string): SourceSpaceLink[] {
  return getDb().prepare(`SELECT ssl.* FROM source_space_links ssl
    JOIN sources s ON s.id = ssl.source_id
    JOIN spaces sp ON sp.id = ssl.space_id
    WHERE s.workspace_id = ? AND sp.workspace_id = ?
      AND ssl.user_id = ? AND s.user_id = ? AND sp.user_id = ?
      AND s.trashed_at IS NULL AND sp.trashed_at IS NULL`)
    .all(workspaceId, workspaceId, userId, userId, userId) as unknown as SourceSpaceLink[];
}
