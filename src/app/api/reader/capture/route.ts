import { NextRequest, NextResponse } from "next/server";
import { cleanScreenCaptureText, hashScreenCaptureText } from "@/lib/screen-capture";

export const runtime = "nodejs";

export interface EphemeralScreenCapture {
  id: string;
  title: string;
  /** Exactly the highlighted text (minus OCR'd UI chrome / URLs / IDs / emoji). */
  text: string;
  rawChars: number;
  cleanedChars: number;
  autoPlay: boolean;
  createdAt: string;
}

interface CaptureStore {
  seq: number;
  latest: EphemeralScreenCapture | null;
  latestRawHash: string | null;
  latestAtMs: number;
}

/** The native app and the reader page can both post the same capture; treat them as one. */
const DUPLICATE_WINDOW_MS = 10_000;
const NO_STORE = { "Cache-Control": "no-store" };

const globalForCapture = globalThis as typeof globalThis & {
  __llcScreenCaptureStoreV4?: CaptureStore;
};

const store: CaptureStore =
  globalForCapture.__llcScreenCaptureStoreV4 ||
  (globalForCapture.__llcScreenCaptureStoreV4 = {
    seq: 0,
    latest: null,
    latestRawHash: null,
    latestAtMs: 0,
  });

export async function GET() {
  return NextResponse.json({ capture: store.latest }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;

    // Older reader builds reported listening progress here; nothing uses it any more.
    if (body.action === "progress") {
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }

    const rawText = typeof body.text === "string" ? body.text : "";
    const trimmedRaw = rawText.replace(/\r\n?/g, "\n").trim();
    if (!trimmedRaw) {
      return NextResponse.json({ error: "Captured text is required." }, { status: 400 });
    }
    if (trimmedRaw.length > 50000) {
      return NextResponse.json(
        { error: "Captured text exceeds 50,000 characters." },
        { status: 400 }
      );
    }

    const nowMs = Date.now();
    const rawHash = hashScreenCaptureText(trimmedRaw);
    if (
      store.latest &&
      store.latestRawHash === rawHash &&
      nowMs - store.latestAtMs <= DUPLICATE_WINDOW_MS
    ) {
      return NextResponse.json({ capture: store.latest, duplicate: true }, { headers: NO_STORE });
    }

    const cleaned = cleanScreenCaptureText(trimmedRaw);
    if (!cleaned.text) {
      return NextResponse.json(
        { error: "No readable prose found in selection." },
        { status: 422 }
      );
    }

    const customTitle = typeof body.title === "string" ? body.title.trim() : "";
    const now = new Date(nowMs);
    const timeLabel = now.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
    });

    store.seq += 1;
    const capture: EphemeralScreenCapture = {
      id: `cap_${nowMs}_${store.seq}`,
      title: customTitle || `Screen Capture · ${timeLabel}`,
      text: cleaned.text,
      rawChars: cleaned.rawChars,
      cleanedChars: cleaned.cleanedChars,
      autoPlay: body.autoPlay !== false,
      createdAt: now.toISOString(),
    };
    store.latest = capture;
    store.latestRawHash = rawHash;
    store.latestAtMs = nowMs;

    console.info(
      `[screen-capture] ${capture.id}: ${capture.rawChars} highlighted chars → ${capture.cleanedChars} to TTS`
    );

    return NextResponse.json({ capture }, { status: 200, headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Invalid capture payload." },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  store.latest = null;
  store.latestRawHash = null;
  store.latestAtMs = 0;
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
