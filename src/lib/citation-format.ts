/** Format a citation label to approximately half its character length with an ellipsis when shortened. */
export function formatHalfCitation(fullLabel: string): { text: string; truncated: boolean } {
  const trimmed = fullLabel.trim();
  if (trimmed.length <= 10) return { text: trimmed, truncated: false };
  const charLimit = Math.max(8, Math.floor(trimmed.length / 2));
  if (charLimit >= trimmed.length) return { text: trimmed, truncated: false };
  const prefix = trimmed.slice(0, charLimit).trimEnd();
  return { text: `${prefix}…`, truncated: true };
}

/**
 * Format a human-friendly citation chip label that ALWAYS preserves the citation
 * number (`[1]`) and page/timestamp locator (`· p.28`) while smartly shortening
 * only overly long book titles in the middle.
 */
export function formatSmartCitationLabel(
  fullLabel: string,
  maxTitleChars = 34
): { text: string; truncated: boolean } {
  const trimmed = fullLabel.trim();
  if (trimmed.length <= maxTitleChars + 12) {
    return { text: trimmed, truncated: false };
  }

  // Match optional leading "[1] " and optional trailing " · p.28" / " · 04:15"
  const prefixMatch = trimmed.match(/^(\[\d+\]\s+)/);
  const prefix = prefixMatch ? prefixMatch[1] : "";
  const rest = prefix ? trimmed.slice(prefix.length) : trimmed;

  const locatorIdx = rest.lastIndexOf(" · ");
  const hasLocator = locatorIdx > 0;
  const rawTitle = hasLocator ? rest.slice(0, locatorIdx).trim() : rest.trim();
  const locator = hasLocator ? rest.slice(locatorIdx) : "";

  if (rawTitle.length <= maxTitleChars) {
    return { text: trimmed, truncated: false };
  }

  const shortenedTitle = `${rawTitle.slice(0, maxTitleChars).trimEnd()}…`;
  return {
    text: `${prefix}${shortenedTitle}${locator}`,
    truncated: true,
  };
}
