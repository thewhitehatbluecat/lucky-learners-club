import fs from "node:fs";
import path from "node:path";
import { getDb, getStorageDir, uid, nowIso } from "./db.ts";
import { computeLocalHashEmbedding } from "./ingestion.ts";

export interface WorkspaceBackupBundle {
  format: "lifelonglearner-backup-v1";
  exportedAt: string;
  workspace: Record<string, unknown>;
  spaces: Array<Record<string, unknown>>;
  pages: Array<Record<string, unknown>>;
  collections: Array<Record<string, unknown>>;
  propertyDefinitions: Array<Record<string, unknown>>;
  records: Array<Record<string, unknown>>;
  sources: Array<Record<string, unknown>>;
  sourceVersions: Array<Record<string, unknown>>;
  sourceChunks: Array<Record<string, unknown>>;
  sourceSpaceLinks: Array<Record<string, unknown>>;
  tasks: Array<Record<string, unknown>>;
  taskGridLayouts?: Array<Record<string, unknown>>;
  artifacts: Array<Record<string, unknown>>;
  citations: Array<Record<string, unknown>>;
  studyTopics: Array<Record<string, unknown>>;
  questions: Array<Record<string, unknown>>;
  reviewSchedules: Array<Record<string, unknown>>;
  filesBase64: Record<string, string>;
}

export function exportWorkspaceBundle(workspaceId: string, userId: string): WorkspaceBackupBundle {
  const db = getDb();
  const ws = db
    .prepare(`SELECT * FROM workspaces WHERE id = ? AND user_id = ?`)
    .get(workspaceId, userId) as Record<string, unknown> | undefined;

  if (!ws) {
    throw new Error("Workspace not found or unauthorized.");
  }

  const spaces = db.prepare(`SELECT * FROM spaces WHERE workspace_id = ? AND user_id = ?`).all(workspaceId, userId) as Array<Record<string, unknown>>;
  const pages = db.prepare(`SELECT * FROM pages WHERE workspace_id = ? AND user_id = ?`).all(workspaceId, userId) as Array<Record<string, unknown>>;
  const collections = db.prepare(`SELECT * FROM collections WHERE workspace_id = ? AND user_id = ?`).all(workspaceId, userId) as Array<Record<string, unknown>>;
  const propertyDefinitions = db
    .prepare(
      `SELECT pd.* FROM property_definitions pd
       JOIN collections c ON c.id = pd.collection_id
       WHERE c.workspace_id = ? AND pd.user_id = ?`
    )
    .all(workspaceId, userId) as Array<Record<string, unknown>>;
  const records = db.prepare(`SELECT * FROM records WHERE workspace_id = ? AND user_id = ?`).all(workspaceId, userId) as Array<Record<string, unknown>>;
  const sources = db.prepare(`SELECT * FROM sources WHERE workspace_id = ? AND user_id = ?`).all(workspaceId, userId) as Array<Record<string, unknown>>;
  const sourceVersions = db
    .prepare(
      `SELECT sv.* FROM source_versions sv
       JOIN sources s ON s.id = sv.source_id
       WHERE s.workspace_id = ? AND sv.user_id = ?`
    )
    .all(workspaceId, userId) as Array<Record<string, unknown>>;
  const sourceChunks = db.prepare(`SELECT * FROM source_chunks WHERE workspace_id = ? AND user_id = ?`).all(workspaceId, userId) as Array<Record<string, unknown>>;
  const sourceSpaceLinks = db
    .prepare(
      `SELECT ssl.* FROM source_space_links ssl
       JOIN sources s ON s.id = ssl.source_id
       WHERE s.workspace_id = ? AND ssl.user_id = ?`
    )
    .all(workspaceId, userId) as Array<Record<string, unknown>>;
  const tasks = db.prepare(`SELECT * FROM tasks WHERE workspace_id = ? AND user_id = ?`).all(workspaceId, userId) as Array<Record<string, unknown>>;
  const taskGridLayouts = db
    .prepare(
      `SELECT tgl.* FROM task_grid_layouts tgl
       JOIN spaces sp ON sp.id = tgl.space_id
       WHERE sp.workspace_id = ? AND tgl.user_id = ?`
    )
    .all(workspaceId, userId) as Array<Record<string, unknown>>;
  const artifacts = db.prepare(`SELECT * FROM artifacts WHERE workspace_id = ? AND user_id = ?`).all(workspaceId, userId) as Array<Record<string, unknown>>;
  const citations = db.prepare(`SELECT * FROM citations WHERE workspace_id = ? AND user_id = ?`).all(workspaceId, userId) as Array<Record<string, unknown>>;
  const studyTopics = db.prepare(`SELECT * FROM study_topics WHERE workspace_id = ? AND user_id = ?`).all(workspaceId, userId) as Array<Record<string, unknown>>;
  const questions = db
    .prepare(
      `SELECT q.* FROM questions q
       JOIN study_topics st ON st.id = q.topic_id
       WHERE st.workspace_id = ? AND q.user_id = ?`
    )
    .all(workspaceId, userId) as Array<Record<string, unknown>>;
  const reviewSchedules = db
    .prepare(
      `SELECT rs.* FROM review_schedules rs
       JOIN study_topics st ON st.id = rs.topic_id
       WHERE st.workspace_id = ? AND rs.user_id = ?`
    )
    .all(workspaceId, userId) as Array<Record<string, unknown>>;

  // Include stored files encoded as base64 (never include API keys or provider_connections!)
  const filesBase64: Record<string, string> = {};
  for (const s of sources) {
    const key = s.storage_key as string | null;
    if (key) {
      const fullPath = path.join(getStorageDir(), key);
      if (fs.existsSync(fullPath)) {
        filesBase64[key] = fs.readFileSync(fullPath).toString("base64");
      }
    }
  }

  return {
    format: "lifelonglearner-backup-v1",
    exportedAt: nowIso(),
    workspace: ws,
    spaces,
    pages,
    collections,
    propertyDefinitions,
    records,
    sources,
    sourceVersions,
    sourceChunks,
    sourceSpaceLinks,
    tasks,
    taskGridLayouts,
    artifacts,
    citations,
    studyTopics,
    questions,
    reviewSchedules,
    filesBase64,
  };
}

export function importWorkspaceBundle(
  bundle: WorkspaceBackupBundle,
  targetWorkspaceId: string,
  targetUserId: string
): {
  importedSpaces: number;
  importedPages: number;
  importedSources: number;
  importedTasks: number;
} {
  if (bundle.format !== "lifelonglearner-backup-v1") {
    throw new Error("Unsupported backup format version.");
  }

  const db = getDb();
  const now = nowIso();

  // Appearance belongs to the importing account's workspace. Old bundles omit it.
  const importedTheme = bundle.workspace?.theme;
  const importedSidebar = bundle.workspace?.sidebar_collapsed;
  if (importedTheme === "dark" || importedTheme === "light" || importedSidebar === 0 || importedSidebar === 1) {
    db.prepare(`UPDATE workspaces SET theme = COALESCE(?, theme), sidebar_collapsed = COALESCE(?, sidebar_collapsed), updated_at = ? WHERE id = ? AND user_id = ?`).run(
      importedTheme === "dark" || importedTheme === "light" ? importedTheme : null,
      importedSidebar === 0 || importedSidebar === 1 ? importedSidebar : null,
      now, targetWorkspaceId, targetUserId
    );
  }

  // Map old IDs to new IDs or preserve if importing into a clean workspace
  const spaceIdMap = new Map<string, string>();
  const pageIdMap = new Map<string, string>();
  const colIdMap = new Map<string, string>();
  const recIdMap = new Map<string, string>();
  const srcIdMap = new Map<string, string>();
  const verIdMap = new Map<string, string>();
  const chkIdMap = new Map<string, string>();

  for (const sp of bundle.spaces || []) {
    const oldId = String(sp.id);
    const newId = uid("spc");
    spaceIdMap.set(oldId, newId);
    db.prepare(
      `INSERT INTO spaces (
        id, workspace_id, user_id, name, description, template_type, icon, color,
        local_only, active_tab, scroll_pos, meta_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId,
      targetWorkspaceId,
      targetUserId,
      String(sp.name),
      String(sp.description || ""),
      String(sp.template_type || "study_research"),
      String(sp.icon || "BookOpen"),
      String(sp.color || "#38bdf8"),
      Number(sp.local_only || 0),
      String(sp.active_tab || "overview"),
      Number(sp.scroll_pos || 0),
      String(sp.meta_json || "{}"),
      String(sp.created_at || now),
      now
    );
  }

  for (const pg of bundle.pages || []) {
    pageIdMap.set(String(pg.id), uid("page"));
  }
  for (const rec of bundle.records || []) {
    recIdMap.set(String(rec.id), uid("rec"));
  }

  for (const pg of bundle.pages || []) {
    const newId = pageIdMap.get(String(pg.id))!;
    const newSpaceId = spaceIdMap.get(String(pg.space_id)) || Array.from(spaceIdMap.values())[0];
    if (!newSpaceId) continue;
    const newParentId = pg.parent_page_id ? pageIdMap.get(String(pg.parent_page_id)) || null : null;
    const newRecId = pg.record_id ? recIdMap.get(String(pg.record_id)) || null : null;

    db.prepare(
      `INSERT INTO pages (
        id, workspace_id, space_id, user_id, parent_page_id, record_id,
        title, icon, blocks_json, plain_text, revision, provenance_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId,
      targetWorkspaceId,
      newSpaceId,
      targetUserId,
      newParentId,
      newRecId,
      String(pg.title),
      String(pg.icon || "FileText"),
      String(pg.blocks_json || "[]"),
      String(pg.plain_text || ""),
      Number(pg.revision || 1),
      pg.provenance_json ? String(pg.provenance_json) : null,
      String(pg.created_at || now),
      now
    );
  }

  for (const col of bundle.collections || []) {
    const newColId = uid("col");
    colIdMap.set(String(col.id), newColId);
    const newSpaceId = spaceIdMap.get(String(col.space_id));
    if (!newSpaceId) continue;

    db.prepare(
      `INSERT INTO collections (
        id, workspace_id, space_id, user_id, name, description, default_view,
        board_group_property, calendar_date_property, stages_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newColId,
      targetWorkspaceId,
      newSpaceId,
      targetUserId,
      String(col.name),
      String(col.description || ""),
      String(col.default_view || "table"),
      String(col.board_group_property || "status"),
      String(col.calendar_date_property || "date"),
      String(col.stages_json || "[]"),
      String(col.created_at || now),
      now
    );
  }

  for (const pd of bundle.propertyDefinitions || []) {
    const newColId = colIdMap.get(String(pd.collection_id));
    if (!newColId) continue;
    db.prepare(
      `INSERT INTO property_definitions (
        id, collection_id, user_id, key, name, prop_type, options_json, sort_order, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      uid("prop"),
      newColId,
      targetUserId,
      String(pd.key),
      String(pd.name),
      String(pd.prop_type),
      String(pd.options_json || "[]"),
      Number(pd.sort_order || 0),
      now
    );
  }

  for (const rec of bundle.records || []) {
    const newRecId = recIdMap.get(String(rec.id))!;
    const newColId = colIdMap.get(String(rec.collection_id));
    const newSpaceId = spaceIdMap.get(String(rec.space_id));
    if (!newColId || !newSpaceId) continue;
    const newPageId = rec.page_id ? pageIdMap.get(String(rec.page_id)) || null : null;

    db.prepare(
      `INSERT INTO records (
        id, collection_id, space_id, workspace_id, user_id, page_id, title, properties_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newRecId,
      newColId,
      newSpaceId,
      targetWorkspaceId,
      targetUserId,
      newPageId,
      String(rec.title),
      String(rec.properties_json || "{}"),
      String(rec.created_at || now),
      now
    );
  }

  for (const src of bundle.sources || []) {
    const oldSrcId = String(src.id);
    const newSrcId = uid("src");
    srcIdMap.set(oldSrcId, newSrcId);

    let newStorageKey: string | null = null;
    if (src.storage_key && bundle.filesBase64?.[String(src.storage_key)]) {
      const ext = path.extname(String(src.storage_key)) || ".bin";
      newStorageKey = `${targetUserId}/${newSrcId}${ext}`;
      const fullPath = path.join(getStorageDir(), newStorageKey);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, Buffer.from(bundle.filesBase64[String(src.storage_key)], "base64"));
    }

    db.prepare(
      `INSERT INTO sources (
        id, workspace_id, user_id, title, source_type, origin_url, author_channel,
        original_filename, storage_key, mime_type, current_version, status, status_message,
        youtube_use_type, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newSrcId,
      targetWorkspaceId,
      targetUserId,
      String(src.title),
      String(src.source_type),
      src.origin_url ? String(src.origin_url) : null,
      src.author_channel ? String(src.author_channel) : null,
      src.original_filename ? String(src.original_filename) : null,
      newStorageKey,
      src.mime_type ? String(src.mime_type) : "text/plain",
      Number(src.current_version || 1),
      String(src.status || "ready"),
      src.status_message ? String(src.status_message) : null,
      String(src.youtube_use_type || "learning"),
      String(src.created_at || now),
      now
    );
  }

  for (const sv of bundle.sourceVersions || []) {
    const newSrcId = srcIdMap.get(String(sv.source_id));
    if (!newSrcId) continue;
    const newVerId = uid("sver");
    verIdMap.set(String(sv.id), newVerId);

    db.prepare(
      `INSERT INTO source_versions (
        id, source_id, user_id, version, content_hash, extraction_method, raw_text, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newVerId,
      newSrcId,
      targetUserId,
      Number(sv.version || 1),
      String(sv.content_hash),
      String(sv.extraction_method || "imported"),
      String(sv.raw_text || ""),
      String(sv.metadata_json || "{}"),
      String(sv.created_at || now)
    );
  }

  for (const sc of bundle.sourceChunks || []) {
    const newSrcId = srcIdMap.get(String(sc.source_id));
    const newVerId = verIdMap.get(String(sc.source_version_id));
    if (!newSrcId || !newVerId) continue;
    const newChkId = uid("chk");
    chkIdMap.set(String(sc.id), newChkId);
    const content = String(sc.content || "");
    const emb = sc.embedding_json ? String(sc.embedding_json) : JSON.stringify(computeLocalHashEmbedding(content));

    db.prepare(
      `INSERT INTO source_chunks (
        id, source_id, source_version_id, user_id, workspace_id, version, chunk_index,
        evidence_id, content, page_number, section_heading, timestamp_start, timestamp_end,
        embedding_json, embedding_model, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local-hash-v1', ?)`
    ).run(
      newChkId,
      newSrcId,
      newVerId,
      targetUserId,
      targetWorkspaceId,
      Number(sc.version || 1),
      Number(sc.chunk_index || 0),
      String(sc.evidence_id),
      content,
      sc.page_number !== null && sc.page_number !== undefined ? Number(sc.page_number) : null,
      sc.section_heading ? String(sc.section_heading) : null,
      sc.timestamp_start ? String(sc.timestamp_start) : null,
      sc.timestamp_end ? String(sc.timestamp_end) : null,
      emb,
      now
    );

    db.prepare(
      `INSERT INTO source_chunks_fts (chunk_id, source_id, user_id, evidence_id, title, section_heading, content)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(newChkId, newSrcId, targetUserId, String(sc.evidence_id), "Imported Source", String(sc.section_heading || ""), content);
  }

  for (const ssl of bundle.sourceSpaceLinks || []) {
    const newSrcId = srcIdMap.get(String(ssl.source_id));
    const newSpcId = spaceIdMap.get(String(ssl.space_id));
    if (!newSrcId || !newSpcId) continue;
    db.prepare(
      `INSERT OR IGNORE INTO source_space_links (id, source_id, space_id, user_id, sort_order, progress_pct, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(uid("ssl"), newSrcId, newSpcId, targetUserId, Number(ssl.sort_order || 0), Number(ssl.progress_pct || 0), now);
  }

  const taskIdMap = new Map<string, string>();
  for (const t of bundle.tasks || []) {
    const oldTaskId = String(t.id);
    const newTaskId = uid("tsk");
    taskIdMap.set(oldTaskId, newTaskId);
    const newSpcId = t.space_id ? spaceIdMap.get(String(t.space_id)) || null : null;
    const oldLinkedPages = JSON.parse(String(t.linked_page_ids_json || "[]")) as string[];
    const newLinkedPages = oldLinkedPages.map((pid) => pageIdMap.get(pid) || pid);

    db.prepare(
      `INSERT INTO tasks (
        id, workspace_id, space_id, user_id, title, description, status, priority,
        estimated_minutes, due_date, steps_json, linked_page_ids_json, revision, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newTaskId,
      targetWorkspaceId,
      newSpcId,
      targetUserId,
      String(t.title),
      String(t.description || ""),
      String(t.status || "todo"),
      String(t.priority || "medium"),
      Number(t.estimated_minutes || 15),
      t.due_date ? String(t.due_date) : null,
      String(t.steps_json || "[]"),
      JSON.stringify(newLinkedPages),
      Number.isInteger(Number(t.revision)) && Number(t.revision) >= 1 ? Number(t.revision) : 1,
      now,
      now
    );
  }

  for (const tgl of bundle.taskGridLayouts || []) {
    const newSpcId = spaceIdMap.get(String(tgl.space_id));
    if (!newSpcId) continue;
    let parsedLayout: Array<{ id: string; width: number; startRow?: boolean }> = [];
    try {
      parsedLayout = JSON.parse(String(tgl.layout_json || "[]"));
    } catch {
      parsedLayout = [];
    }
    const remappedLayout = parsedLayout
      .map((item) => ({
        id: taskIdMap.get(String(item.id)) || String(item.id),
        width: item.width,
        startRow: Boolean(item.startRow),
      }))
      .filter((item) => [4, 6, 12].includes(item.width));
    db.prepare(
      `INSERT INTO task_grid_layouts (space_id, user_id, layout_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(space_id) DO UPDATE SET layout_json = excluded.layout_json, updated_at = excluded.updated_at`
    ).run(newSpcId, targetUserId, JSON.stringify(remappedLayout), now);
  }

  return {
    importedSpaces: spaceIdMap.size,
    importedPages: pageIdMap.size,
    importedSources: srcIdMap.size,
    importedTasks: (bundle.tasks || []).length,
  };
}

export function exportSpaceAsMarkdown(spaceId: string, userId: string): string {
  const db = getDb();
  const space = db.prepare(`SELECT * FROM spaces WHERE id = ? AND user_id = ?`).get(spaceId, userId) as
    | { name: string; description: string; template_type: string }
    | undefined;
  if (!space) throw new Error("Space not found.");

  const pages = db
    .prepare(`SELECT title, plain_text, updated_at FROM pages WHERE space_id = ? AND user_id = ? AND trashed_at IS NULL`)
    .all(spaceId, userId) as Array<{ title: string; plain_text: string; updated_at: string }>;

  const lines: string[] = [
    `# ${space.name}`,
    `Template: ${space.template_type} | Exported: ${nowIso()}`,
    ``,
    space.description,
    ``,
    `---`,
  ];

  for (const p of pages) {
    lines.push(`## ${p.title}`, `*Updated: ${p.updated_at}*`, ``, p.plain_text, ``, `---`);
  }

  return lines.join("\n");
}

export function exportCollectionAsCsv(collectionId: string, userId: string): string {
  const db = getDb();
  const props = db
    .prepare(`SELECT key, name FROM property_definitions WHERE collection_id = ? AND user_id = ? ORDER BY sort_order ASC`)
    .all(collectionId, userId) as Array<{ key: string; name: string }>;

  const records = db
    .prepare(`SELECT id, title, properties_json, updated_at FROM records WHERE collection_id = ? AND user_id = ? AND trashed_at IS NULL`)
    .all(collectionId, userId) as Array<{ id: string; title: string; properties_json: string; updated_at: string }>;

  const headers = ["Record_ID", "Title", ...props.map((p) => p.name), "Updated_At"];
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;

  const rows = [headers.map(esc).join(",")];
  for (const r of records) {
    const pObj = JSON.parse(r.properties_json || "{}") as Record<string, unknown>;
    const rowVals = [r.id, r.title, ...props.map((p) => pObj[p.key] ?? ""), r.updated_at];
    rows.push(rowVals.map(esc).join(","));
  }
  return rows.join("\n");
}
