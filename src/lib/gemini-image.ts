import fs from "node:fs";
import path from "node:path";
import { getStorageDir, nowIso, uid } from "./db.ts";
import { getGeminiTtsCredentials } from "./gemini-tts.ts";
import {
  IMAGE_STYLE_PRESETS,
  type GeneratedStudioImage,
  type ImageAspectRatio,
  type ImageStylePreset,
  type ImageStylePresetId,
} from "./image-presets.ts";

export {
  IMAGE_STYLE_PRESETS,
  type GeneratedStudioImage,
  type ImageAspectRatio,
  type ImageStylePreset,
  type ImageStylePresetId,
};

export const DEFAULT_GEMINI_IMAGE_MODEL = "gemini-nano-banana-2.1";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_INTERACTIONS_REVISION = "2026-05-20";

export const SAFE_IMAGE_ID_RE = /^img_[a-zA-Z0-9_-]{6,64}$/;

export function isValidStudioImageId(id: string): boolean {
  return SAFE_IMAGE_ID_RE.test(id);
}

function sanitizeUserDir(userId: string): string {
  const cleaned = String(userId || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleaned) {
    throw new Error("Invalid user storage identifier.");
  }
  return cleaned;
}

export function getImagesStorageDir(userId?: string): string {
  const dir = userId
    ? path.join(getStorageDir(), "users", sanitizeUserDir(userId), "images")
    : path.join(getStorageDir(), "images");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function resolveStudioImagePath(
  imageId: string,
  userId?: string,
  includeLegacy = false
): string | null {
  if (!isValidStudioImageId(imageId)) return null;
  if (userId) {
    const userDir = getImagesStorageDir(userId);
    for (const ext of [".png", ".jpg", ".webp"]) {
      const candidate = path.join(userDir, `${imageId}${ext}`);
      if (fs.existsSync(candidate)) return candidate;
    }
    if (!includeLegacy) return null;
  }

  const legacyDir = getImagesStorageDir();
  for (const ext of [".png", ".jpg", ".webp"]) {
    const candidate = path.join(legacyDir, `${imageId}${ext}`);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function buildNoteVisualPrompt(params: {
  prompt: string;
  noteTitle?: string;
  noteExcerpt?: string;
  style?: ImageStylePresetId;
}): string {
  const preset =
    IMAGE_STYLE_PRESETS.find((p) => p.id === params.style) || IMAGE_STYLE_PRESETS[0];
  const parts: string[] = [];
  if (preset.directive) parts.push(preset.directive);

  const userPrompt = params.prompt.trim();
  if (userPrompt) {
    parts.push(`Visual request: ${userPrompt}`);
  } else if (params.noteTitle) {
    parts.push(`Create an accurate visual study diagram illustrating: ${params.noteTitle}`);
  }

  const cleanExcerpt = (params.noteExcerpt || "")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1800);

  if (cleanExcerpt) {
    parts.push(
      `Ground the visual strictly in these study/project notes (keep text labels short, spelled accurately, and easy to read):\n${cleanExcerpt}`
    );
  }

  return parts.join("\n\n").trim();
}

export function buildGeminiImageInteractionBody(params: {
  prompt: string;
  aspectRatio?: ImageAspectRatio;
  model?: string;
}): Record<string, unknown> {
  const aspectRatio: ImageAspectRatio = params.aspectRatio || "16:9";
  return {
    model: params.model || DEFAULT_GEMINI_IMAGE_MODEL,
    input: [
      {
        type: "user_input",
        content: [
          {
            type: "text",
            text: params.prompt,
          },
        ],
      },
    ],
    response_format: {
      type: "image",
      mime_type: "image/png",
      aspect_ratio: aspectRatio,
      image_size: "1K",
    },
    store: false,
  };
}

interface ImageInteractionShape {
  status?: string;
  error?: { message?: string };
  steps?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      data?: string;
      text?: string;
      mime_type?: string;
      mimeType?: string;
    }>;
  }>;
  outputs?: Array<{
    type?: string;
    data?: string;
    mime_type?: string;
    mimeType?: string;
  }>;
}

export function extractImageFromInteractionResponse(data: ImageInteractionShape): {
  bytes: Buffer;
  mimeType: string;
  caption?: string;
} {
  let imageBase64 = "";
  let mimeType = "image/png";
  const textNotes: string[] = [];

  if (Array.isArray(data.steps)) {
    for (const step of data.steps) {
      if (!Array.isArray(step.content)) continue;
      for (const item of step.content) {
        if (item.type === "image" && item.data) {
          imageBase64 = item.data;
          mimeType = item.mime_type || item.mimeType || "image/png";
        } else if (item.type === "text" && item.text) {
          textNotes.push(item.text.trim());
        }
      }
    }
  }

  if (!imageBase64 && Array.isArray(data.outputs)) {
    for (const out of data.outputs) {
      if (out.type === "image" && out.data) {
        imageBase64 = out.data;
        mimeType = out.mime_type || out.mimeType || "image/png";
      }
    }
  }

  if (!imageBase64) {
    const errMsg = data.error?.message || "Gemini did not return an image for this prompt.";
    throw new Error(errMsg);
  }

  return {
    bytes: Buffer.from(imageBase64, "base64"),
    mimeType,
    caption: textNotes.join(" ").trim() || undefined,
  };
}

export async function generateStudioVisualWithGemini(params: {
  workspaceId: string;
  userId?: string;
  prompt: string;
  noteTitle?: string;
  noteExcerpt?: string;
  style?: ImageStylePresetId;
  aspectRatio?: ImageAspectRatio;
  model?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<GeneratedStudioImage> {
  const creds = getGeminiTtsCredentials(params.workspaceId);
  if (!creds.apiKey) {
    throw new Error(
      "Google AI Studio API key not configured. Add your GEMINI_API_KEY in Studio Settings → Local Models to generate diagrams & visuals."
    );
  }

  const style: ImageStylePresetId = params.style || "study_diagram";
  const aspectRatio: ImageAspectRatio = params.aspectRatio || "16:9";
  const model = (params.model || DEFAULT_GEMINI_IMAGE_MODEL).trim();
  const fullPrompt = buildNoteVisualPrompt({
    prompt: params.prompt,
    noteTitle: params.noteTitle,
    noteExcerpt: params.noteExcerpt,
    style,
  });

  if (!fullPrompt) {
    throw new Error("Describe the diagram or visual you want to generate.");
  }

  const body = buildGeminiImageInteractionBody({
    prompt: fullPrompt,
    aspectRatio,
    model,
  });

  const doFetch = params.fetchImpl || fetch;
  const res = await doFetch(`${GEMINI_API_BASE}/interactions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Api-Revision": GEMINI_INTERACTIONS_REVISION,
      "x-goog-api-key": creds.apiKey,
    },
    signal: params.signal,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => null)) as {
      error?: { message?: string };
      message?: string;
    } | null;
    const detail = errJson?.error?.message || errJson?.message || `HTTP ${res.status}`;
    throw new Error(`Gemini Image Generation error: ${detail}`);
  }

  const data = (await res.json()) as ImageInteractionShape;
  const extracted = extractImageFromInteractionResponse(data);

  const imageId = uid("img");
  const ext = extracted.mimeType.includes("jpeg")
    ? ".jpg"
    : extracted.mimeType.includes("webp")
    ? ".webp"
    : ".png";

  const dir = getImagesStorageDir(params.userId);
  fs.writeFileSync(path.join(dir, `${imageId}${ext}`), extracted.bytes);

  const createdAt = nowIso();
  const caption =
    (params.prompt || "").trim().slice(0, 120) ||
    (params.noteTitle ? `Visual: ${params.noteTitle}` : "Studio Visual");

  const meta: GeneratedStudioImage = {
    id: imageId,
    url: `/api/images/file?id=${imageId}`,
    mimeType: extracted.mimeType,
    model,
    aspectRatio,
    style,
    caption,
    createdAt,
  };

  try {
    fs.writeFileSync(path.join(dir, `${imageId}.json`), JSON.stringify(meta, null, 2), "utf8");
  } catch {
    // non-fatal metadata write failure
  }

  return meta;
}

function readImagesFromDir(
  dir: string,
  userId: string | undefined,
  includeLegacy: boolean
): GeneratedStudioImage[] {
  try {
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".json") && f.startsWith("img_"));
    const items: GeneratedStudioImage[] = [];
    for (const f of files) {
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as GeneratedStudioImage;
        if (parsed?.id && resolveStudioImagePath(parsed.id, userId, includeLegacy)) {
          items.push(parsed);
        }
      } catch {
        // skip corrupt metadata
      }
    }
    return items;
  } catch {
    return [];
  }
}

export function listRecentStudioImages(
  limit = 12,
  userId?: string,
  includeLegacy = false
): GeneratedStudioImage[] {
  const byId = new Map<string, GeneratedStudioImage>();
  if (userId) {
    for (const item of readImagesFromDir(getImagesStorageDir(userId), userId, includeLegacy)) {
      byId.set(item.id, item);
    }
  }
  if (!userId || includeLegacy) {
    for (const item of readImagesFromDir(getImagesStorageDir(), userId, !userId || includeLegacy)) {
      if (!byId.has(item.id)) {
        byId.set(item.id, item);
      }
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""))
    .slice(0, limit);
}
