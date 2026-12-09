import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { resolveStudioImagePath } from "@/lib/gemini-image";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const id = (req.nextUrl.searchParams.get("id") || "").trim();
  const fullPath = resolveStudioImagePath(id);
  if (!fullPath) {
    return NextResponse.json({ error: "Image not found." }, { status: 404 });
  }

  try {
    const bytes = fs.readFileSync(fullPath);
    const ext = path.extname(fullPath).toLowerCase();
    const contentType =
      ext === ".jpg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return NextResponse.json({ error: "Could not read image." }, { status: 500 });
  }
}
