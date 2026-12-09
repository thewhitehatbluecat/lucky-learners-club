import { NextRequest, NextResponse } from "next/server";
import { requireRequestUser } from "@/lib/request-auth";
import { getGeminiTtsStatus } from "@/lib/gemini-tts";
import {
  DEFAULT_GEMINI_IMAGE_MODEL,
  generateStudioVisualWithGemini,
  IMAGE_STYLE_PRESETS,
  listRecentStudioImages,
  type ImageAspectRatio,
  type ImageStylePresetId,
} from "@/lib/gemini-image";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;
    const includeLegacy = user.role === "admin";
    const gemini = getGeminiTtsStatus(user.workspaceId);
    const recent = listRecentStudioImages(12, user.id, includeLegacy);
    return attachCookie(
      NextResponse.json(
        {
          configured: gemini.configured,
          defaultModel: DEFAULT_GEMINI_IMAGE_MODEL,
          styles: IMAGE_STYLE_PRESETS,
          recent,
        },
        { headers: { "Cache-Control": "no-store" } }
      )
    );
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;
    const body = (await req.json()) as Record<string, unknown>;
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const noteTitle = typeof body.noteTitle === "string" ? body.noteTitle.trim() : undefined;
    const noteExcerpt = typeof body.noteExcerpt === "string" ? body.noteExcerpt : undefined;
    const style = (
      typeof body.style === "string" ? body.style : "study_diagram"
    ) as ImageStylePresetId;
    const aspectRatio = (
      typeof body.aspectRatio === "string" ? body.aspectRatio : "16:9"
    ) as ImageAspectRatio;

    if (!prompt && !noteTitle && !noteExcerpt) {
      return attachCookie(
        NextResponse.json(
          { error: "Provide a visual description or note content to illustrate." },
          { status: 400 }
        )
      );
    }

    const generated = await generateStudioVisualWithGemini({
      workspaceId: user.workspaceId,
      userId: user.id,
      prompt,
      noteTitle,
      noteExcerpt,
      style,
      aspectRatio,
      signal: req.signal,
    });

    return attachCookie(NextResponse.json({ ok: true, image: generated }));
  } catch (err) {
    if ((err as Error).name === "AbortError") {
      return new NextResponse(null, { status: 499 });
    }
    return NextResponse.json(
      { error: (err as Error).message || "Could not generate image." },
      { status: 500 }
    );
  }
}
