import { NextRequest, NextResponse } from "next/server";
import {
  formatFriendlyPath,
  getDatabasePath,
  getDefaultDatabasePath,
  switchConnectedDatabase,
} from "@/lib/db";
import { browseDesktopDirectory, connectOrSyncLocalSourceFile } from "@/lib/desktop-files";
import { getAuthUserFromRequest } from "@/lib/security";
import { ensureDemoUserAndSeed } from "@/lib/seed-data";
import path from "node:path";

export async function GET(req: NextRequest) {
  try {
    const dir = req.nextUrl.searchParams.get("dir") || undefined;
    const listing = browseDesktopDirectory(dir);
    const activeDb = getDatabasePath();
    const defaultDb = getDefaultDatabasePath();

    return NextResponse.json(
      {
        ...listing,
        dbConnection: {
          dbPath: activeDb,
          friendlyPath: formatFriendlyPath(activeDb),
          isDefault: path.resolve(activeDb) === path.resolve(defaultDb),
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Could not browse Desktop files." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action || "");

    if (action === "connect_database") {
      const rawPath = body.dbPath ? String(body.dbPath).trim() : null;
      const switched = switchConnectedDatabase(rawPath);
      const seeded = await ensureDemoUserAndSeed();
      const res = NextResponse.json({
        ok: true,
        dbConnection: switched,
        user: seeded.user,
        message: switched.isDefault
          ? "Connected to default studio database."
          : `Connected to database at ${switched.friendlyPath}.`,
      });
      res.cookies.set("lll_session", seeded.token, {
        httpOnly: false,
        path: "/",
        sameSite: "lax",
        maxAge: 60 * 60 * 24 * 30,
      });
      return res;
    }

    let user = getAuthUserFromRequest(req);
    let newToken = "";
    if (!user) {
      const demo = await ensureDemoUserAndSeed();
      user = demo.user;
      newToken = demo.token;
    }

    if (action === "connect_source_file") {
      const filePath = String(body.filePath || "").trim();
      const title = body.title ? String(body.title).trim() : undefined;
      const notebookId = body.notebookId ? String(body.notebookId).trim() : undefined;
      const refreshSourceId = body.refreshSourceId ? String(body.refreshSourceId).trim() : undefined;

      const result = await connectOrSyncLocalSourceFile({
        workspaceId: user.workspaceId,
        userId: user.id,
        filePath,
        title,
        spaceIds: notebookId ? [notebookId] : [],
        refreshSourceId,
      });

      const res = NextResponse.json({ ok: true, ...result });
      if (newToken) {
        res.cookies.set("lll_session", newToken, {
          httpOnly: false,
          path: "/",
          sameSite: "lax",
          maxAge: 60 * 60 * 24 * 30,
        });
      }
      return res;
    }

    return NextResponse.json({ error: `Unknown desktop action: ${action}` }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Desktop file request failed." },
      { status: 400 }
    );
  }
}
