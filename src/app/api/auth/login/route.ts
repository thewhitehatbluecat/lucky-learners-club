import { NextRequest, NextResponse } from "next/server";
import {
  AuthError,
  canUseHostDesktopFeatures,
  loginWithPassword,
} from "@/lib/auth";
import {
  getClientIp,
  getRequestUserAgent,
  setSessionCookie,
} from "@/lib/request-auth";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as Record<string, unknown>;
    const { user, token } = loginWithPassword({
      email: String(body.email || ""),
      password: String(body.password || ""),
      ip: getClientIp(req),
      userAgent: getRequestUserAgent(req),
    });

    const res = NextResponse.json(
      {
        ok: true,
        user,
        capabilities: {
          canUseDesktop: canUseHostDesktopFeatures(user),
          isAdmin: user.role === "admin",
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
    setSessionCookie(res, token, req);
    return res;
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (err instanceof SyntaxError) {
      return NextResponse.json(
        { error: "Invalid JSON payload." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { error: (err as Error).message || "Sign-in failed." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
