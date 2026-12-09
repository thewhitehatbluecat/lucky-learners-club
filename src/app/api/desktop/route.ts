import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import {
  formatFriendlyPath,
  getDatabasePath,
  getDefaultDatabasePath,
  switchConnectedDatabase,
} from "@/lib/db";
import { browseDesktopDirectory, connectOrSyncLocalSourceFile } from "@/lib/desktop-files";
import { canUseHostDesktopFeatures, isLocalAutoLoginEnabled } from "@/lib/auth";
import {
  clearSessionCookie,
  requireRequestUser,
  setSessionCookie,
} from "@/lib/request-auth";
import { ensureDemoUserAndSeed } from "@/lib/seed-data";

export async function GET(req: NextRequest) {
  const auth = await requireRequestUser(req);
  if (!auth.ok) return auth.response;

  if (!canUseHostDesktopFeatures(auth.user)) {
    return auth.attachCookie(
      NextResponse.json(
        { error: "Host Desktop file access is restricted to administrators." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      )
    );
  }

  try {
    const dir = req.nextUrl.searchParams.get("dir") || undefined;
    const listing = browseDesktopDirectory(dir);
    const activeDb = getDatabasePath();
    const defaultDb = getDefaultDatabasePath();

    return auth.attachCookie(
      NextResponse.json(
        {
          ...listing,
          dbConnection: {
            dbPath: activeDb,
            friendlyPath: formatFriendlyPath(activeDb),
            isDefault: path.resolve(activeDb) === path.resolve(defaultDb),
          },
        },
        { headers: { "Cache-Control": "no-store" } }
      )
    );
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Could not browse Desktop files." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireRequestUser(req);
  if (!auth.ok) return auth.response;

  if (!canUseHostDesktopFeatures(auth.user)) {
    return auth.attachCookie(
      NextResponse.json(
        { error: "Host Desktop file access is restricted to administrators." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      )
    );
  }

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action || "");

    if (action === "connect_database") {
      const rawPath = body.dbPath ? String(body.dbPath).trim() : null;
      const switched = switchConnectedDatabase(rawPath);

      if (isLocalAutoLoginEnabled()) {
        const seeded = await ensureDemoUserAndSeed();
        const res = NextResponse.json({
          ok: true,
          dbConnection: switched,
          user: seeded.user,
          message: switched.isDefault
            ? "Connected to default studio database."
            : `Connected to database at ${switched.friendlyPath}.`,
        });
        setSessionCookie(res, seeded.token, req);
        return res;
      }

      const res = NextResponse.json({
        ok: true,
        dbConnection: switched,
        requiresRelogin: true,
        message: switched.isDefault
          ? "Connected to default studio database. Please sign in to continue."
          : `Connected to database at ${switched.friendlyPath}. Please sign in to continue.`,
      });
      clearSessionCookie(res, req);
      return res;
    }

    if (action === "connect_source_file") {
      const filePath = String(body.filePath || "").trim();
      const title = body.title ? String(body.title).trim() : undefined;
      const notebookId = body.notebookId ? String(body.notebookId).trim() : undefined;
      const refreshSourceId = body.refreshSourceId ? String(body.refreshSourceId).trim() : undefined;

      const result = await connectOrSyncLocalSourceFile({
        workspaceId: auth.user.workspaceId,
        userId: auth.user.id,
        filePath,
        title,
        spaceIds: notebookId ? [notebookId] : [],
        refreshSourceId,
      });

      return auth.attachCookie(NextResponse.json({ ok: true, ...result }));
    }

    return auth.attachCookie(
      NextResponse.json({ error: `Unknown desktop action: ${action}` }, { status: 400 })
    );
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Desktop file request failed." },
      { status: 400 }
    );
  }
}
