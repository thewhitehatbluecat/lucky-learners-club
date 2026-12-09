import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie } from "@/lib/request-auth";
import {
  extractSessionTokenFromRequest,
  getAuthUserFromRequest,
  revokeAllUserSessions,
  revokeSession,
} from "@/lib/security";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const token = extractSessionTokenFromRequest(req);
    if (body.allSessions === true) {
      const user = getAuthUserFromRequest(req);
      if (user) {
        revokeAllUserSessions(user.id);
      } else {
        revokeSession(token);
      }
    } else {
      revokeSession(token);
    }
  } catch {
    // Still clear cookie cleanly
  }

  const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  clearSessionCookie(res, req);
  return res;
}
