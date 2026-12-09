import { NextRequest, NextResponse } from "next/server";
import {
  checkQwenTtsStatus,
  DEFAULT_QWEN_VOICE,
  QWEN_TTS_VOICES,
  streamSynthesizeWithQwenTts,
  synthesizeWithQwenTts,
  warmQwenTts,
} from "@/lib/qwen-tts";
import {
  DEFAULT_GEMINI_TTS_VOICE,
  getGeminiTtsCredentials,
  getGeminiTtsStatus,
  getGeminiTtsUsage,
  saveGeminiTtsSettings,
  streamSynthesizeWithGeminiTts,
  synthesizeWithGeminiTts,
} from "@/lib/gemini-tts";
import { requireRequestUser } from "@/lib/request-auth";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const auth = await requireRequestUser(req);
  if (!auth.ok) return auth.response;

  // ?warm=1 → start the persistent QwenTTS server and preload the model in the background
  if (req.nextUrl.searchParams.get("warm") === "1") {
    void warmQwenTts();
  }
  const status = await checkQwenTtsStatus();
  const gemini = getGeminiTtsStatus(auth.user.workspaceId);
  return auth.attachCookie(
    NextResponse.json(
      {
        voices: QWEN_TTS_VOICES,
        defaultVoice: DEFAULT_QWEN_VOICE,
        ...status,
        gemini,
        geminiUsage: getGeminiTtsUsage(),
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  );
}

export async function PUT(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action || "save");

    if (action === "clear") {
      const gemini = saveGeminiTtsSettings({
        workspaceId: user.workspaceId,
        userId: user.id,
        apiKey: "",
        testStatus: "unverified",
        testMessage: "Cleared saved Google AI Studio key.",
      });
      return attachCookie(NextResponse.json({ ok: true, gemini }));
    }

    if (action === "test") {
      const rawKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
      const model = typeof body.model === "string" ? body.model.trim() : undefined;
      const creds = getGeminiTtsCredentials(user.workspaceId);
      const effectiveKey = rawKey || creds.apiKey;
      if (!effectiveKey) {
        return attachCookie(
          NextResponse.json(
            { error: "Enter a Google AI Studio API key first." },
            { status: 400 }
          )
        );
      }

      const testResult = await synthesizeWithGeminiTts({
        text: "Hello from Google AI Studio.",
        voice: DEFAULT_GEMINI_TTS_VOICE,
        model: model || creds.model,
        apiKey: effectiveKey,
        signal: req.signal,
        skipCache: true,
      });

      const gemini = saveGeminiTtsSettings({
        workspaceId: user.workspaceId,
        userId: user.id,
        apiKey: rawKey || undefined,
        model: model || creds.model,
        testStatus: "verified",
        testMessage: `Verified ${DEFAULT_GEMINI_TTS_VOICE} (${testResult.audio.length.toLocaleString()} bytes WAV).`,
      });
      return attachCookie(NextResponse.json({ ok: true, gemini }));
    }

    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : undefined;
    const model = typeof body.model === "string" ? body.model.trim() : undefined;
    const gemini = saveGeminiTtsSettings({
      workspaceId: user.workspaceId,
      userId: user.id,
      apiKey: apiKey && apiKey.length > 0 ? apiKey : undefined,
      model,
      testStatus: apiKey ? "unverified" : undefined,
      testMessage: apiKey ? "API key saved locally." : undefined,
    });
    return attachCookie(NextResponse.json({ ok: true, gemini }));
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Could not update Google AI Studio settings." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user } = auth;

    const body = (await req.json()) as Record<string, unknown>;
    const text = String(body.text || "").trim();
    const rawVoice = body.voice ? String(body.voice).trim() : DEFAULT_QWEN_VOICE;
    const provider =
      body.provider === "gemini" || rawVoice.startsWith("gemini:") ? "gemini" : "qwen";
    const voice = rawVoice.replace(/^(?:qwen:|gemini:)/, "") || DEFAULT_QWEN_VOICE;
    const speed = body.speed !== undefined ? Number(body.speed) : 1.0;
    const model = body.model ? String(body.model).trim() : undefined;
    const priority = body.priority === "prefetch" ? "prefetch" : "now";
    const wantStream = body.stream === true;

    if (!text) {
      return NextResponse.json({ error: "Text is required." }, { status: 400 });
    }

    if (provider === "gemini") {
      const creds = getGeminiTtsCredentials(user.workspaceId);
      if (!creds.apiKey) {
        return NextResponse.json(
          {
            error:
              "Google AI Studio API key not configured. Add your GEMINI_API_KEY in Studio Settings → Local Models.",
          },
          { status: 400 }
        );
      }

      if (wantStream) {
        const streamed = await streamSynthesizeWithGeminiTts({
          text,
          voice: voice || DEFAULT_GEMINI_TTS_VOICE,
          model: model || creds.model,
          apiKey: creds.apiKey,
          signal: req.signal,
        });
        return new NextResponse(streamed.stream, {
          status: 200,
          headers: {
            "Content-Type": "audio/pcm",
            "X-Audio-Sample-Rate": String(streamed.sampleRate),
            "X-TTS-Backend": streamed.backend,
            "Cache-Control": "no-store",
          },
        });
      }

      const result = await synthesizeWithGeminiTts({
        text,
        voice: voice || DEFAULT_GEMINI_TTS_VOICE,
        model: model || creds.model,
        apiKey: creds.apiKey,
        signal: req.signal,
      });
      return new NextResponse(new Uint8Array(result.audio), {
        status: 200,
        headers: {
          "Content-Type": result.contentType,
          "Cache-Control": "no-store",
          "X-TTS-Backend": result.backend,
        },
      });
    }

    if (wantStream) {
      const streamed = await streamSynthesizeWithQwenTts({
        text,
        voice,
        model,
        signal: req.signal,
      });
      return new NextResponse(streamed.stream, {
        status: 200,
        headers: {
          "Content-Type": "audio/pcm",
          "X-Audio-Sample-Rate": String(streamed.sampleRate),
          "X-TTS-Backend": streamed.backend,
          "Cache-Control": "no-store",
        },
      });
    }

    const result = await synthesizeWithQwenTts({
      text,
      voice,
      speed,
      model,
      priority,
      signal: req.signal,
    });

    return new NextResponse(new Uint8Array(result.audio), {
      status: 200,
      headers: {
        "Content-Type": result.contentType,
        "Cache-Control": "no-store",
        "X-TTS-Backend": result.backend,
      },
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") {
      return new NextResponse(null, { status: 499 });
    }
    return NextResponse.json(
      { error: (err as Error).message || "TTS generation failed." },
      { status: 502 }
    );
  }
}
