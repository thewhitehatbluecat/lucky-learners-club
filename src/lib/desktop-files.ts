import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expandHomePath, formatFriendlyPath, getDataDir, getDb } from "./db.ts";
import { ingestSource, type IngestSourceInput, type IngestSourceResult } from "./ingestion.ts";

const SUPPORTED_SOURCE_EXTENSIONS = new Set([
  ".pdf",
  ".md",
  ".markdown",
  ".txt",
  ".srt",
  ".vtt",
  ".csv",
  ".json",
]);

const SUPPORTED_DB_EXTENSIONS = new Set([".sqlite", ".sqlite3", ".db"]);

const BLOCKED_SEGMENTS = new Set([
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".gemini",
  "node_modules",
  ".git",
  ".next",
]);

export interface DesktopBrowseEntry {
  name: string;
  fullPath: string;
  friendlyPath: string;
  kind: "directory" | "source_file" | "database_file";
  extension: string;
  sizeBytes: number;
  modifiedAt: string;
}

export function getDesktopRoot(): string {
  if (process.env.LLL_DESKTOP_DIR) {
    return path.resolve(process.env.LLL_DESKTOP_DIR);
  }
  return path.join(os.homedir(), "Desktop");
}

export function resolveSafeLocalPath(rawPath: string): string {
  if (!rawPath || !rawPath.trim()) {
    throw new Error("Please provide a file path.");
  }
  const expanded = expandHomePath(rawPath);
  const home = path.resolve(os.homedir());
  const desktopRoot = getDesktopRoot();
  const dataRoot = path.resolve(getDataDir());

  const allowedRoots = [home, desktopRoot, dataRoot];
  const insideAllowed = allowedRoots.some(
    (root) => expanded === root || expanded.startsWith(root + path.sep)
  );
  if (!insideAllowed) {
    throw new Error("Only files inside your user directory (such as ~/Desktop or ~/Documents) can be referenced.");
  }

  const base = path.basename(expanded);
  if (base.startsWith(".env")) {
    throw new Error("Environment secret files cannot be connected as sources.");
  }
  const parts = expanded.split(path.sep);
  if (parts.some((seg) => BLOCKED_SEGMENTS.has(seg))) {
    throw new Error("Protected system or credential directories cannot be accessed.");
  }

  return expanded;
}

export function browseDesktopDirectory(requestedDir?: string): {
  currentDir: string;
  friendlyDir: string;
  parentDir: string | null;
  entries: DesktopBrowseEntry[];
  archivedDatabases: DesktopBrowseEntry[];
} {
  const desktopRoot = getDesktopRoot();
  const targetDir = requestedDir && requestedDir.trim()
    ? resolveSafeLocalPath(requestedDir)
    : desktopRoot;

  let entries: DesktopBrowseEntry[] = [];
  if (fs.existsSync(targetDir) && fs.statSync(targetDir).isDirectory()) {
    const dirItems = fs.readdirSync(targetDir, { withFileTypes: true });
    for (const item of dirItems) {
      if (item.name.startsWith(".")) continue;
      if (BLOCKED_SEGMENTS.has(item.name)) continue;
      const fullPath = path.join(targetDir, item.name);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
          entries.push({
            name: item.name,
            fullPath,
            friendlyPath: formatFriendlyPath(fullPath),
            kind: "directory",
            extension: "",
            sizeBytes: 0,
            modifiedAt: stat.mtime.toISOString(),
          });
          continue;
        }
        if (!stat.isFile()) continue;
        const ext = path.extname(item.name).toLowerCase();
        if (SUPPORTED_DB_EXTENSIONS.has(ext)) {
          entries.push({
            name: item.name,
            fullPath,
            friendlyPath: formatFriendlyPath(fullPath),
            kind: "database_file",
            extension: ext,
            sizeBytes: stat.size,
            modifiedAt: stat.mtime.toISOString(),
          });
        } else if (SUPPORTED_SOURCE_EXTENSIONS.has(ext)) {
          entries.push({
            name: item.name,
            fullPath,
            friendlyPath: formatFriendlyPath(fullPath),
            kind: "source_file",
            extension: ext,
            sizeBytes: stat.size,
            modifiedAt: stat.mtime.toISOString(),
          });
        }
      } catch {
        // ignore unreadable items
      }
    }
  }

  entries.sort((a, b) => {
    if (a.kind === "directory" && b.kind !== "directory") return -1;
    if (a.kind !== "directory" && b.kind === "directory") return 1;
    return b.modifiedAt.localeCompare(a.modifiedAt);
  });

  // Also discover archived databases in data/archive so user can reconnect if desired
  const archivedDatabases: DesktopBrowseEntry[] = [];
  const archiveDir = path.join(getDataDir(), "archive");
  if (fs.existsSync(archiveDir)) {
    try {
      for (const sub of fs.readdirSync(archiveDir, { withFileTypes: true })) {
        if (!sub.isDirectory()) continue;
        const subPath = path.join(archiveDir, sub.name);
        for (const file of fs.readdirSync(subPath)) {
          const ext = path.extname(file).toLowerCase();
          if (!SUPPORTED_DB_EXTENSIONS.has(ext)) continue;
          const full = path.join(subPath, file);
          const stat = fs.statSync(full);
          archivedDatabases.push({
            name: `${sub.name}/${file}`,
            fullPath: full,
            friendlyPath: formatFriendlyPath(full),
            kind: "database_file",
            extension: ext,
            sizeBytes: stat.size,
            modifiedAt: stat.mtime.toISOString(),
          });
        }
      }
    } catch {
      // ignore
    }
  }

  const home = path.resolve(os.homedir());
  const parentCandidate = path.dirname(targetDir);
  const canGoUp =
    targetDir !== home &&
    (parentCandidate === home || parentCandidate.startsWith(home + path.sep));

  return {
    currentDir: targetDir,
    friendlyDir: formatFriendlyPath(targetDir),
    parentDir: canGoUp ? parentCandidate : null,
    entries,
    archivedDatabases,
  };
}

export function inferSourceTypeFromExtension(ext: string): IngestSourceInput["sourceType"] {
  switch (ext.toLowerCase()) {
    case ".pdf":
      return "pdf";
    case ".srt":
    case ".vtt":
      return "transcript";
    case ".md":
    case ".markdown":
      return "markdown";
    default:
      return "text";
  }
}

export async function connectOrSyncLocalSourceFile(params: {
  workspaceId: string;
  userId: string;
  filePath: string;
  title?: string;
  spaceIds?: string[];
  refreshSourceId?: string;
}): Promise<IngestSourceResult & { localFilePath: string; friendlyPath: string }> {
  const resolvedPath = resolveSafeLocalPath(params.filePath);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`File not found at ${formatFriendlyPath(resolvedPath)}. Check that the file exists.`);
  }
  const stat = fs.statSync(resolvedPath);
  if (!stat.isFile()) {
    throw new Error(`${formatFriendlyPath(resolvedPath)} is a folder, not a file. Select a PDF, Markdown, or text file inside it.`);
  }
  if (stat.size > 120 * 1024 * 1024) {
    throw new Error("File exceeds the 120 MB local indexing limit.");
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  if (!SUPPORTED_SOURCE_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported file extension "${ext || "none"}". Supported files: PDF, Markdown (.md), Text (.txt), Transcript (.srt, .vtt), CSV, JSON.`
    );
  }

  const sourceType = inferSourceTypeFromExtension(ext);
  const defaultTitle = path.basename(resolvedPath, ext);
  const title = (params.title || "").trim() || defaultTitle;
  const db = getDb();

  // If connecting a file already linked in this workspace (and not explicitly refreshing another ID), reuse & sync or link it
  let refreshId = params.refreshSourceId;
  if (!refreshId) {
    const existing = db
      .prepare(
        `SELECT id FROM sources
         WHERE workspace_id = ? AND user_id = ? AND local_file_path = ? AND trashed_at IS NULL
         LIMIT 1`
      )
      .get(params.workspaceId, params.userId, resolvedPath) as { id: string } | undefined;
    if (existing) {
      refreshId = existing.id;
    }
  }

  let rawText: string | undefined;
  let fileBuffer: Buffer | undefined;
  if (sourceType === "pdf") {
    fileBuffer = fs.readFileSync(resolvedPath);
  } else {
    rawText = fs.readFileSync(resolvedPath, "utf8");
  }

  const result = await ingestSource({
    workspaceId: params.workspaceId,
    userId: params.userId,
    spaceIds: params.spaceIds || [],
    title,
    sourceType,
    rawText,
    // Pass fileBuffer for PDF extraction, then clear storage copy below so we reference the live Desktop file directly
    fileBuffer,
    originalFilename: path.basename(resolvedPath),
    originUrl: `file://${resolvedPath}`,
    refreshSourceId: refreshId,
    extractionMethod: "local_file_reference",
    extractionMetadata: {
      localFilePath: resolvedPath,
      sizeBytes: stat.size,
      mtimeIso: stat.mtime.toISOString(),
    },
  });

  // Record canonical local_file_path on source and remove duplicate binary blob if one was written during PDF parse
  const srcRow = db
    .prepare(`SELECT storage_key FROM sources WHERE id = ? AND user_id = ?`)
    .get(result.sourceId, params.userId) as { storage_key: string | null } | undefined;
  if (srcRow?.storage_key) {
    const duplicateBlob = path.join(getDataDir(), "storage", srcRow.storage_key);
    if (fs.existsSync(duplicateBlob)) {
      try {
        fs.unlinkSync(duplicateBlob);
      } catch {
        // ignore cleanup failure
      }
    }
  }

  db.prepare(
    `UPDATE sources SET storage_key = NULL, local_file_path = ?, origin_url = ? WHERE id = ? AND user_id = ?`
  ).run(resolvedPath, `file://${resolvedPath}`, result.sourceId, params.userId);

  // Ensure any requested spaces are linked even when refreshing an existing source
  if (params.spaceIds && params.spaceIds.length > 0) {
    const insLink = db.prepare(
      `INSERT OR IGNORE INTO source_space_links (id, source_id, space_id, user_id, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    const now = new Date().toISOString();
    for (const spId of params.spaceIds) {
      insLink.run(`ssl_${result.sourceId.slice(-8)}_${spId.slice(-8)}`, result.sourceId, spId, params.userId, now);
    }
  }

  return {
    ...result,
    localFilePath: resolvedPath,
    friendlyPath: formatFriendlyPath(resolvedPath),
  };
}
