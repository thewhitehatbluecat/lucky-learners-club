import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { resolveStudioImagePath } from "@/lib/gemini-image";
import { requireRequestUser } from "@/lib/request-auth";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const auth = await requireRequestUser(req);
  if (!auth.ok) return auth.response;
  const { user, attachCookie } = auth;
  const includeLegacy = user.role === "admin";

  const id = (req.nextUrl.searchParams.get("id") || "").trim();
  const fullPath = resolveStudioImagePath(id, user.id, includeLegacy);
  if (!fullPath) {
    return attachCookie(NextResponse.json({ error: "Image not found." }, { status: 404 }));
  }

  try {
    const bytes = fs.readFileSync(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    const contentType =
      ext === ".jpg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";

    return attachCookie(
      new NextResponse(bytes, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Cache-Control": "private, max-age=3600",
        },
      })
    );
  } catch {
    return NextResponse.json({ error: "Could not read image." }, { status: 500 });
  }
}
