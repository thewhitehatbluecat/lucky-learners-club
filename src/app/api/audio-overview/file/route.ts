import fs from "node:fs";
import { NextRequest, NextResponse } from "next/server";
import {
  isValidAudioOverviewId,
  resolveAudioOverviewWavPath,
} from "@/lib/audio-overview";
import { requireRequestUser } from "@/lib/request-auth";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;
    const includeLegacy = user.role === "admin";

    const id = (req.nextUrl.searchParams.get("id") || "").trim();
    if (!isValidAudioOverviewId(id)) {
      return attachCookie(NextResponse.json({ error: "Invalid audio overview ID." }, { status: 404 }));
    }
    const filePath = resolveAudioOverviewWavPath(id, user.id, includeLegacy);
    if (!filePath) {
      return attachCookie(NextResponse.json({ error: "Audio file not found." }, { status: 404 }));
    }

    const stat = fs.statSync(filePath);
    const totalSize = stat.size;
    const download = req.nextUrl.searchParams.get("download") === "1";
    const rangeHeader = req.headers.get("range");

    const baseHeaders: Record<string, string> = {
      "Content-Type": "audio/wav",
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600",
    };
    if (download) {
      baseHeaders["Content-Disposition"] = `attachment; filename="${id}.wav"`;
    }

    if (rangeHeader && rangeHeader.startsWith("bytes=")) {
      const [startStr, endStr] = rangeHeader.slice(6).split("-");
      const start = Math.max(0, Number.parseInt(startStr, 10) || 0);
      const end = endStr
        ? Math.min(totalSize - 1, Number.parseInt(endStr, 10) || totalSize - 1)
        : totalSize - 1;
      if (start >= totalSize || end < start) {
        return attachCookie(
          new NextResponse(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${totalSize}` },
          })
        );
      }

      const chunkSize = end - start + 1;
      const buf = Buffer.alloc(chunkSize);
      const fd = fs.openSync(filePath, "r");
      try {
        fs.readSync(fd, buf, 0, chunkSize, start);
      } finally {
        fs.closeSync(fd);
      }

      return attachCookie(
        new NextResponse(new Uint8Array(buf), {
          status: 206,
          headers: {
            ...baseHeaders,
            "Content-Range": `bytes ${start}-${end}/${totalSize}`,
            "Content-Length": String(chunkSize),
          },
        })
      );
    }

    const bytes = fs.readFileSync(filePath);
    return attachCookie(
      new NextResponse(new Uint8Array(bytes), {
        status: 200,
        headers: {
          ...baseHeaders,
          "Content-Length": String(totalSize),
        },
      })
    );
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Could not stream audio overview." },
      { status: 500 }
    );
  }
}
