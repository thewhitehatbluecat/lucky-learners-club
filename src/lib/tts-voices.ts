/**
 * Client-safe voice catalog & preference mappers shared across ReadAloudBar,
 * SpeechifyPdfReader, and SelectionSpeechController.
 */

export const QWEN_VOICE_LIST = [
  { id: "Ryan", label: "Ryan (English)" },
  { id: "Aiden", label: "Aiden (English)" },
  { id: "Vivian", label: "Vivian (Chinese)" },
  { id: "Serena", label: "Serena (Chinese)" },
  { id: "Dylan", label: "Dylan (Chinese)" },
  { id: "Eric", label: "Eric (Chinese)" },
  { id: "Uncle_Fu", label: "Uncle Fu (Chinese)" },
] as const;

export const GEMINI_VOICE_LIST = [
  { id: "Fola", label: "Fola (Warm & Natural)" },
  { id: "Kore", label: "Kore (Firm)" },
  { id: "Zephyr", label: "Zephyr (Bright)" },
  { id: "Puck", label: "Puck (Upbeat)" },
  { id: "Charon", label: "Charon (Informative)" },
  { id: "Aoede", label: "Aoede (Breezy)" },
  { id: "Callirrhoe", label: "Callirrhoe (Easy-going)" },
  { id: "Iapetus", label: "Iapetus (Clear)" },
  { id: "Orus", label: "Orus (Firm)" },
  { id: "Leda", label: "Leda (Youthful)" },
  { id: "Fenrir", label: "Fenrir (Excitable)" },
  { id: "Autonoe", label: "Autonoe (Bright)" },
  { id: "Enceladus", label: "Enceladus (Breathy)" },
] as const;

export const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5] as const;

export function isNeuralVoice(voice: string): boolean {
  return voice.startsWith("qwen:") || voice.startsWith("gemini:");
}

export function fromStoredVoice(saved: string | null): string | null {
  if (!saved) return null;
  if (
    saved.startsWith("qwen:") ||
    saved.startsWith("gemini:") ||
    saved.startsWith("browser:")
  ) {
    return saved;
  }
  if (saved.startsWith("google:")) return `browser:${saved.slice(7)}`;
  return null;
}

export function toStoredVoice(voice: string): string {
  if (voice.startsWith("browser:")) return `google:${voice.slice(8)}`;
  return voice;
}

export function readPreferredTtsVoice(): string {
  if (typeof window === "undefined") return "qwen:Ryan";
  try {
    return fromStoredVoice(window.localStorage.getItem("llc.reader.voice")) || "qwen:Ryan";
  } catch {
    return "qwen:Ryan";
  }
}

export function readPreferredTtsRate(): number {
  if (typeof window === "undefined") return 1;
  try {
    const saved = Number(window.localStorage.getItem("llc.reader.rate"));
    if (Number.isFinite(saved) && saved >= 0.5 && saved <= 3) return saved;
  } catch {
    // ignore storage errors
  }
  return 1;
}
