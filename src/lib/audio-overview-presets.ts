/**
 * Client-safe Audio Overview (2-host podcast) presets, voice pairings, and types.
 * Zero Node dependencies so both client modals and server routes share one source of truth.
 */

export type AudioOverviewStyleId =
  | "deep_dive"
  | "exam_cram"
  | "project_brief"
  | "feynman";

export type AudioOverviewLengthId = "brief" | "standard" | "deep";

export interface AudioOverviewStylePreset {
  id: AudioOverviewStyleId;
  label: string;
  tagline: string;
  hostADirection: string;
  hostBDirection: string;
}

export interface AudioOverviewTurn {
  speaker: string;
  voice: string;
  style?: string;
  text: string;
}

export interface SavedAudioOverview {
  id: string;
  title: string;
  notebookId: string | null;
  notebookName: string;
  scopeLabel: string;
  style: AudioOverviewStyleId;
  length: AudioOverviewLengthId;
  hostAName: string;
  hostAVoice: string;
  hostBName: string;
  hostBVoice: string;
  engine: "gemini_multispeaker" | "local_qwen";
  model: string;
  scriptModel: string;
  durationSec: number;
  audioUrl: string;
  sourcesUsed: string[];
  turns: AudioOverviewTurn[];
  createdAt: string;
}

export const AUDIO_OVERVIEW_STYLES: readonly AudioOverviewStylePreset[] = Object.freeze([
  {
    id: "deep_dive",
    label: "Deep Dive Podcast",
    tagline: "NotebookLM-style lively 2-host conversation connecting your books & notes",
    hostADirection:
      "Lead host: warm, articulate, guides the big picture, introduces analogies, and synthesizes book + note takeaways.",
    hostBDirection:
      "Co-host: curious, sharp, asks probing 'wait, why does that matter?' follow-ups, highlights subtle edge cases and real-world applications.",
  },
  {
    id: "exam_cram",
    label: "Exam Cram Sprint",
    tagline: "High-yield rapid-fire review of exam traps, distinctions & memory hooks",
    hostADirection:
      "Coach host: energetic, structured, calls out high-yield exam concepts, key formulas, and must-know distinctions.",
    hostBDirection:
      "Quiz partner: flags classic exam traps, tests intuitions aloud, and offers snappy mnemonics and sanity checks.",
  },
  {
    id: "project_brief",
    label: "Executive Project Brief",
    tagline: "Actionable non-academic briefing covering decisions, blockers, owners & next moves",
    hostADirection:
      "Operations lead: crisp, focused on decisions, deliverables, owners, timelines, and concrete milestones.",
    hostBDirection:
      "Strategic partner: surfaces open risks, dependencies, bottlenecks, and priority next steps.",
  },
  {
    id: "feynman",
    label: "Feynman Intuition",
    tagline: "Break down tough math, physics, or systems concepts from first principles",
    hostADirection:
      "Explainer: calm, patient, turns formulas and dense jargon into plain-English physical intuition and concrete examples.",
    hostBDirection:
      "Curious learner: asks honest 'explain it like I'm seeing it for the first time' questions and verifies every step.",
  },
]);

export const AUDIO_OVERVIEW_LENGTHS: ReadonlyArray<{
  id: AudioOverviewLengthId;
  label: string;
  targetTurns: number;
  approxLabel: string;
}> = Object.freeze([
  { id: "brief", label: "Quick (~1.5 min)", targetTurns: 10, approxLabel: "~1.5 min" },
  { id: "standard", label: "Standard (~3 min)", targetTurns: 16, approxLabel: "~3 min" },
  { id: "deep", label: "Deep (~5 min)", targetTurns: 24, approxLabel: "~5 min" },
]);

export const PODCAST_HOST_VOICES: ReadonlyArray<{ id: string; label: string; vibe: string }> =
  Object.freeze([
    { id: "Fola", label: "Fola", vibe: "Warm & Natural" },
    { id: "Puck", label: "Puck", vibe: "Upbeat & Conversational" },
    { id: "Kore", label: "Kore", vibe: "Clear & Confident" },
    { id: "Charon", label: "Charon", vibe: "Informative & Calm" },
    { id: "Zephyr", label: "Zephyr", vibe: "Bright & Engaging" },
    { id: "Aoede", label: "Aoede", vibe: "Breezy & Friendly" },
    { id: "Iapetus", label: "Iapetus", vibe: "Crisp & Direct" },
    { id: "Orus", label: "Orus", vibe: "Steady & Authoritative" },
    { id: "Fenrir", label: "Fenrir", vibe: "Energetic" },
    { id: "Leda", label: "Leda", vibe: "Lively & Approachable" },
  ]);
