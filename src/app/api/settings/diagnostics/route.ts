import { NextRequest, NextResponse } from "next/server";
import { getAuthUserFromRequestReadOnly } from "@/lib/security";
import { readSchemaDiagnostics } from "@/lib/schema-diagnostics";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const auth = getAuthUserFromRequestReadOnly(req);
  if (auth.status === "unauthenticated") {
    return NextResponse.json(
      { error: "Sign in first." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (auth.status === "schema_unavailable") {
    return NextResponse.json(
      {
        error:
          "Could not verify your session because the database schema needs attention. Retry from the workspace start screen or inspect locally with npm run db:status.",
        code: "SCHEMA_UPGRADE_ERROR",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (auth.user.role !== "admin") {
    return NextResponse.json(
      { error: "Administrator access required.", code: "FORBIDDEN" },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }

  const diagnostics = readSchemaDiagnostics();
  return NextResponse.json(
    { diagnostics },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
