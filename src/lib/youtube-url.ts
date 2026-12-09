/** Strict allowlist: never fetch an arbitrary host supplied as a video URL. */
export function normalizeYoutubeUrl(value: string): { videoId: string; url: string } {
  let parsed: URL;
  try { parsed = new URL(value.trim()); } catch { throw new Error("Paste a complete YouTube video link."); }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.port) throw new Error("Use a standard YouTube video link.");
  const host = parsed.hostname.toLowerCase();
  let videoId: string | null = null;
  if (host === "youtu.be") videoId = parsed.pathname.split("/")[1];
  else if (["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "www.youtube-nocookie.com"].includes(host)) {
    if (parsed.pathname === "/watch") videoId = parsed.searchParams.get("v");
    else if (/^\/(shorts|embed|live)\//.test(parsed.pathname)) videoId = parsed.pathname.split("/")[2];
  }
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw new Error("Use a YouTube video link (watch, youtu.be, Shorts, or live), not a channel or playlist link.");
  return { videoId, url: `https://www.youtube.com/watch?v=${videoId}` };
}

function parseTimestampSeconds(timestamp?: string | null): number | null {
  if (!timestamp || !/^\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?$/.test(timestamp)) return null;
  const parts = timestamp.replace(",", ".").split(":").map(Number);
  return Math.floor(parts.reduce((sum, part) => sum * 60 + part, 0));
}

export function youtubeTimestampUrl(value: string | null, timestamp?: string | null): string | null {
  if (!value) return null;
  try {
    const { url } = normalizeYoutubeUrl(value);
    const seconds = parseTimestampSeconds(timestamp);
    return seconds === null ? url : `${url}&t=${seconds}s`;
  } catch { return null; }
}

export function youtubeEmbedUrl(value: string | null, timestamp?: string | null): string | null {
  if (!value) return null;
  try {
    const { videoId } = normalizeYoutubeUrl(value);
    const seconds = parseTimestampSeconds(timestamp);
    const base = `https://www.youtube-nocookie.com/embed/${videoId}`;
    return seconds === null ? `${base}?rel=0` : `${base}?start=${seconds}&rel=0`;
  } catch { return null; }
}
