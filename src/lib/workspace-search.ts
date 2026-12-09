import type { getDb } from "./db.ts";

export type SearchType = "space" | "page" | "task" | "source";
export type SearchResult = { id: string; type: SearchType; title: string; excerpt: string; spaceId: string | null };
type SearchUser = { id: string; workspaceId: string };

const types: SearchType[] = ["space", "page", "task", "source"];
export function searchWorkspace(db: ReturnType<typeof getDb>, user: SearchUser, input: { q: string; type?: string | null; spaceId?: string | null }): SearchResult[] {
  const q = input.q.trim();
  if (!q || q.length > 100 || (input.type && !types.includes(input.type as SearchType)) || (input.spaceId && input.spaceId.length > 100)) {
    throw new Error("Invalid search query.");
  }
  const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const scope = [user.workspaceId, user.id];
  const selected = input.type ? [input.type as SearchType] : types;
  const results: SearchResult[] = [];
  const add = (type: SearchType, sql: string, params: string[]) => {
    if (!selected.includes(type)) return;
    const rows = db.prepare(sql).all(...params) as Array<{ id: string; title: string; body: string; spaceId: string | null }>;
    for (const row of rows) {
      const body = row.body || "";
      const at = body.toLocaleLowerCase().indexOf(q.toLocaleLowerCase());
      const excerpt = at < 0 ? body.slice(0, 140) : body.slice(Math.max(0, at - 45), at + q.length + 90);
      results.push({ id: row.id, type, title: row.title, excerpt: excerpt.trim(), spaceId: row.spaceId });
    }
  };
  const spaceFilter = input.spaceId ? " AND s.id = ?" : "";
  add("space", `SELECT s.id, s.name AS title, s.description AS body, s.id AS spaceId FROM spaces s
    WHERE s.workspace_id = ? AND s.user_id = ? AND s.trashed_at IS NULL${spaceFilter}
    AND (s.name LIKE ? ESCAPE '\\' OR s.description LIKE ? ESCAPE '\\')`, [...scope, ...(input.spaceId ? [input.spaceId] : []), pattern, pattern]);
  const childFilter = input.spaceId ? " AND p.space_id = ?" : "";
  add("page", `SELECT p.id, p.title, p.plain_text AS body, p.space_id AS spaceId FROM pages p
    JOIN spaces s ON s.id = p.space_id AND s.user_id = p.user_id AND s.workspace_id = p.workspace_id AND s.trashed_at IS NULL
    WHERE p.workspace_id = ? AND p.user_id = ? AND p.trashed_at IS NULL${childFilter}
    AND (p.title LIKE ? ESCAPE '\\' OR p.plain_text LIKE ? ESCAPE '\\')`, [...scope, ...(input.spaceId ? [input.spaceId] : []), pattern, pattern]);
  const taskFilter = input.spaceId ? " AND t.space_id = ?" : "";
  add("task", `SELECT t.id, t.title, t.description AS body, t.space_id AS spaceId FROM tasks t
    LEFT JOIN spaces s ON s.id = t.space_id AND s.user_id = t.user_id AND s.workspace_id = t.workspace_id AND s.trashed_at IS NULL
    WHERE t.workspace_id = ? AND t.user_id = ? AND t.trashed_at IS NULL AND (t.space_id IS NULL OR s.id IS NOT NULL)${taskFilter}
    AND (t.title LIKE ? ESCAPE '\\' OR t.description LIKE ? ESCAPE '\\')`, [...scope, ...(input.spaceId ? [input.spaceId] : []), pattern, pattern]);
  const sourceFilter = input.spaceId ? " AND ssl.space_id = ?" : "";
  add("source", `SELECT DISTINCT src.id, src.title, '' AS body, ssl.space_id AS spaceId FROM sources src
    LEFT JOIN source_space_links ssl ON ssl.source_id = src.id AND ssl.user_id = src.user_id
    LEFT JOIN spaces s ON s.id = ssl.space_id AND s.workspace_id = src.workspace_id AND s.user_id = src.user_id AND s.trashed_at IS NULL
    WHERE src.workspace_id = ? AND src.user_id = ? AND src.trashed_at IS NULL AND (ssl.id IS NULL OR s.id IS NOT NULL)${sourceFilter}
    AND src.title LIKE ? ESCAPE '\\'`, [...scope, ...(input.spaceId ? [input.spaceId] : []), pattern]);
  const unique = new Map<string, SearchResult>();
  for (const result of results) unique.set(`${result.type}:${result.id}`, result);
  return [...unique.values()].sort((a, b) => {
    const aTitle = a.title.toLocaleLowerCase().includes(q.toLocaleLowerCase()) ? 0 : 1;
    const bTitle = b.title.toLocaleLowerCase().includes(q.toLocaleLowerCase()) ? 0 : 1;
    return aTitle - bTitle || types.indexOf(a.type) - types.indexOf(b.type) || a.title.localeCompare(b.title);
  }).slice(0, 20);
}
