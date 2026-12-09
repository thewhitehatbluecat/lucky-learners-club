import type { NextRequest, NextResponse } from "next/server";
import { getAuthUserFromRequest, type AuthUser } from "./security.ts";
import { ensureDemoUserAndSeed } from "./seed-data.ts";

export interface ResolvedRequestAuth {
  user: AuthUser;
  newSessionToken: string;
  attachCookie: <T extends NextResponse>(res: T) => T;
}

/**
 * Resolves the authenticated local studio user (falling back to the local demo user
 * when no session cookie is set yet) and returns a helper to persist the cookie.
 */
export async function resolveRequestUser(req: NextRequest): Promise<ResolvedRequestAuth> {
  let user = getAuthUserFromRequest(req);
  let newSessionToken = "";
  if (!user) {
    const demo = await ensureDemoUserAndSeed();
    user = demo.user;
    newSessionToken = demo.token;
  }

  const attachCookie = <T extends NextResponse>(res: T): T => {
    if (newSessionToken) {
      res.cookies.set("lll_session", newSessionToken, {
        httpOnly: false,
        path: "/",
        sameSite: "lax",
        maxAge: 60 * 60 * 24 * 30,
      });
    }
    return res;
  };

  return { user, newSessionToken, attachCookie };
}
