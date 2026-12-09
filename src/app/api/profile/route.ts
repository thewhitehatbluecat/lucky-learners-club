import { NextRequest, NextResponse } from "next/server";
import { getAuthUserFromRequest } from "@/lib/security";
import {
  readPersonalization,
  savePersonalization,
  clearPersonalization,
  extractResumeText,
  suggestProfileFromWorkspace,
  ProfileValidationError,
} from "@/lib/personalization";

export async function GET(req: NextRequest) {
  const user = getAuthUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const includeSuggestion = req.nextUrl.searchParams.get("suggest") === "1";
  const payload: Record<string, unknown> = {
    profile: readPersonalization(user.id),
  };
  if (includeSuggestion) {
    payload.suggestion = suggestProfileFromWorkspace(user.id, user.workspaceId);
  }
  return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const user = getAuthUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    if (req.headers.get("content-type")?.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("resume");
      if (!(file instanceof File)) return NextResponse.json({ error: "Choose a résumé file." }, { status: 400 });
      if (file.size > 10 * 1024 * 1024) throw new ProfileValidationError("Please choose a résumé smaller than 10 MB.");
      const text = await extractResumeText(file.name, Buffer.from(await file.arrayBuffer()));
      // Extraction only: the user reviews the text and saves the profile separately.
      return NextResponse.json({ text });
    }
    const profile = savePersonalization(user.id, await req.json());
    return NextResponse.json({ profile });
  } catch (error) {
    if (error instanceof ProfileValidationError || error instanceof SyntaxError) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ error: "Could not save your profile. Please try again." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const user = getAuthUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  clearPersonalization(user.id);
  return NextResponse.json({ profile: readPersonalization(user.id) });
}
