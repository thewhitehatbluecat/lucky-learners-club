import { NextResponse, type NextRequest } from "next/server.js";
import {
  extractSessionTokenFromRequest,
  getAuthUserFromRequest,
  type AuthUser,
} from "./security.ts";
import { isLocalAutoLoginEnabled } from "./auth.ts";
import { ensureDemoUserAndSeed } from "./seed-data.ts";

export const SESSION_COOKIE_NAME = "lll_session";
const SESSION_MAX_AGE_SEC = 60 * 60 * 24 * 30;

export function shouldUseSecureCookie(req?: NextRequest): boolean {
  const override = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (override === "true" || override === "1") return true;
  if (override === "false" || override === "0") return false;
  if (!req) return false;

  const forwardedProto = req.headers
    ?.get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwardedProto === "https") return true;
  if (forwardedProto === "http") return false;

  return req.nextUrl?.protocol === "https:";
}

export function setSessionCookie(res: NextResponse, token: string, req?: NextRequest): void {
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    path: "/",
    sameSite: "lax",
    secure: shouldUseSecureCookie(req),
    maxAge: SESSION_MAX_AGE_SEC,
  });
}

export function clearSessionCookie(res: NextResponse, req?: NextRequest): void {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    path: "/",
    sameSite: "lax",
    secure: shouldUseSecureCookie(req),
    maxAge: 0,
  });
}

export function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = req.headers.get("x-real-ip")?.trim();
  return forwarded || realIp || "local";
}

export function getRequestUserAgent(req: NextRequest): string | null {
  return req.headers.get("user-agent")?.trim().slice(0, 240) || null;
}

export interface AuthenticatedRequestContext {
  ok: true;
  user: AuthUser;
  token: string;
  newSessionToken: string;
  attachCookie: <T extends NextResponse>(res: T) => T;
}

export interface UnauthenticatedRequestResult {
  ok: false;
  response: NextResponse;
}

export type RequireRequestAuthResult = AuthenticatedRequestContext | UnauthenticatedRequestResult;

/**
 * Resolves the authenticated studio user from the request session cookie or Bearer token.
 * Never auto-provisions a demo user unless AUTH_MODE=local is explicitly enabled.
 */
export async function requireRequestUser(req: NextRequest): Promise<RequireRequestAuthResult> {
  let token = extractSessionTokenFromRequest(req) || "";
  let user = getAuthUserFromRequest(req);
  let newSessionToken = "";

  if (!user) {
    if (isLocalAutoLoginEnabled()) {
      const demo = await ensureDemoUserAndSeed();
      user = demo.user;
      token = demo.token;
      newSessionToken = demo.token;
    } else {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Authentication required. Please sign in.", code: "UNAUTHENTICATED" },
          { status: 401, headers: { "Cache-Control": "no-store" } }
        ),
      };
    }
  }

  const attachCookie = <T extends NextResponse>(res: T): T => {
    if (newSessionToken) {
      setSessionCookie(res, newSessionToken, req);
    }
    return res;
  };

  return { ok: true, user, token, newSessionToken, attachCookie };
}

export async function requireAdminUser(req: NextRequest): Promise<RequireRequestAuthResult> {
  const auth = await requireRequestUser(req);
  if (!auth.ok) return auth;
  if (auth.user.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Administrator access required.", code: "FORBIDDEN" },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }
  return auth;
}
