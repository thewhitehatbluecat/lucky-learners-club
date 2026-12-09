import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { getDb, getStorageDir } from "@/lib/db";
import { resolveSafeLocalPath } from "@/lib/desktop-files";
import { canUseHostDesktopFeatures } from "@/lib/auth";
import { requireRequestUser } from "@/lib/request-auth";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    const auth = await requireRequestUser(req);
    if (!auth.ok) return auth.response;
    const { user, attachCookie } = auth;

    const sourceId = req.nextUrl.searchParams.get("sourceId");
    const desktopPath = req.nextUrl.searchParams.get("desktopPath");

    let resolvedFilePath: string | null = null;
    let downloadName = "document.pdf";

    if (sourceId) {
      const db = getDb();
      const row = db
        .prepare(
          `SELECT title, source_type, storage_key, local_file_path, original_filename
           FROM sources WHERE id = ? AND workspace_id = ? AND user_id = ? AND trashed_at IS NULL`
        )
        .get(sourceId, user.workspaceId, user.id) as
        | {
            title: string;
            source_type: string;
            storage_key: string | null;
            local_file_path: string | null;
            original_filename: string | null;
          }
        | undefined;

      if (!row) {
        return attachCookie(NextResponse.json({ error: "Source file not found." }, { status: 404 }));
      }

      downloadName = row.original_filename || `${row.title}.pdf`;
      if (row.local_file_path) {
        resolvedFilePath = resolveSafeLocalPath(row.local_file_path);
      } else if (row.storage_key) {
        const storageRoot = path.resolve(getStorageDir());
        const candidate = path.resolve(storageRoot, row.storage_key);
        if (!candidate.startsWith(storageRoot + path.sep)) {
          return attachCookie(
            NextResponse.json({ error: "Invalid source storage key." }, { status: 403 })
          );
        }
        resolvedFilePath = candidate;
      }
    } else if (desktopPath) {
      if (!canUseHostDesktopFeatures(user)) {
        return attachCookie(
          NextResponse.json(
            { error: "Desktop file access is restricted to administrators." },
            { status: 403 }
          )
        );
      }
      resolvedFilePath = resolveSafeLocalPath(desktopPath);
      downloadName = path.basename(resolvedFilePath);
    }

    if (!resolvedFilePath || !fs.existsSync(resolvedFilePath)) {
      return attachCookie(
        NextResponse.json(
          { error: "Original PDF file is not available on disk." },
          { status: 404 }
        )
      );
    }

    const bytes = fs.readFileSync(resolvedFilePath);
    const ext = path.extname(resolvedFilePath).toLowerCase();
    const contentType = ext === ".pdf" ? "application/pdf" : "text/plain; charset=utf-8";

    return attachCookie(
      new NextResponse(bytes, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Content-Disposition": `inline; filename="${encodeURIComponent(downloadName)}"`,
          "Cache-Control": "no-store",
        },
      })
    );
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Could not load file." },
      { status: 400 }
    );
  }
}
