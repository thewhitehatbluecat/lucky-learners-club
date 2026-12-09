/**
 * Client-safe image preset definitions and types shared between
 * GenerateImageModal (client) and gemini-image.ts (server).
 */

export type ImageStylePresetId =
  | "study_diagram"
  | "infographic"
  | "mind_map"
  | "whiteboard"
  | "custom";

export type ImageAspectRatio = "16:9" | "4:3" | "1:1" | "3:4";

export interface ImageStylePreset {
  id: ImageStylePresetId;
  label: string;
  hint: string;
  directive: string;
}

export interface GeneratedStudioImage {
  id: string;
  url: string;
  mimeType: string;
  model: string;
  aspectRatio: ImageAspectRatio;
  style: ImageStylePresetId;
  caption: string;
  createdAt: string;
}

export const IMAGE_STYLE_PRESETS: readonly ImageStylePreset[] = Object.freeze([
  {
    id: "study_diagram",
    label: "Study Diagram / Schematic",
    hint: "Labeled textbook diagram for physics, circuits, systems, or networking",
    directive:
      "Create a crisp, publication-grade educational technical diagram on a clean light paper background with clear legible labels, clean vector-style lines, subtle color coding, and zero cluttered decorative fluff.",
  },
  {
    id: "infographic",
    label: "Concept Infographic",
    hint: "Structured visual cheat-sheet summarizing core concepts & comparisons",
    directive:
      "Create a clean, modern vertical/landscape educational infographic cheat-sheet with clear section cards, crisp typography, intuitive icons, and well-spaced visual hierarchy.",
  },
  {
    id: "mind_map",
    label: "Flowchart / Concept Map",
    hint: "Step-by-step workflow, architecture flow, or connected idea map",
    directive:
      "Create a clean, high-contrast structured flowchart / concept map with clearly connected labeled nodes, directional arrows, and balanced whitespace on a soft neutral canvas.",
  },
  {
    id: "whiteboard",
    label: "Whiteboard Explainer",
    hint: "Friendly hand-sketched classroom whiteboard visual",
    directive:
      "Create a clear, neat classroom whiteboard explainer illustration using clean dark ink, teal and amber accent markers, crisp legible handwritten-style labels, and helpful callout arrows.",
  },
  {
    id: "custom",
    label: "Custom Visual",
    hint: "Follows your exact prompt directly",
    directive: "",
  },
]);
