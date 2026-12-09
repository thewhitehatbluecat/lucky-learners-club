import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getAuthUserFromRequest } from "@/lib/security";
import { searchWorkspace } from "@/lib/workspace-search";

export async function GET(req: NextRequest) {
  const user = getAuthUserFromRequest(req);
  if (!user) return NextResponse.json({ error: "Sign in to search." }, { status: 401 });
  const params = req.nextUrl.searchParams;
  try {
    return NextResponse.json({ results: searchWorkspace(getDb(), user, {
      q: params.get("q") || "",
      type: params.get("type"),
      spaceId: params.get("spaceId"),
    }) });
  } catch (error) {
    if (error instanceof Error && error.message === "Invalid search query.") {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json({ error: "Search is unavailable." }, { status: 500 });
  }
}
