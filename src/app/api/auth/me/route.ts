import { NextRequest, NextResponse } from "next/server";
import {
  canUseHostDesktopFeatures,
  getPublicAuthStatus,
  isLocalAutoLoginEnabled,
} from "@/lib/auth";
import { SchemaUpgradeError } from "@/lib/migrations";
import { setSessionCookie } from "@/lib/request-auth";
import { diagnoseUpgradeFailure } from "@/lib/schema-diagnostics";
import {
  extractSessionTokenFromRequest,
  getAuthUserFromRequest,
  listUserSessions,
} from "@/lib/security";
import { ensureDemoUserAndSeed } from "@/lib/seed-data";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  try {
    let token = extractSessionTokenFromRequest(req);
    let user = getAuthUserFromRequest(req);
    let newSessionToken = "";

    if (!user && isLocalAutoLoginEnabled()) {
      const demo = await ensureDemoUserAndSeed();
      user = demo.user;
      token = demo.token;
      newSessionToken = demo.token;
    }

    const status = getPublicAuthStatus();
    const res = NextResponse.json(
      {
        authenticated: Boolean(user),
        user: user || null,
        capabilities: {
          canUseDesktop: canUseHostDesktopFeatures(user),
          isAdmin: user?.role === "admin",
        },
        ...status,
        sessions: user ? listUserSessions(user.id, token) : [],
      },
      { headers: { "Cache-Control": "no-store" } }
    );

    if (newSessionToken) {
      setSessionCookie(res, newSessionToken, req);
    }

    return res;
  } catch (err) {
    if (err instanceof SchemaUpgradeError) {
      const diagnostics = diagnoseUpgradeFailure(err);
      return NextResponse.json(
        { error: diagnostics.error, code: "SCHEMA_UPGRADE_ERROR", diagnostics },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { error: (err as Error).message || "Could not check authentication status." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
