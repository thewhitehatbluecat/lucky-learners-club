import { getDb } from "./db.ts";
import { chunkPlainOrMarkdown, computeLocalHashEmbedding, cosineSimilarity } from "./ingestion.ts";

export interface RetrievedEvidence {
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  sourceType: string;
  sourceVersionId: string;
  version: number;
  currentSourceVersion: number;
  isStaleVersion: boolean;
  evidenceId: string;
  content: string;
  pageNumber: number | null;
  sectionHeading: string | null;
  timestampStart: string | null;
  timestampEnd: string | null;
  score: number;
  retrievalMethod: "hybrid_fts_vector" | "keyword_fts" | "vector";
}

export interface RetrievalScope {
  userId: string;
  workspaceId: string;
  spaceId?: string | null;
  selectedSourceIds?: string[];
  workspaceWide?: boolean;
  /** When true, searches across ALL notebooks (all books/sources + notes in workspace). */
  allNotebooks?: boolean;
  /** When true, searches live user Notes (`pages`) alongside Books/Sources. */
  includeNotes?: boolean;
  limit?: number;
  fallbackToSelectedChunks?: boolean;
}

export interface ContextInventoryBook {
  id: string;
  title: string;
  sourceType: string;
  notebookIds: string[];
  chunkCount: number;
}

export interface ContextInventoryNote {
  id: string;
  spaceId: string;
  notebookName: string;
  title: string;
  category: string;
  status: string;
  wordCount: number;
  updatedAt: string;
}

export interface ContextInventorySummary {
  activeNotebookId: string | null;
  activeNotebookName: string;
  notebooks: Array<{ id: string; name: string; description: string }>;
  booksInScope: ContextInventoryBook[];
  notesInScope: ContextInventoryNote[];
  totalWorkspaceBooks: number;
  totalWorkspaceNotes: number;
  manifestText: string;
}

export interface ConflictNotice {
  topicTerm: string;
  sourceAId: string;
  sourceATitle: string;
  evidenceAId: string;
  claimA: string;
  sourceBId: string;
  sourceBTitle: string;
  evidenceBId: string;
  claimB: string;
}

export type ConsultedSourceInfo = {
  id: string;
  title: string;
  sourceType: string;
};

const IMPORTANT_SHORT_TERMS = new Set([
  "pi",
  "ai",
  "ml",
  "os",
  "ip",
  "vm",
  "db",
  "io",
  "qa",
  "ui",
  "ux",
  "ci",
  "cd",
  "ad",
  "ir",
  "ca",
  "pk",
  "l2",
  "l3",
  "l4",
  "l7",
  "s3",
  "go",
  "js",
  "ts",
  "a+",
  "n+",
  "s+",
  "c#",
]);

const STOP_WORDS = new Set([
  "what",
  "when",
  "where",
  "which",
  "who",
  "whom",
  "whose",
  "why",
  "how",
  "does",
  "did",
  "are",
  "is",
  "was",
  "were",
  "can",
  "could",
  "would",
  "should",
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "these",
  "those",
  "from",
  "into",
  "about",
  "according",
  "source",
  "sources",
  "book",
  "books",
  "pdf",
  "file",
  "files",
  "explain",
  "tell",
  "describe",
  "give",
  "show",
  "please",
  "have",
  "has",
  "had",
  "your",
  "you",
  "within",
  "though",
  "more",
  "most",
  "some",
  "very",
]);

const CREATIVE_META_WORDS = new Set([
  "brainstorm",
  "brainstorming",
  "youtube",
  "video",
  "videos",
  "script",
  "scripts",
  "scripting",
  "creative",
  "creatively",
  "thinking",
  "ideas",
  "idea",
  "angles",
  "angle",
  "hooks",
  "hook",
  "channel",
  "audience",
  "storytelling",
  "broll",
  "outline",
  "draft",
  "generate",
  "write",
  "documentation",
  "document",
  "docs",
  "based",
  "using",
  "create",
  "summary",
  "summarize",
  "overview",
  "cover",
  "covers",
  "covered",
  "concepts",
  "concept",
  "topics",
  "topic",
  "main",
  "key",
  "important",
  "specific",
]);

/** Extract normalized search tokens while preserving technical terms like "pi", "a+", "cysa+", "cs0-003". */
export function extractSearchTokens(text: string): string[] {
  const lower = text.toLowerCase();
  const rawTokens = lower
    .replace(/[^a-z0-9+#.-]+/g, " ")
    .split(/\s+/)
    .map((t) => t.replace(/^[.-]+|[.-]+$/g, ""))
    .filter(Boolean);

  const tokens: string[] = [];
  for (const tok of rawTokens) {
    if (STOP_WORDS.has(tok)) continue;
    if (tok.length > 2 || IMPORTANT_SHORT_TERMS.has(tok) || /[+#\d]/.test(tok)) {
      tokens.push(tok);
      // Also index base word when token ends with "+" (e.g. "cysa+" -> "cysa")
      if (tok.endsWith("+") && tok.length > 2) {
        const base = tok.slice(0, -1);
        if (base.length > 2 && !STOP_WORDS.has(base)) tokens.push(base);
      }
    }
  }
  return Array.from(new Set(tokens));
}

/** Bounded Levenshtein edit distance (early-exits past maxDist=2 for speed). */
function boundedEditDistance(a: string, b: string, maxDist = 2): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

/** Fuzzy token match supporting typos like "rasberry" <-> "raspberry" or "stills" <-> "skills". */
function tokenSimilarity(queryTok: string, targetTok: string): number {
  if (queryTok === targetTok) return 1.0;
  if (targetTok.length >= 4 && queryTok.length >= 4) {
    if (targetTok.startsWith(queryTok) || queryTok.startsWith(targetTok)) {
      return 0.88;
    }
    const maxDist = queryTok.length >= 7 ? 2 : 1;
    const dist = boundedEditDistance(queryTok, targetTok, maxDist);
    if (dist <= maxDist) {
      return Number((1 - dist / Math.max(queryTok.length, targetTok.length)).toFixed(3));
    }
  }
  return 0;
}

/** Score how strongly a user query names or targets a specific source title (0..1). */
export function scoreSourceTitleMatch(query: string, sourceTitle: string): number {
  const qTokens = extractSearchTokens(query).filter((t) => !CREATIVE_META_WORDS.has(t));
  if (qTokens.length === 0) return 0;

  const titleNormalized = sourceTitle.replace(/[_-]+/g, " ");
  const titleTokens = extractSearchTokens(titleNormalized).filter(
    (t) => !["study", "guide", "edition", "exam", "complete", "official", "book", "dummies", "practical", "beginners"].includes(t)
  );
  const allTitleTokens = extractSearchTokens(titleNormalized);
  const pool = titleTokens.length > 0 ? titleTokens : allTitleTokens;
  if (pool.length === 0) return 0;

  let matchedSum = 0;
  for (const qt of qTokens) {
    let best = 0;
    for (const tt of pool) {
      const sim = tokenSimilarity(qt, tt);
      if (sim > best) best = sim;
    }
    matchedSum += best;
  }

  return Number(Math.min(1, matchedSum / qTokens.length).toFixed(4));
}

/** Detect publisher legal disclaimers, copyright pages, and dedications so they don't pollute answers. */
export function isBoilerplateChunk(content: string, queryLower = ""): boolean {
  const trimmed = content.replace(/\s+/g, " ").trim();
  if (trimmed.length < 28) return true;

  // Allow front-matter if user explicitly asks about copyright, author, publisher, or ISBN
  if (/\b(author|authors|wrote|publisher|wiley|copyright|isbn|edition|published)\b/.test(queryLower)) {
    return false;
  }

  const lower = trimmed.toLowerCase();
  const legalSignals = [
    "all rights reserved",
    "limit of liability",
    "disclaimer of warranty",
    "no part of this publication may be reproduced",
    "library of congress",
    "www.copyright.com",
    "trademarks: wiley",
    "john wiley & sons",
    "danvers, ma 01923",
    "i dedicate this book to",
    "about the technical editor",
    "magazine subscriptions",
    "publishing director:",
    "select publisher services",
    "po box ",
    "creative commons",
  ];
  let hits = 0;
  for (const sig of legalSignals) {
    if (lower.includes(sig)) hits += 1;
  }
  if (hits >= 1 && trimmed.length < 750) return true;
  return false;
}

/** Determine whether the user is asking what a book/source is about or requesting a high-level overview. */
export function isOverviewQuery(query: string): boolean {
  const q = query.trim().toLowerCase();
  if (
    /\b(summarize|summary|overview|what\s+is\s+this\s+(?:book|source|document|guide|pdf)|what\s+(?:is|are)\s+the\s+(?:book|source|sources)\s+about|what\s+does\s+(?:this|the)\s+(?:book|guide|source|document)\s+cover|describe\s+(?:this|the)\s+(?:book|source|guide|document)|table\s+of\s+contents|chapters|key\s+concepts|main\s+topics|study\s+guide|outline)\b/i.test(
      q
    )
  ) {
    return true;
  }
  return false;
}

type RawChunkRow = {
  chunk_id: string;
  source_id: string;
  source_title: string;
  source_type: string;
  source_version_id: string;
  version: number;
  current_version: number;
  chunk_index: number;
  evidence_id: string;
  content: string;
  page_number: number | null;
  section_heading: string | null;
  timestamp_start: string | null;
  timestamp_end: string | null;
  embedding_json?: string | null;
};

function rowToEvidence(
  row: RawChunkRow,
  score: number,
  method: RetrievedEvidence["retrievalMethod"] = "hybrid_fts_vector"
): RetrievedEvidence {
  return {
    chunkId: row.chunk_id,
    sourceId: row.source_id,
    sourceTitle: row.source_title,
    sourceType: row.source_type,
    sourceVersionId: row.source_version_id,
    version: row.version,
    currentSourceVersion: row.current_version,
    isStaleVersion: row.version < row.current_version,
    evidenceId: row.evidence_id,
    content: row.content,
    pageNumber: row.page_number,
    sectionHeading: row.section_heading,
    timestampStart: row.timestamp_start,
    timestampEnd: row.timestamp_end,
    score: Number(score.toFixed(4)),
    retrievalMethod: method,
  };
}

/**
 * Select high-signal structural overview chunks (Introduction, What This Book Covers,
 * Contents at a Glance, Objective Map, and spread chapter openings) while skipping
 * publisher copyright/dedication front-matter.
 */
function selectSourceOverviewPassages(
  db: ReturnType<typeof getDb>,
  userId: string,
  workspaceId: string,
  sourceId: string,
  maxSlots: number
): RetrievedEvidence[] {
  const earlyRows = db
    .prepare(
      `SELECT c.id as chunk_id, c.source_id, s.title as source_title, s.source_type,
              c.source_version_id, c.version, s.current_version, c.chunk_index, c.evidence_id,
              c.content, c.page_number, c.section_heading, c.timestamp_start, c.timestamp_end
       FROM source_chunks c
       JOIN sources s ON s.id = c.source_id
       WHERE c.user_id = ? AND c.workspace_id = ? AND c.source_id = ?
         AND c.version = s.current_version AND s.trashed_at IS NULL
       ORDER BY c.chunk_index ASC
       LIMIT 120`
    )
    .all(userId, workspaceId, sourceId) as RawChunkRow[];

  if (earlyRows.length === 0) return [];

  // For short documents (<= 12 chunks), simply take non-boilerplate chunks in order
  if (earlyRows.length <= 12) {
    return earlyRows
      .filter((r) => !isBoilerplateChunk(r.content))
      .slice(0, maxSlots)
      .map((r, idx) => rowToEvidence(r, 0.95 - idx * 0.02, "keyword_fts"));
  }

  const scoredEarly: Array<{ row: RawChunkRow; score: number }> = [];
  for (const r of earlyRows) {
    if (isBoilerplateChunk(r.content)) continue;
    const text = `${r.section_heading || ""} ${r.content}`.toLowerCase();
    let score = 0.35;

    if (/\b(what\s+does\s+this\s+book\s+cover|what\s+is\s+(?:the\s+|a\s+)?[a-z0-9+\s]{2,25}\?|in\s+this\s+book|about\s+this\s+book|book\s+overview|course\s+overview|who\s+should\s+(?:read|buy))\b/.test(text)) {
      score += 0.62;
    }
    if (/\b(contents\s+at\s+a\s+glance|chapter\s+\d+\b[\s\S]*chapter\s+\d+\b|domain\s+[ivx1-5]\b|part\s+i\b)\b/.test(text)) {
      score += 0.56;
    }
    if (/\b(objective\s+map|exam\s+objectives|1\.1\s+explain|chapter\s+\d+\s*:)\b/.test(text)) {
      score += 0.48;
    }
    if (/\b(introduction|welcome\s+to|getting\s+started|fundamentals|overview)\b/.test(text)) {
      score += 0.22;
    }
    if (r.content.trim().length >= 160) {
      score += 0.12;
    }
    scoredEarly.push({ row: r, score });
  }

  scoredEarly.sort((a, b) => b.score - a.score || a.row.chunk_index - b.row.chunk_index);
  const chosen: RawChunkRow[] = [];
  const usedIds = new Set<string>();

  const strongStructuralCount = scoredEarly.filter((s) => s.score >= 0.72).length;
  const earlyQuota = strongStructuralCount >= maxSlots ? maxSlots : Math.max(2, maxSlots - 1);

  for (const item of scoredEarly) {
    if (chosen.length >= earlyQuota) break;
    usedIds.add(item.row.chunk_id);
    chosen.push(item.row);
  }

  // Add 1-2 substantive mid/late-book chapter overview chunks for breadth across large books
  if (chosen.length < maxSlots) {
    const countRow = db
      .prepare(
        `SELECT MAX(chunk_index) as max_idx FROM source_chunks WHERE source_id = ? AND user_id = ?`
      )
      .get(sourceId, userId) as { max_idx: number | null } | undefined;
    const maxIdx = countRow?.max_idx || earlyRows.length;
    if (maxIdx > 120) {
      const sampleAnchors = [Math.floor(maxIdx * 0.32), Math.floor(maxIdx * 0.68)];
      for (const anchor of sampleAnchors) {
        if (chosen.length >= maxSlots) break;
        const midRow = db
          .prepare(
            `SELECT c.id as chunk_id, c.source_id, s.title as source_title, s.source_type,
                    c.source_version_id, c.version, s.current_version, c.chunk_index, c.evidence_id,
                    c.content, c.page_number, c.section_heading, c.timestamp_start, c.timestamp_end
             FROM source_chunks c
             JOIN sources s ON s.id = c.source_id
             WHERE c.user_id = ? AND c.workspace_id = ? AND c.source_id = ?
               AND c.version = s.current_version AND c.chunk_index >= ? AND length(c.content) >= 200
             ORDER BY c.chunk_index ASC
             LIMIT 1`
          )
          .get(userId, workspaceId, sourceId, anchor) as RawChunkRow | undefined;
        if (midRow && !usedIds.has(midRow.chunk_id) && !isBoilerplateChunk(midRow.content)) {
          usedIds.add(midRow.chunk_id);
          chosen.push(midRow);
        }
      }
    }
  }

  // Sort selected overview chunks in natural reading order so the model sees TOC -> Intro -> Chapters coherently
  chosen.sort((a, b) => a.chunk_index - b.chunk_index);
  return chosen.slice(0, maxSlots).map((r, i) => rowToEvidence(r, 0.96 - i * 0.02, "keyword_fts"));
}

type NoteRow = {
  id: string;
  space_id: string;
  notebook_name: string;
  title: string;
  category: string | null;
  status: string | null;
  plain_text: string;
  blocks_json: string;
  updated_at: string;
};

function extractNotePlainMarkdown(row: Pick<NoteRow, "plain_text" | "blocks_json">): string {
  const plain = (row.plain_text || "").trim();
  if (plain) return plain;
  try {
    const blocks = JSON.parse(row.blocks_json || "[]") as Array<{ content?: string }>;
    if (Array.isArray(blocks)) {
      return blocks
        .map((b) => (typeof b?.content === "string" ? b.content : ""))
        .filter(Boolean)
        .join("\n\n")
        .trim();
    }
  } catch {
    // ignore
  }
  return "";
}

function isNotesFocusedQuery(query: string): boolean {
  return /\b(my\s+notes?|the\s+notes?|notes?\b|meeting|meetings|transcript|summary|action\s+items?|what\s+did\s+i\s+write|takeaways)\b/i.test(
    query
  );
}

/**
 * Live retrieval over the user's Studio Notes (`pages` table).
 * Always reflects the latest autosaved edits without requiring manual "Add as Source".
 */
export function retrieveNotePassages(
  query: string,
  opts: {
    userId: string;
    workspaceId: string;
    spaceId?: string | null;
    allNotebooks?: boolean;
    limit?: number;
    fallbackToRecent?: boolean;
  }
): {
  passages: RetrievedEvidence[];
  consultedNotes: ConsultedSourceInfo[];
  noteIds: Set<string>;
} {
  const db = getDb();
  const limit = Math.max(1, opts.limit ?? 5);

  const rows = (
    opts.allNotebooks || !opts.spaceId
      ? db
          .prepare(
            `SELECT p.id, p.space_id, sp.name as notebook_name, p.title, p.category, p.status,
                    p.plain_text, p.blocks_json, p.updated_at
             FROM pages p
             JOIN spaces sp ON sp.id = p.space_id AND sp.trashed_at IS NULL
             WHERE p.user_id = ? AND p.workspace_id = ? AND p.trashed_at IS NULL
             ORDER BY p.updated_at DESC
             LIMIT 120`
          )
          .all(opts.userId, opts.workspaceId)
      : db
          .prepare(
            `SELECT p.id, p.space_id, sp.name as notebook_name, p.title, p.category, p.status,
                    p.plain_text, p.blocks_json, p.updated_at
             FROM pages p
             JOIN spaces sp ON sp.id = p.space_id AND sp.trashed_at IS NULL
             WHERE p.user_id = ? AND p.workspace_id = ? AND p.space_id = ? AND p.trashed_at IS NULL
             ORDER BY p.updated_at DESC
             LIMIT 80`
          )
          .all(opts.userId, opts.workspaceId, opts.spaceId)
  ) as NoteRow[];

  const nonEmptyNotes = rows
    .map((r) => ({ row: r, body: extractNotePlainMarkdown(r) }))
    .filter((item) => item.body.length >= 16);

  if (nonEmptyNotes.length === 0) {
    return { passages: [], consultedNotes: [], noteIds: new Set<string>() };
  }

  const consultedNotes: ConsultedSourceInfo[] = nonEmptyNotes.map(({ row }) => ({
    id: `note:${row.id}`,
    title: row.title || "Untitled Note",
    sourceType: "note",
  }));
  const noteIds = new Set(nonEmptyNotes.map(({ row }) => row.id));

  const allTokens = extractSearchTokens(query);
  const domainTerms = allTokens.filter((w) => !CREATIVE_META_WORDS.has(w));
  const queryTerms = domainTerms.length > 0 ? domainTerms : allTokens;
  const queryVec = computeLocalHashEmbedding(query);
  const overviewIntent = isOverviewQuery(query) || isNotesFocusedQuery(query);

  const scored: RetrievedEvidence[] = [];

  for (const { row, body } of nonEmptyNotes) {
    const titleScore = scoreSourceTitleMatch(query, `${row.title} ${row.category || ""} ${row.notebook_name}`);
    const chunks = chunkPlainOrMarkdown(body);
    const shortId = row.id.slice(-5).toUpperCase();

    chunks.forEach((sec, idx) => {
      const content = sec.content.trim();
      if (content.length < 16) return;

      const bodyLower = `${sec.sectionHeading || ""} ${content}`.toLowerCase();
      const fullLower = `${row.title} ${row.category || ""} ${row.notebook_name} ${bodyLower}`.toLowerCase();

      let termHits = 0;
      for (const qt of queryTerms) {
        if (bodyLower.includes(qt)) termHits += 1;
        else if (fullLower.includes(qt)) termHits += 0.7;
      }

      const keywordScore =
        queryTerms.length > 0 ? Math.min(1, termHits / queryTerms.length) : 0.35;
      const vecScore = Math.max(0, cosineSimilarity(queryVec, computeLocalHashEmbedding(content)));

      // Relevance gate when query has specific domain terms and isn't asking broadly about notes
      if (
        queryTerms.length > 0 &&
        termHits === 0 &&
        titleScore < 0.45 &&
        !opts.fallbackToRecent &&
        !overviewIntent
      ) {
        return;
      }

      let combined = keywordScore * 0.58 + titleScore * 0.24 + vecScore * 0.12;
      if (queryTerms.length >= 2 && bodyLower.includes(queryTerms.slice(0, 2).join(" "))) {
        combined += 0.14;
      }
      if (isNotesFocusedQuery(query)) {
        combined += 0.12;
      }
      if (idx === 0 && (overviewIntent || opts.fallbackToRecent)) {
        combined += 0.08;
      }

      const sectionLabel = [
        row.category ? `${row.category}` : null,
        sec.sectionHeading && sec.sectionHeading !== "Introduction" ? sec.sectionHeading : null,
        opts.allNotebooks ? row.notebook_name : null,
      ]
        .filter(Boolean)
        .join(" · ");

      scored.push({
        chunkId: `note_chk_${row.id}_${idx}`,
        sourceId: `note:${row.id}`,
        sourceTitle: `${row.title || "Untitled Note"} (Note)`,
        sourceType: "note",
        sourceVersionId: `note_v1_${row.id}`,
        version: 1,
        currentSourceVersion: 1,
        isStaleVersion: false,
        evidenceId: `EV-NOTE-${shortId}-${idx + 1}`,
        content,
        pageNumber: null,
        sectionHeading: sectionLabel || "Personal Note",
        timestampStart: null,
        timestampEnd: null,
        score: Number(combined.toFixed(4)),
        retrievalMethod: "hybrid_fts_vector",
      });
    });
  }

  scored.sort((a, b) => b.score - a.score);

  // Ensure breadth across multiple notes (max 2 chunks per note on first pass)
  const chosen: RetrievedEvidence[] = [];
  const overflow: RetrievedEvidence[] = [];
  const perNoteCounts = new Map<string, number>();

  for (const p of scored) {
    if (chosen.length >= limit) break;
    const count = perNoteCounts.get(p.sourceId) || 0;
    if (count < 2) {
      perNoteCounts.set(p.sourceId, count + 1);
      chosen.push(p);
    } else {
      overflow.push(p);
    }
  }
  for (const p of overflow) {
    if (chosen.length >= limit) break;
    chosen.push(p);
  }

  return { passages: chosen, consultedNotes, noteIds };
}

/**
 * Builds an up-to-date inventory of all Notebooks, Books/Sources, and Notes accessible
 * to the local AI agent, plus a compact manifest block injected into Qwen's context.
 */
export function buildContextInventory(params: {
  userId: string;
  workspaceId: string;
  spaceId?: string | null;
  selectedSourceIds?: string[];
  includeNotes?: boolean;
  allNotebooks?: boolean;
}): ContextInventorySummary {
  const db = getDb();
  const notebooks = db
    .prepare(
      `SELECT id, name, description FROM spaces
       WHERE user_id = ? AND workspace_id = ? AND trashed_at IS NULL
       ORDER BY created_at ASC`
    )
    .all(params.userId, params.workspaceId) as Array<{
    id: string;
    name: string;
    description: string;
  }>;

  const notebookMap = new Map(notebooks.map((n) => [n.id, n.name]));
  const activeNb = notebooks.find((n) => n.id === params.spaceId) || notebooks[0] || null;

  const allLinks = db
    .prepare(`SELECT source_id, space_id FROM source_space_links WHERE user_id = ?`)
    .all(params.userId) as Array<{ source_id: string; space_id: string }>;
  const spacesBySource = new Map<string, string[]>();
  for (const link of allLinks) {
    const arr = spacesBySource.get(link.source_id) || [];
    arr.push(link.space_id);
    spacesBySource.set(link.source_id, arr);
  }

  const allSources = db
    .prepare(
      `SELECT s.id, s.title, s.source_type, s.origin_url,
              (SELECT COUNT(*) FROM source_chunks c WHERE c.source_id = s.id AND c.version = s.current_version) as chunk_count
       FROM sources s
       WHERE s.user_id = ? AND s.workspace_id = ? AND s.status = 'ready' AND s.trashed_at IS NULL
       ORDER BY s.updated_at DESC`
    )
    .all(params.userId, params.workspaceId) as Array<{
    id: string;
    title: string;
    source_type: string;
    origin_url: string | null;
    chunk_count: number;
  }>;

  const allNotesRows = db
    .prepare(
      `SELECT p.id, p.space_id, sp.name as notebook_name, p.title, p.category, p.status,
              p.plain_text, p.blocks_json, p.updated_at
       FROM pages p
       JOIN spaces sp ON sp.id = p.space_id AND sp.trashed_at IS NULL
       WHERE p.user_id = ? AND p.workspace_id = ? AND p.trashed_at IS NULL
       ORDER BY p.updated_at DESC`
    )
    .all(params.userId, params.workspaceId) as NoteRow[];

  const allNotes: ContextInventoryNote[] = allNotesRows
    .map((r) => {
      const body = extractNotePlainMarkdown(r);
      const wordCount = body ? body.split(/\s+/).filter(Boolean).length : 0;
      return {
        id: r.id,
        spaceId: r.space_id,
        notebookName: r.notebook_name,
        title: r.title || "Untitled Note",
        category: r.category || "Study",
        status: r.status || "in_progress",
        wordCount,
        updatedAt: r.updated_at,
      };
    })
    .filter((n) => n.wordCount > 0);

  const selectedSet = Array.isArray(params.selectedSourceIds)
    ? new Set(params.selectedSourceIds)
    : null;

  const booksInScope: ContextInventoryBook[] = allSources
    .filter((s) => {
      // Avoid duplicating note-backed sources when live notes are already included
      if (params.includeNotes !== false && s.origin_url?.startsWith("note://")) return false;
      const linkedSpaces = spacesBySource.get(s.id) || [];
      if (params.allNotebooks) return true;
      if (selectedSet) {
        if (!selectedSet.has(s.id)) return false;
        return !params.spaceId || linkedSpaces.includes(params.spaceId);
      }
      if (params.spaceId) return linkedSpaces.includes(params.spaceId);
      return true;
    })
    .map((s) => ({
      id: s.id,
      title: s.title,
      sourceType: s.source_type,
      notebookIds: spacesBySource.get(s.id) || [],
      chunkCount: Number(s.chunk_count || 0),
    }));

  const notesInScope: ContextInventoryNote[] =
    params.includeNotes === false
      ? []
      : params.allNotebooks || !params.spaceId
      ? allNotes
      : allNotes.filter((n) => n.spaceId === params.spaceId);

  const lines: string[] = [
    `WORKSPACE CONTEXT INVENTORY (${params.allNotebooks ? "All Books & Notes across Studio" : `Active Notebook: "${activeNb?.name || "Studio"}"`}):`,
  ];

  if (booksInScope.length > 0) {
    const bookList = booksInScope
      .slice(0, 24)
      .map((b) => {
        const nbNames = b.notebookIds
          .map((id) => notebookMap.get(id))
          .filter(Boolean)
          .join(", ");
        return `"${b.title}" (${b.sourceType.toUpperCase()}${params.allNotebooks && nbNames ? ` · ${nbNames}` : ""})`;
      })
      .join("; ");
    lines.push(`- Books & Sources in scope (${booksInScope.length}): ${bookList}`);
  } else {
    lines.push(`- Books & Sources in scope (0)`);
  }

  if (notesInScope.length > 0) {
    const noteList = notesInScope
      .slice(0, 24)
      .map(
        (n) =>
          `"${n.title}" [${n.category}, ~${n.wordCount}w${params.allNotebooks ? ` · ${n.notebookName}` : ""}]`
      )
      .join("; ");
    lines.push(`- Personal Notes in scope (${notesInScope.length}, live-synced): ${noteList}`);
  } else if (params.includeNotes !== false) {
    lines.push(`- Personal Notes in scope (0 non-empty notes in this scope)`);
  }

  if (!params.allNotebooks) {
    const otherBooks = Math.max(0, allSources.length - booksInScope.length);
    const otherNotes = Math.max(0, allNotes.length - notesInScope.length);
    if (otherBooks > 0 || otherNotes > 0) {
      lines.push(
        `- Additional workspace library outside current notebook: ${otherBooks} other book(s)/source(s) and ${otherNotes} other note(s) across ${notebooks.length} notebook(s).`
      );
    }
  }

  return {
    activeNotebookId: activeNb?.id || null,
    activeNotebookName: activeNb?.name || "Studio",
    notebooks,
    booksInScope,
    notesInScope,
    totalWorkspaceBooks: allSources.length,
    totalWorkspaceNotes: allNotes.length,
    manifestText: lines.join("\n"),
  };
}

export function retrieveAuthorizedEvidence(
  query: string,
  scope: RetrievalScope
): {
  passages: RetrievedEvidence[];
  conflicts: ConflictNotice[];
  scopeLabel: string;
  consultedSources: ConsultedSourceInfo[];
} {
  const db = getDb();
  const limit = scope.limit || 8;
  const allNotebooks = Boolean(scope.allNotebooks || scope.workspaceWide);
  const includeNotes = Boolean(scope.includeNotes);
  const explicitSelection = !allNotebooks && Array.isArray(scope.selectedSourceIds);

  let allowedSources: Array<ConsultedSourceInfo & { origin_url?: string | null }> = [];

  if (explicitSelection) {
    if (scope.selectedSourceIds!.length > 0) {
      const placeholders = scope.selectedSourceIds!.map(() => "?").join(",");
      allowedSources = db
        .prepare(
          `SELECT id, title, source_type as sourceType, origin_url FROM sources
           WHERE user_id = ? AND workspace_id = ? AND status = 'ready' AND trashed_at IS NULL
           AND id IN (${placeholders})`
        )
        .all(scope.userId, scope.workspaceId, ...scope.selectedSourceIds!) as Array<
        ConsultedSourceInfo & { origin_url?: string | null }
      >;
    }
  } else if (allNotebooks) {
    allowedSources = db
      .prepare(
        `SELECT id, title, source_type as sourceType, origin_url FROM sources
         WHERE user_id = ? AND workspace_id = ? AND status = 'ready' AND trashed_at IS NULL`
      )
      .all(scope.userId, scope.workspaceId) as Array<
      ConsultedSourceInfo & { origin_url?: string | null }
    >;
  } else if (scope.spaceId) {
    allowedSources = db
      .prepare(
        `SELECT s.id, s.title, s.source_type as sourceType, s.origin_url FROM sources s
         JOIN source_space_links ssl ON ssl.source_id = s.id
         WHERE s.user_id = ? AND ssl.space_id = ? AND s.status = 'ready' AND s.trashed_at IS NULL`
      )
      .all(scope.userId, scope.spaceId) as Array<
      ConsultedSourceInfo & { origin_url?: string | null }
    >;
  }

  if (scope.spaceId && explicitSelection) {
    const linked = db
      .prepare(`SELECT source_id FROM source_space_links WHERE space_id = ?`)
      .all(scope.spaceId) as Array<{ source_id: string }>;
    const linkedIds = new Set(linked.map((row) => row.source_id));
    allowedSources = allowedSources.filter((s) => linkedIds.has(s.id));
  }

  // Gather live Note passages when includeNotes is enabled
  const noteRetrieval = includeNotes
    ? retrieveNotePassages(query, {
        userId: scope.userId,
        workspaceId: scope.workspaceId,
        spaceId: scope.spaceId,
        allNotebooks,
        limit: Math.max(3, Math.ceil(limit * 0.5)),
        fallbackToRecent: Boolean(scope.fallbackToSelectedChunks) || isOverviewQuery(query) || isNotesFocusedQuery(query),
      })
    : { passages: [], consultedNotes: [], noteIds: new Set<string>() };

  // Avoid duplicate hits when a note was ALSO manually copied into sources via `note://<id>`
  if (includeNotes && noteRetrieval.noteIds.size > 0) {
    allowedSources = allowedSources.filter((s) => {
      if (s.origin_url?.startsWith("note://")) {
        const linkedNoteId = s.origin_url.slice(7);
        if (noteRetrieval.noteIds.has(linkedNoteId)) return false;
      }
      return true;
    });
  }

  const consultedNotes = noteRetrieval.consultedNotes;
  const noteSuffix =
    includeNotes && consultedNotes.length > 0
      ? ` + ${consultedNotes.length} Note${consultedNotes.length === 1 ? "" : "s"}`
      : "";

  let scopeLabel: string;
  if (allowedSources.length === 0) {
    if (includeNotes && consultedNotes.length > 0) {
      scopeLabel = allNotebooks
        ? `All Notes (${consultedNotes.length})`
        : `Notebook Notes (${consultedNotes.length})`;
      return {
        passages: noteRetrieval.passages.slice(0, limit),
        conflicts: [],
        scopeLabel,
        consultedSources: consultedNotes,
      };
    }
    scopeLabel = explicitSelection ? "Selected Sources (0)" : "Notebook Sources (0)";
    return { passages: [], conflicts: [], scopeLabel, consultedSources: [] };
  } else if (allNotebooks) {
    scopeLabel = `All Books (${allowedSources.length})${noteSuffix}`;
  } else if (allowedSources.length === 1) {
    scopeLabel = `${explicitSelection ? "1 Selected Source" : "1 Source"}: ${allowedSources[0].title}${noteSuffix}`;
  } else if (allowedSources.length === 2) {
    scopeLabel = `${allowedSources.length} Sources: ${allowedSources[0].title}, ${allowedSources[1].title}${noteSuffix}`;
  } else {
    scopeLabel = `${
      explicitSelection
        ? `Selected Sources (${allowedSources.length})`
        : `Notebook Sources (${allowedSources.length})`
    }${noteSuffix}`;
  }

  // Score every allowed source by how strongly the query names/targets its title (fuzzy + exact)
  const titleScores = new Map<string, number>();
  for (const src of allowedSources) {
    titleScores.set(src.id, scoreSourceTitleMatch(query, src.title));
  }

  const allTokens = extractSearchTokens(query);
  const domainTerms = allTokens.filter((w) => !CREATIVE_META_WORDS.has(w));
  const queryTerms =
    domainTerms.length > 0 ? domainTerms : scope.fallbackToSelectedChunks ? [] : allTokens;

  const queryLower = query.toLowerCase();
  const overviewIntent = isOverviewQuery(query);

  // Check if the user is asking broadly about a single checked source (e.g. only CySA+ checked + "What is CySA+?" or "What is this book about?")
  const singleSourceSubjectOverview =
    allowedSources.length === 1 &&
    !isNotesFocusedQuery(query) &&
    (overviewIntent ||
      queryTerms.length === 0 ||
      (titleScores.get(allowedSources[0].id) || 0) >= 0.75);

  if (singleSourceSubjectOverview) {
    const bookSlots =
      noteRetrieval.passages.length > 0 ? Math.max(2, limit - Math.min(2, noteRetrieval.passages.length)) : limit;
    const overviewPassages = selectSourceOverviewPassages(
      db,
      scope.userId,
      scope.workspaceId,
      allowedSources[0].id,
      bookSlots
    );
    if (overviewPassages.length > 0) {
      const mergedSingle = [...overviewPassages, ...noteRetrieval.passages.slice(0, limit - overviewPassages.length)];
      return {
        passages: mergedSingle,
        conflicts: [],
        scopeLabel,
        consultedSources: [...allowedSources, ...consultedNotes],
      };
    }
  }

  // Check if user asks "what is <X>" / "overview of <X>" across multiple sources where 1-2 sources strongly match <X> in title (e.g. "what is rasberry pi")
  const stronglyNamedSources = allowedSources
    .filter((s) => (titleScores.get(s.id) || 0) >= 0.65)
    .sort((a, b) => (titleScores.get(b.id) || 0) - (titleScores.get(a.id) || 0));

  const allowedIds = allowedSources.map((s) => s.id);
  const placeholders = allowedIds.map(() => "?").join(",");

  // Stage 1: Fast FTS5 candidate gathering + targeted source chunks (avoids scanning 38k rows in JS)
  const candidateMap = new Map<string, { row: RawChunkRow; ftsRankBoost: number }>();

  if (queryTerms.length > 0) {
    // Expand typos against words appearing in source titles so FTS5 also catches "raspberry" when user types "rasberry"
    const expandedFtsTerms = new Set<string>();
    const vocabFromTitles = allowedSources.flatMap((s) => extractSearchTokens(s.title.replace(/[_-]+/g, " ")));
    for (const qt of queryTerms) {
      const cleanAlnum = qt.replace(/[^a-z0-9]/g, "");
      if (cleanAlnum.length >= 2) expandedFtsTerms.add(cleanAlnum);
      for (const tv of vocabFromTitles) {
        const cleanTv = tv.replace(/[^a-z0-9]/g, "");
        if (cleanTv.length >= 3 && tokenSimilarity(qt, tv) >= 0.75) {
          expandedFtsTerms.add(cleanTv);
        }
      }
    }

    if (expandedFtsTerms.size > 0) {
      const ftsExpr = Array.from(expandedFtsTerms)
        .slice(0, 10)
        .map((t) => `"${t}"*`)
        .join(" OR ");
      try {
        const ftsRows = db
          .prepare(
            `SELECT c.id as chunk_id, c.source_id, s.title as source_title, s.source_type,
                    c.source_version_id, c.version, s.current_version, c.chunk_index, c.evidence_id,
                    c.content, c.page_number, c.section_heading, c.timestamp_start, c.timestamp_end,
                    bm25(source_chunks_fts) as bm25_raw
             FROM source_chunks_fts
             JOIN source_chunks c ON c.id = source_chunks_fts.chunk_id
             JOIN sources s ON s.id = c.source_id
             WHERE source_chunks_fts MATCH ?
               AND c.user_id = ? AND c.workspace_id = ?
               AND c.version = s.current_version AND s.trashed_at IS NULL AND s.status = 'ready'
               AND c.source_id IN (${placeholders})
             ORDER BY bm25(source_chunks_fts) ASC
             LIMIT 180`
          )
          .all(ftsExpr, scope.userId, scope.workspaceId, ...allowedIds) as Array<
          RawChunkRow & { bm25_raw: number }
        >;

        ftsRows.forEach((r, idx) => {
          const rankBoost = Math.max(0.05, 1 - idx / Math.max(1, ftsRows.length));
          candidateMap.set(r.chunk_id, { row: r, ftsRankBoost: rankBoost });
        });
      } catch {
        // Fallback if FTS query syntax rejects an edge token
      }
    }
  }

  // If a source was strongly named by title (even with a typo like "rasberry pi"), include its overview chunks as prime candidates!
  const seededOverview: RetrievedEvidence[] = [];
  if (stronglyNamedSources.length > 0 && (overviewIntent || queryTerms.length <= 3)) {
    const perSourceSlots = Math.max(2, Math.floor(limit / stronglyNamedSources.length));
    for (const namedSrc of stronglyNamedSources.slice(0, 2)) {
      const ov = selectSourceOverviewPassages(
        db,
        scope.userId,
        scope.workspaceId,
        namedSrc.id,
        perSourceSlots
      );
      for (const p of ov) {
        const boosted = { ...p, score: Number(Math.min(0.99, p.score + 0.08).toFixed(4)) };
        seededOverview.push(boosted);
      }
    }
  }

  // Fallback SQL scan for small notebooks or non-alphanumeric symbol queries when FTS returned very few hits
  if (candidateMap.size < 24) {
    const fallbackRows = db
      .prepare(
        `SELECT c.id as chunk_id, c.source_id, s.title as source_title, s.source_type,
                c.source_version_id, c.version, s.current_version, c.chunk_index, c.evidence_id,
                c.content, c.page_number, c.section_heading, c.timestamp_start, c.timestamp_end,
                c.embedding_json
         FROM source_chunks c
         JOIN sources s ON s.id = c.source_id
         WHERE c.user_id = ? AND c.workspace_id = ? AND c.version = s.current_version
           AND s.trashed_at IS NULL AND s.status = 'ready'
           AND c.source_id IN (${placeholders})
         ORDER BY c.chunk_index ASC
         LIMIT 600`
      )
      .all(scope.userId, scope.workspaceId, ...allowedIds) as RawChunkRow[];

    for (const r of fallbackRows) {
      if (!candidateMap.has(r.chunk_id)) {
        candidateMap.set(r.chunk_id, { row: r, ftsRankBoost: 0.1 });
      }
    }
  }

  const queryVec = computeLocalHashEmbedding(query);
  const scored: RetrievedEvidence[] = [...seededOverview];
  const seenIds = new Set<string>(seededOverview.map((p) => p.chunkId));

  // Build expanded match terms (including typo-corrected title words)
  const matchTerms = [...queryTerms];
  for (const namedSrc of stronglyNamedSources) {
    for (const st of extractSearchTokens(namedSrc.title.replace(/[_-]+/g, " "))) {
      if (queryTerms.some((qt) => tokenSimilarity(qt, st) >= 0.75) && !matchTerms.includes(st)) {
        matchTerms.push(st);
      }
    }
  }

  for (const { row, ftsRankBoost } of candidateMap.values()) {
    if (seenIds.has(row.chunk_id)) continue;

    const bodyLower = `${row.section_heading || ""} ${row.content}`.toLowerCase();
    const fullLower = `${row.source_title} ${bodyLower}`.toLowerCase();

    let bodyTermMatches = 0;
    let titleOrBodyMatches = 0;
    for (const qt of queryTerms) {
      if (bodyLower.includes(qt)) {
        bodyTermMatches += 1;
        titleOrBodyMatches += 1;
      } else if (fullLower.includes(qt)) {
        titleOrBodyMatches += 0.65;
      } else {
        // Check typo-expanded match in body
        const matchedExpanded = matchTerms.find(
          (mt) => mt !== qt && tokenSimilarity(qt, mt) >= 0.75 && bodyLower.includes(mt)
        );
        if (matchedExpanded) {
          bodyTermMatches += 0.9;
          titleOrBodyMatches += 0.9;
        }
      }
    }

    const keywordScore =
      queryTerms.length > 0 ? Math.min(1, titleOrBodyMatches / queryTerms.length) : 0.2;

    let vecScore = 0;
    if (row.embedding_json) {
      try {
        const emb = JSON.parse(row.embedding_json) as number[];
        vecScore = Math.max(0, cosineSimilarity(queryVec, emb));
      } catch {
        vecScore = 0;
      }
    }

    // Strict relevance gate: do NOT let MD5 hash collisions pull in totally unrelated books when zero query terms match!
    const srcTitleScore = titleScores.get(row.source_id) || 0;
    if (queryTerms.length > 0 && titleOrBodyMatches === 0 && srcTitleScore < 0.5) {
      continue;
    }

    // If the user clearly named a specific book (e.g. "rasberry pi"), filter out chunks from unrelated books that don't match the body terms
    if (stronglyNamedSources.length > 0 && srcTitleScore < 0.35 && bodyTermMatches < queryTerms.length) {
      continue;
    }

    let combinedScore =
      keywordScore * 0.56 + ftsRankBoost * 0.22 + srcTitleScore * 0.16 + vecScore * 0.06;

    // Phrase proximity bonus
    if (queryTerms.length >= 2 && bodyLower.includes(queryTerms.slice(0, 2).join(" "))) {
      combinedScore += 0.14;
    }

    // Substantive paragraph bonus vs tiny fragments
    const trimmedLen = row.content.trim().length;
    if (trimmedLen >= 160 && trimmedLen <= 900) {
      combinedScore += 0.06;
    }

    // Heavy penalty for legal/copyright front-matter boilerplate
    if (isBoilerplateChunk(row.content, queryLower)) {
      combinedScore *= 0.08;
    }

    seenIds.add(row.chunk_id);
    scored.push(
      rowToEvidence(
        row,
        combinedScore,
        row.embedding_json ? "hybrid_fts_vector" : "keyword_fts"
      )
    );
  }

  scored.sort((a, b) => b.score - a.score);

  // Stage 2: Source-diverse selection so multi-source research cites the best matching sources fairly
  const maxPerSourceFirstPass =
    allowedSources.length > 1 && stronglyNamedSources.length !== 1
      ? Math.max(2, Math.ceil(limit / 2))
      : limit;

  const perSourceCounts = new Map<string, number>();
  const seenSnippetFingerprints = new Set<string>();
  const topPassages: RetrievedEvidence[] = [];
  const overflowPassages: RetrievedEvidence[] = [];

  for (const p of scored) {
    if (topPassages.length >= limit) break;
    const fp = p.content.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 90);
    if (fp.length >= 40 && seenSnippetFingerprints.has(fp)) continue;
    seenSnippetFingerprints.add(fp);

    const count = perSourceCounts.get(p.sourceId) || 0;
    if (count < maxPerSourceFirstPass) {
      perSourceCounts.set(p.sourceId, count + 1);
      topPassages.push(p);
    } else {
      overflowPassages.push(p);
    }
  }

  for (const p of overflowPassages) {
    if (topPassages.length >= limit) break;
    topPassages.push(p);
  }

  // Broad overview / brainstorm fallback: populate remaining slots with structural overview chunks (never copyright boilerplate!)
  if (
    (scope.fallbackToSelectedChunks || overviewIntent) &&
    topPassages.length < limit
  ) {
    const usedIds = new Set(topPassages.map((p) => p.chunkId));
    const targetSources =
      stronglyNamedSources.length > 0 ? stronglyNamedSources : allowedSources;
    const slotsPerSource = Math.max(2, Math.ceil((limit - topPassages.length) / Math.max(1, targetSources.length)));

    for (const src of targetSources) {
      if (topPassages.length >= limit) break;
      const ov = selectSourceOverviewPassages(
        db,
        scope.userId,
        scope.workspaceId,
        src.id,
        slotsPerSource
      );
      for (const p of ov) {
        if (topPassages.length >= limit) break;
        if (usedIds.has(p.chunkId)) continue;
        usedIds.add(p.chunkId);
        topPassages.push(p);
      }
    }
  }

  // Merge Book passages + live Note passages with balanced quotas so massive textbooks never drown out personal notes
  let finalPassages = topPassages;
  if (includeNotes && noteRetrieval.passages.length > 0) {
    const notesFocused = isNotesFocusedQuery(query);
    const noteQuota = notesFocused
      ? Math.min(noteRetrieval.passages.length, Math.max(3, Math.ceil(limit * 0.55)))
      : Math.min(noteRetrieval.passages.length, Math.max(2, Math.floor(limit * 0.35)));
    const bookQuota = Math.max(1, limit - noteQuota);

    const chosenBooks = topPassages.slice(0, bookQuota);
    const chosenNotes = noteRetrieval.passages.slice(0, noteQuota);
    const merged: RetrievedEvidence[] = notesFocused
      ? [...chosenNotes, ...chosenBooks]
      : [...chosenBooks, ...chosenNotes];

    // Fill any remaining slots if one pool had fewer hits than its quota
    const usedIds = new Set(merged.map((p) => p.chunkId));
    for (const extra of [...topPassages.slice(bookQuota), ...noteRetrieval.passages.slice(noteQuota)]) {
      if (merged.length >= limit) break;
      if (!usedIds.has(extra.chunkId)) {
        usedIds.add(extra.chunkId);
        merged.push(extra);
      }
    }
    finalPassages = merged.slice(0, limit);
  }

  const conflicts = detectEvidenceConflicts(finalPassages);

  return {
    passages: finalPassages,
    conflicts,
    scopeLabel,
    consultedSources: [...allowedSources, ...consultedNotes],
  };
}

export function detectEvidenceConflicts(passages: RetrievedEvidence[]): ConflictNotice[] {
  const conflicts: ConflictNotice[] = [];
  if (passages.length < 2) return conflicts;

  for (let i = 0; i < passages.length; i++) {
    for (let j = i + 1; j < passages.length; j++) {
      const a = passages[i];
      const b = passages[j];
      if (a.sourceId === b.sourceId) continue;

      const aNums = extractKeyNumbersAndNegations(a.content);
      const bNums = extractKeyNumbersAndNegations(b.content);

      const sharedTerms = aNums.terms.filter((t) => bNums.terms.includes(t));
      if (sharedTerms.length === 0) continue;

      const numericConflict =
        aNums.numbers.length > 0 &&
        bNums.numbers.length > 0 &&
        aNums.numbers[0] !== bNums.numbers[0];

      const polarityConflict = aNums.hasNegation !== bNums.hasNegation;

      if (numericConflict || polarityConflict) {
        conflicts.push({
          topicTerm: sharedTerms[0],
          sourceAId: a.sourceId,
          sourceATitle: a.sourceTitle,
          evidenceAId: a.evidenceId,
          claimA: cleanExcerptStart(a.content, 180),
          sourceBId: b.sourceId,
          sourceBTitle: b.sourceTitle,
          evidenceBId: b.evidenceId,
          claimB: cleanExcerptStart(b.content, 180),
        });
      }
    }
  }

  return conflicts;
}

function extractKeyNumbersAndNegations(text: string): {
  terms: string[];
  numbers: string[];
  hasNegation: boolean;
} {
  const lower = text.toLowerCase();
  const words = lower
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOP_WORDS.has(w));
  const numbers = Array.from(
    lower.matchAll(
      /\b\d+(?:\.\d+)?(?:\s*(?:days|hours|minutes|ms|gb|mb|%|percent|years|tokens))?\b/g
    )
  ).map((m) => m[0].trim());
  const hasNegation = /\b(never|not|disabled|prohibited|forbidden|deprecated|false)\b/i.test(lower);
  return {
    terms: Array.from(new Set(words)),
    numbers,
    hasNegation,
  };
}

/** Trim leading mid-word PDF chunk cuts (e.g. "tection, and how..." -> "how...") and bound cleanly. */
export function cleanExcerptStart(raw: string, maxChars = 220): string {
  let cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";

  // If chunk starts with a lowercase mid-word fragment followed by punctuation/space, skip to the first clean word/capital
  if (/^[a-z]{1,12}[,.;:)]?\s+/.test(cleaned)) {
    const capMatch = cleaned.match(/[A-Z][\w'-]*/);
    if (capMatch && capMatch.index !== undefined && capMatch.index <= 32) {
      cleaned = cleaned.slice(capMatch.index);
    } else {
      cleaned = cleaned.replace(/^\S+\s+/, "");
    }
  }

  if (cleaned.length <= maxChars) return cleaned;
  const sliced = cleaned.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > maxChars * 0.65 ? sliced.slice(0, lastSpace) : sliced).trimEnd()}…`;
}

/** Pick the most relevant sentence/snippet from a cited passage based on lexical overlap with the model's answer. */
export function selectBestPassageQuote(passageContent: string, modelAnswer: string, maxChars = 220): string {
  const answerTerms = new Set(extractSearchTokens(modelAnswer));
  const sentences = passageContent
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 24);

  if (sentences.length <= 1 || answerTerms.size === 0) {
    return cleanExcerptStart(passageContent, maxChars);
  }

  let bestSentence = sentences[0];
  let bestHits = -1;
  for (const sent of sentences) {
    const sLower = sent.toLowerCase();
    let hits = 0;
    for (const term of answerTerms) {
      if (sLower.includes(term)) hits += 1;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestSentence = sent;
    }
  }

  return cleanExcerptStart(bestSentence, maxChars);
}

export interface VerifiedCitation {
  evidenceId: string;
  chunkId: string;
  sourceId: string;
  sourceTitle: string;
  sourceVersionId: string;
  sourceVersion: number;
  isStaleVersion: boolean;
  quote: string;
  quoteVerified: boolean;
  pageNumber: number | null;
  timestampStart: string | null;
  sectionHeading: string | null;
}

export function verifyAndResolveCitations(
  modelAnswer: string,
  retrievedPassages: RetrievedEvidence[],
  rawModelCitations?: Array<{ evidenceId: string; quote?: string }>
): {
  verifiedCitations: VerifiedCitation[];
  rejectedEvidenceIds: string[];
  normalizedAnswer: string;
} {
  const byId = new Map<string, RetrievedEvidence>();
  const byIndex = new Map<number, RetrievedEvidence>();
  retrievedPassages.forEach((p, idx) => {
    byId.set(p.evidenceId.toUpperCase(), p);
    byIndex.set(idx + 1, p);
  });

  let normalizedAnswer = modelAnswer;

  // Normalize multi-ref brackets like "[S1, S3]" or "[EV-A, EV-B]" into adjacent "[S1] [S3]"
  normalizedAnswer = normalizedAnswer.replace(
    /\[((?:(?:S\d+|EV-[A-Z0-9-]+)\s*,\s*)+(?:S\d+|EV-[A-Z0-9-]+))\]/gi,
    (_full, inner: string) =>
      inner
        .split(/\s*,\s*/)
        .map((tok) => `[${tok.trim()}]`)
        .join(" ")
  );

  // Replace [S1], [S2], ... with canonical [EV-...] tags when matching passage index exists
  normalizedAnswer = normalizedAnswer.replace(/\[S(\d+)\]/gi, (full, numStr: string) => {
    const idx = parseInt(numStr, 10);
    const passage = byIndex.get(idx);
    return passage ? `[${passage.evidenceId}]` : full;
  });

  // If the model used plain numeric citations "[1]", "[2]" (and zero [EV-...] tags), map valid indices
  if (!/\[EV-[A-Z0-9-]+\]/i.test(normalizedAnswer)) {
    normalizedAnswer = normalizedAnswer.replace(/\[(\d{1,2})\](?!\()/g, (full, numStr: string) => {
      const idx = parseInt(numStr, 10);
      const passage = byIndex.get(idx);
      return passage ? `[${passage.evidenceId}]` : full;
    });
  }

  const candidateIds: string[] = [];
  const pushUnique = (id: string) => {
    const upper = id.toUpperCase();
    if (!candidateIds.includes(upper)) candidateIds.push(upper);
  };

  const inlineMatches = Array.from(normalizedAnswer.matchAll(/\[(EV-[A-Z0-9-]+)\]/gi));
  for (const m of inlineMatches) {
    pushUnique(m[1]);
  }
  // Reject unknown [S99] tags too
  const badShortRefs = Array.from(normalizedAnswer.matchAll(/\[(S\d+)\]/gi));
  const rejectedEvidenceIds: string[] = badShortRefs.map((m) => m[1].toUpperCase());

  if (rawModelCitations) {
    for (const rc of rawModelCitations) {
      if (rc.evidenceId) pushUnique(rc.evidenceId);
    }
  }

  const verifiedCitations: VerifiedCitation[] = [];

  for (const evId of candidateIds) {
    const passage = byId.get(evId);
    if (!passage) {
      rejectedEvidenceIds.push(evId);
      continue;
    }

    const providedQuote = rawModelCitations?.find(
      (c) => c.evidenceId?.toUpperCase() === evId
    )?.quote;
    let quoteVerified = true;
    let finalQuote = selectBestPassageQuote(passage.content, normalizedAnswer, 220);

    if (providedQuote && providedQuote.trim().length > 10) {
      const normPassage = passage.content.toLowerCase().replace(/\s+/g, " ");
      const normQuote = providedQuote.trim().toLowerCase().replace(/\s+/g, " ");
      if (normPassage.includes(normQuote)) {
        finalQuote = providedQuote.trim();
        quoteVerified = true;
      } else {
        quoteVerified = false;
      }
    }

    verifiedCitations.push({
      evidenceId: passage.evidenceId,
      chunkId: passage.chunkId,
      sourceId: passage.sourceId,
      sourceTitle: passage.sourceTitle,
      sourceVersionId: passage.sourceVersionId,
      sourceVersion: passage.version,
      isStaleVersion: passage.isStaleVersion,
      quote: finalQuote,
      quoteVerified,
      pageNumber: passage.pageNumber,
      timestampStart: passage.timestampStart,
      sectionHeading: passage.sectionHeading,
    });
  }

  return { verifiedCitations, rejectedEvidenceIds, normalizedAnswer };
}
