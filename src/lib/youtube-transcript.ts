import { fetchTranscript, toVTT, type FetchParams, type TranscriptSegment } from "youtube-transcript-plus";
import { normalizeYoutubeUrl } from "./youtube-url.ts";

export class YoutubeCaptionError extends Error {}

/** Requests stay on fixed YouTube endpoints; no proxies, cookies, or redirects. */
export async function youtubeFetch(params: FetchParams): Promise<Response> {
  const url = new URL(params.url);
  if (url.protocol !== "https:" || url.port || url.username || url.password || !["www.youtube.com", "youtube.com", "video.google.com"].includes(url.hostname) ||
    !["/watch", "/youtubei/v1/player", "/api/timedtext", "/timedtext"].includes(url.pathname)) throw new YoutubeCaptionError("YouTube returned an unsupported caption address.");
  const response = await fetch(url, {
    method: params.method || "GET", body: params.body,
    headers: { ...params.headers, ...(params.lang ? { "Accept-Language": params.lang } : {}), ...(params.userAgent ? { "User-Agent": params.userAgent } : {}) },
    redirect: "error", signal: params.signal, cache: "no-store",
  });
  if (!response.ok) throw new YoutubeCaptionError(response.status === 429 ? "YouTube is temporarily limiting caption requests. Try again later." : "YouTube did not allow access to captions for this video.");
  const reader = response.body?.getReader();
  if (!reader) throw new YoutubeCaptionError("YouTube returned an empty response.");
  const buffers: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 8 * 1024 * 1024) throw new YoutubeCaptionError("This video's caption response is too large. Upload a transcript instead.");
      buffers.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return new Response(Buffer.concat(buffers), { status: 200, headers: { "Content-Type": response.headers.get("Content-Type") || "text/plain" } });
}

/** Group short cues into useful passages, retaining the actual first/last times. */
export function captionsToVtt(segments: TranscriptSegment[]): string {
  const grouped: TranscriptSegment[] = [];
  let current: TranscriptSegment | undefined;
  for (const segment of segments) {
    const text = segment.text.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
    if (!text || !Number.isFinite(segment.offset) || !Number.isFinite(segment.duration) || segment.offset < 0 || segment.duration < 0) continue;
    if (!current || segment.offset - current.offset >= 30 || current.text.length + text.length > 800) {
      current = { ...segment, text };
      grouped.push(current);
    } else {
      current.text += ` ${text}`;
      current.duration = Math.max(current.duration, segment.offset + segment.duration - current.offset);
    }
  }
  if (!grouped.length) throw new YoutubeCaptionError("No readable captions were returned for this video.");
  return toVTT(grouped);
}

export async function getYoutubeTranscript(value: string, language?: string, signal?: AbortSignal) {
  const { videoId, url } = normalizeYoutubeUrl(value);
  try {
    const result = await fetchTranscript(videoId, {
      videoDetails: true, lang: language || "en", retries: 0,
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
      videoFetch: youtubeFetch, playerFetch: youtubeFetch, transcriptFetch: youtubeFetch,
    });
    return { videoId, url, title: result.videoDetails.title, author: result.videoDetails.author, language: result.segments[0]?.lang || language || "", text: captionsToVtt(result.segments) };
  } catch (error) {
    if (error instanceof YoutubeCaptionError) throw error;
    const message = error instanceof Error ? error.message : "";
    if (/abort|timeout/i.test(message)) throw new YoutubeCaptionError("Caption retrieval timed out. Try again or add a transcript manually.");
    if (/too many|recaptcha|rate.limit/i.test(message)) throw new YoutubeCaptionError("YouTube is limiting access from this connection. Try again later or add a transcript manually.");
    if (/available.*language|No transcripts are available in/i.test(message)) throw new YoutubeCaptionError("English captions are not available for this video. Paste or upload an English transcript instead.");
    throw new YoutubeCaptionError("English captions are unavailable or could not be accessed for this video. You can paste or upload an English transcript.");
  }
}
