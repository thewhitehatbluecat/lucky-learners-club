/**
 * ⌥⌘X screen-capture text cleanup for TTS.
 *
 * Reads exactly the text you highlighted: it never skips sentences because you heard them in an
 * earlier capture. It only strips non-prose noise that the OCR picked up inside the selection
 * (UI chrome, URLs, opaque IDs, gutter numbers, emoji, code dumps).
 * Re-highlighting the same text costs nothing: identical text is served from the TTS audio cache.
 *
 * Pure TypeScript with no Node imports (also used client-side as an offline fallback).
 */

/** Emoji, flags, keycaps and joiners. */
const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{20E3}\u{200D}]/gu;

/**
 * Common browser, macOS, documentation, and app chrome lines frequently caught inside
 * an Option + Command + X (`⌥⌘X`) crosshair screen selection that waste TTS tokens.
 */
const STANDALONE_UI_CHROME_RE = new RegExp(
  "^(?:" +
    "skip to (?:main )?content|" +
    "copy(?: code| link)?|copied!?|" +
    "share|edit(?: this page)?|report (?:an )?issue|" +
    "on this page|in this article|table of contents|contents|" +
    "previous(?: page)?|next(?: page)?|back to top|" +
    "sign in|sign up|log in|log out|subscribe|" +
    "accept (?:all )?cookies?|reject (?:all )?cookies?|cookie (?:settings|preferences|policy)|" +
    "page \\d+ of \\d+|\\d+\\s*/\\s*\\d+|" +
    "\\d{1,3}%|" +
    "[●•○]{2,3}|" +
    "⌘[A-Za-z0-9/?\\\\]|⌥⌘[A-Za-z0-9]" +
    ")$",
  "i"
);

const BREADCRUMB_LINE_RE =
  /^(?:[\w .+-]{1,28}\s*(?:>|›|»|\/)\s*){2,}[\w .+-]{1,36}$/;

const PURE_TIMESTAMP_OR_STATUS_RE =
  /^(?:\d{1,2}:\d{2}(?:\s?[AP]M)?|\d+[smhdw]\s+ago|just now|edited(?:\s+\d+[smhdw]\s+ago)?)$/i;

const LONG_OPAQUE_TOKEN_RE =
  /\b(?:[0-9a-f]{16,}|[A-Za-z0-9+/]{36,}={0,2}|(?:usr|src|nb|conv|msg|prov|cap)_[A-Za-z0-9]{10,})\b/gi;

function isCodeOrJsonHeavyLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/^(?:[{[\]},;]+|```.*|\$\s+\S+|>>>\s+\S+)$/.test(trimmed)) return true;

  let syntaxChars = 0;
  let alphaSpaceChars = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if ("{}[]();=<>$\\|`~^_*".includes(ch)) syntaxChars += 1;
    else if (/[A-Za-z\s]/.test(ch)) alphaSpaceChars += 1;
  }

  if (trimmed.length >= 24 && syntaxChars >= 5 && syntaxChars / trimmed.length >= 0.16) {
    return true;
  }
  // JSON key-value lines like `"additionalProperties": false,`
  if (/^"[A-Za-z0-9_$-]+"\s*:\s*/.test(trimmed)) return true;
  // Stack trace frames like `at Object.<anonymous> (/path/to/file.ts:42:13)`
  if (/^at\s+\S+\s*\(.*:\d+:\d+\)$/.test(trimmed)) return true;

  return alphaSpaceChars === 0 && trimmed.length > 3;
}

function normalizeForComparison(sentence: string): string {
  return sentence
    .toLowerCase()
    .replace(/[^a-z0-9\u3400-\u9fff]+/g, " ")
    .trim();
}

export interface CleanedScreenCapture {
  text: string;
  rawChars: number;
  cleanedChars: number;
}

/**
 * Strips UI chrome, URLs, breadcrumbs, gutter line numbers, opaque hashes/IDs, emoji,
 * and dense multi-line code/JSON dumps from an `⌥⌘X` OCR capture. Everything else in the
 * highlighted selection is kept, in order.
 */
export function cleanScreenCaptureText(rawCapture: string): CleanedScreenCapture {
  const raw = String(rawCapture || "").replace(/\r\n?/g, "\n").trim();
  const rawChars = raw.length;
  if (!raw) {
    return { text: "", rawChars: 0, cleanedChars: 0 };
  }

  // De-hyphenate OCR soft line-wraps ("perform-\nance" -> "performance") before line filtering
  const dehyphenated = raw.replace(/([A-Za-z]{2,})-\n[ \t]*([a-z]{2,})/g, "$1$2");
  const rawLines = dehyphenated.split("\n");

  const keptLines: string[] = [];
  let consecutiveCodeLines = 0;
  let emittedCodePlaceholder = false;
  let prevNormalizedLine = "";

  for (const rawLine of rawLines) {
    let line = rawLine
      // Strip leading code-editor gutter line numbers ("  42 | const x = ..." or "42│...")
      .replace(/^\s*\d{1,5}\s*[│|]\s?/, "")
      // Remove raw URLs and bare www domains that burn huge audio token counts
      .replace(/https?:\/\/\S+/gi, "")
      .replace(/\bwww\.[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:\/\S*)?/gi, "")
      // Strip opaque hashes, base64 strings, and long internal IDs
      .replace(LONG_OPAQUE_TOKEN_RE, "")
      // Strip emoji, flags and keycap joiners (Gemini reads their names aloud)
      .replace(EMOJI_RE, "")
      // Strip decorative ASCII/Unicode box borders
      .replace(/[─━═┌┐└┘├┤┬┴┼╭╮╯╰▀▄█▌▐░▒▓]{2,}/g, " ")
      .replace(/[ \t]+/g, " ")
      .trim();

    if (!line) {
      if (keptLines.length > 0 && keptLines[keptLines.length - 1] !== "") {
        keptLines.push("");
      }
      consecutiveCodeLines = 0;
      emittedCodePlaceholder = false;
      continue;
    }

    // Drop pure UI chrome, breadcrumbs, isolated timestamps, and 1-char non-word OCR specks
    if (
      STANDALONE_UI_CHROME_RE.test(line) ||
      BREADCRUMB_LINE_RE.test(line) ||
      PURE_TIMESTAMP_OR_STATUS_RE.test(line) ||
      (line.length <= 2 && !/^[A-Za-z0-9\u3400-\u9fff]{2}$/.test(line))
    ) {
      continue;
    }

    // Drop isolated gutter number runs ("1 2 3 4" or standalone line number)
    if (/^\d{1,4}(?:\s+\d{1,4})*$/.test(line)) {
      continue;
    }

    // Condense multi-line raw code / JSON / stack-trace dumps so they don't burn minutes of TTS tokens
    if (isCodeOrJsonHeavyLine(line)) {
      consecutiveCodeLines += 1;
      if (consecutiveCodeLines >= 2) {
        if (consecutiveCodeLines === 2 && keptLines.length > 0 && isCodeOrJsonHeavyLine(keptLines[keptLines.length - 1])) {
          keptLines.pop();
        }
        if (!emittedCodePlaceholder) {
          keptLines.push("Code block omitted.");
          emittedCodePlaceholder = true;
        }
        continue;
      }
    } else {
      consecutiveCodeLines = 0;
      emittedCodePlaceholder = false;
    }

    // Deduplicate consecutive identical OCR lines (common with sticky headers or shadow text)
    const normLine = normalizeForComparison(line);
    if (normLine && normLine === prevNormalizedLine) {
      continue;
    }
    if (normLine) prevNormalizedLine = normLine;

    keptLines.push(line);
  }

  let cleaned = keptLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // Fallback if the user intentionally selected ONLY a short URL/code snippet and everything got filtered
  if (!cleaned || (cleaned === "Code block omitted." && raw.length <= 260)) {
    cleaned = raw
      .replace(/https?:\/\/([^\s/]+)\S*/gi, "$1")
      .replace(/[ \t]+/g, " ")
      .slice(0, 600)
      .trim();
  }

  return { text: cleaned, rawChars, cleanedChars: cleaned.length };
}

/** Fast, dependency-free string fingerprint (FNV-1a + murmur-style mix). */
export function hashScreenCaptureText(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) ^ (h2 >>> 15);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0")
  );
}
