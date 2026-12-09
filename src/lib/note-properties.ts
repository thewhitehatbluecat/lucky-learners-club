export type NoteStatusId = "planned" | "in_progress" | "current" | "completed" | "past";

export interface NoteStatusMeta {
  id: NoteStatusId;
  label: string;
  tone: "slate" | "blue" | "green" | "purple" | "gray";
}

export const NOTE_STATUS_OPTIONS: readonly NoteStatusMeta[] = Object.freeze([
  { id: "planned", label: "Planned", tone: "slate" },
  { id: "in_progress", label: "In progress", tone: "blue" },
  { id: "current", label: "Current", tone: "green" },
  { id: "completed", label: "Completed", tone: "purple" },
  { id: "past", label: "Past", tone: "gray" },
]);

export interface NoteCategoryMeta {
  id: string;
  label: string;
  tone: "green" | "purple" | "blue" | "amber" | "coral" | "teal" | "slate";
}

export const NOTE_CATEGORY_OPTIONS: readonly NoteCategoryMeta[] = Object.freeze([
  { id: "Study", label: "Study", tone: "purple" },
  { id: "Meeting", label: "Meeting", tone: "blue" },
  { id: "Research", label: "Research", tone: "teal" },
  { id: "Project", label: "Project", tone: "amber" },
  { id: "Certification", label: "Certification", tone: "green" },
  { id: "Reference", label: "Reference", tone: "coral" },
  { id: "Personal", label: "Personal", tone: "slate" },
]);

const VALID_STATUS_SET = new Set<string>(NOTE_STATUS_OPTIONS.map((s) => s.id));

export function normalizeNoteStatus(raw: unknown): NoteStatusId {
  const s = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_");
  if (VALID_STATUS_SET.has(s)) return s as NoteStatusId;
  return "in_progress";
}

export function getNoteStatusMeta(raw: unknown): NoteStatusMeta {
  const id = normalizeNoteStatus(raw);
  return NOTE_STATUS_OPTIONS.find((s) => s.id === id) || NOTE_STATUS_OPTIONS[1];
}

export function getNoteCategoryTone(category: string | null | undefined): NoteCategoryMeta["tone"] {
  const clean = (category || "Study").trim().toLowerCase();
  const match = NOTE_CATEGORY_OPTIONS.find((c) => c.id.toLowerCase() === clean);
  if (match) return match.tone;
  const tones: NoteCategoryMeta["tone"][] = ["blue", "purple", "green", "amber", "teal", "coral"];
  let hash = 0;
  for (let i = 0; i < clean.length; i++) hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  return tones[hash % tones.length];
}

export function formatNoteDateLabel(isoDate: string | null | undefined): string {
  if (!isoDate) return "";
  const trimmed = isoDate.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      });
    }
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

export function extractNoteSummarySnippet(markdown: string, maxChars = 110): string {
  const cleaned = (markdown || "")
    .replace(/^#+\s+/gm, "")
    .replace(/^>\s+/gm, "")
    .replace(/[`*_~[\]()]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars).trimEnd()}…` : cleaned;
}
