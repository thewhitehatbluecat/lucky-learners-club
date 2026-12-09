import { NextRequest, NextResponse } from "next/server";
import {
  AuthError,
  changeOwnPassword,
  deleteOwnAccount,
  updateOwnAccount,
} from "@/lib/auth";
import { clearSessionCookie, requireRequestUser } from "@/lib/request-auth";
import { listUserSessions, revokeAllUserSessions } from "@/lib/security";

export const runtime = "nodejs";

export async function PATCH(req: NextRequest) {
  const auth = await requireRequestUser(req);
  if (!auth.ok) return auth.response;

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action || "update_profile");

    if (action === "update_profile") {
      const updated = updateOwnAccount(auth.user.id, {
        name: body.name !== undefined ? String(body.name) : undefined,
        email: body.email !== undefined ? String(body.email) : undefined,
        timezone: body.timezone !== undefined ? String(body.timezone) : undefined,
      });
      return auth.attachCookie(
        NextResponse.json(
          { ok: true, user: updated },
          { headers: { "Cache-Control": "no-store" } }
        )
      );
    }

    if (action === "change_password") {
      const result = changeOwnPassword(
        auth.user.id,
        String(body.currentPassword || ""),
        String(body.newPassword || ""),
        auth.token || null
      );
      return auth.attachCookie(
        NextResponse.json(
          {
            ok: true,
            ...result,
            sessions: listUserSessions(auth.user.id, auth.token),
          },
          { headers: { "Cache-Control": "no-store" } }
        )
      );
    }

    if (action === "revoke_other_sessions") {
      const revokedCount = revokeAllUserSessions(auth.user.id, auth.token || null);
      return auth.attachCookie(
        NextResponse.json(
          {
            ok: true,
            revokedCount,
            sessions: listUserSessions(auth.user.id, auth.token),
          },
          { headers: { "Cache-Control": "no-store" } }
        )
      );
    }

    return auth.attachCookie(
      NextResponse.json({ error: `Unsupported account action: ${action}` }, { status: 400 })
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (err instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
    }
    return NextResponse.json(
      { error: (err as Error).message || "Could not update account." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireRequestUser(req);
  if (!auth.ok) return auth.response;

  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    deleteOwnAccount(auth.user.id, String(body.password || ""));
    const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    clearSessionCookie(res, req);
    return res;
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { error: (err as Error).message || "Could not delete account." },
      { status: 500 }
    );
  }
}
