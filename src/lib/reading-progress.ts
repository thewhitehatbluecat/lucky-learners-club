const STORAGE_KEY = "llc.reader.lastPageByBook";

interface StoredPageRecord {
  page: number;
  updatedAt: number;
}

export function normalizeBookPage(page: unknown): number {
  const num = typeof page === "number" ? page : Number(page);
  if (!Number.isFinite(num) || num < 1) return 1;
  return Math.max(1, Math.floor(num));
}

export function getBookProgressKey(
  sourceId?: string | null,
  title?: string | null
): string | null {
  if (typeof sourceId === "string" && sourceId.trim()) {
    return `src:${sourceId.trim()}`;
  }
  if (typeof title === "string" && title.trim()) {
    return `title:${title.trim().toLowerCase()}`;
  }
  return null;
}

function readProgressStore(): Record<string, StoredPageRecord | number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as Record<string, StoredPageRecord | number>;
  } catch {
    return {};
  }
}

function extractStoredPage(entry: StoredPageRecord | number | undefined): number | null {
  if (typeof entry === "number" && Number.isFinite(entry) && entry >= 1) {
    return Math.floor(entry);
  }
  if (
    entry &&
    typeof entry === "object" &&
    typeof entry.page === "number" &&
    Number.isFinite(entry.page) &&
    entry.page >= 1
  ) {
    return Math.floor(entry.page);
  }
  return null;
}

export function readSavedBookPageLocal(
  sourceId?: string | null,
  title?: string | null
): number | null {
  const store = readProgressStore();
  if (typeof sourceId === "string" && sourceId.trim()) {
    const byId = extractStoredPage(store[`src:${sourceId.trim()}`]);
    if (byId !== null) return byId;
  }
  if (typeof title === "string" && title.trim()) {
    const byTitle = extractStoredPage(store[`title:${title.trim().toLowerCase()}`]);
    if (byTitle !== null) return byTitle;
  }
  return null;
}

export function resolveInitialBookPage(opts: {
  explicitPage?: number | null;
  sourceId?: string | null;
  title?: string | null;
  dbLastReadPage?: number | null;
}): number {
  if (
    typeof opts.explicitPage === "number" &&
    Number.isFinite(opts.explicitPage) &&
    opts.explicitPage >= 1
  ) {
    return normalizeBookPage(opts.explicitPage);
  }

  const localPage = readSavedBookPageLocal(opts.sourceId, opts.title);
  if (localPage !== null && localPage >= 1) {
    return localPage;
  }

  if (
    typeof opts.dbLastReadPage === "number" &&
    Number.isFinite(opts.dbLastReadPage) &&
    opts.dbLastReadPage >= 1
  ) {
    return normalizeBookPage(opts.dbLastReadPage);
  }

  return 1;
}

export function writeSavedBookPageLocal(
  sourceId: string | null | undefined,
  title: string | null | undefined,
  page: number
): void {
  if (typeof window === "undefined") return;
  const key = getBookProgressKey(sourceId, title);
  if (!key) return;
  const normalized = normalizeBookPage(page);
  try {
    const store = readProgressStore();
    store[key] = { page: normalized, updatedAt: Date.now() };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage quota/privacy restrictions
  }
}

export function persistReadingProgressToServer(sourceId: string, page: number): Promise<void> {
  if (!sourceId.trim()) return Promise.resolve();
  return fetch("/api/workspace", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    keepalive: true,
    body: JSON.stringify({
      action: "save_reading_progress",
      sourceId: sourceId.trim(),
      page: normalizeBookPage(page),
    }),
  })
    .then(() => {})
    .catch(() => {});
}
