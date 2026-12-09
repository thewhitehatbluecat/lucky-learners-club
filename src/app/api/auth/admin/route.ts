import { NextRequest, NextResponse } from "next/server";
import {
  AuthError,
  adminCreateAccount,
  adminCreateInviteCode,
  adminDeleteAccount,
  adminListInviteCodes,
  adminRevokeInviteCode,
  adminUpdateAccount,
  adminUpdateAuthSettings,
  getAuthSettings,
  listAllAccounts,
} from "@/lib/auth";
import { requireAdminUser } from "@/lib/request-auth";
import type { UserRole } from "@/lib/security";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const auth = await requireAdminUser(req);
  if (!auth.ok) return auth.response;

  try {
    return auth.attachCookie(
      NextResponse.json(
        {
          users: listAllAccounts(),
          settings: getAuthSettings(),
          inviteCodes: adminListInviteCodes(),
        },
        { headers: { "Cache-Control": "no-store" } }
      )
    );
  } catch (err) {
    return NextResponse.json(
      { error: (err as Error).message || "Could not load admin directory." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAdminUser(req);
  if (!auth.ok) return auth.response;

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action || "");

    if (action === "create_user") {
      const account = adminCreateAccount(auth.user.id, {
        name: String(body.name || ""),
        email: String(body.email || ""),
        password: String(body.password || ""),
        role: body.role === "admin" ? "admin" : "member",
        timezone: body.timezone ? String(body.timezone) : undefined,
      });
      return auth.attachCookie(
        NextResponse.json(
          { ok: true, account, users: listAllAccounts() },
          { status: 201, headers: { "Cache-Control": "no-store" } }
        )
      );
    }

    if (action === "create_invite") {
      const role: UserRole = body.role === "admin" ? "admin" : "member";
      const invite = adminCreateInviteCode(auth.user.id, {
        label: body.label ? String(body.label) : undefined,
        role,
        maxUses: body.maxUses !== undefined ? Number(body.maxUses) : 1,
        expiresInDays:
          body.expiresInDays !== undefined && body.expiresInDays !== null
            ? Number(body.expiresInDays)
            : null,
      });
      return auth.attachCookie(
        NextResponse.json(
          { ok: true, invite, inviteCodes: adminListInviteCodes() },
          { status: 201, headers: { "Cache-Control": "no-store" } }
        )
      );
    }

    if (action === "update_settings") {
      const settings = adminUpdateAuthSettings({
        allowSignup: typeof body.allowSignup === "boolean" ? body.allowSignup : undefined,
        requireInviteCode:
          typeof body.requireInviteCode === "boolean" ? body.requireInviteCode : undefined,
        allowDesktopForAdmins:
          typeof body.allowDesktopForAdmins === "boolean" ? body.allowDesktopForAdmins : undefined,
      });
      return auth.attachCookie(
        NextResponse.json(
          { ok: true, settings },
          { headers: { "Cache-Control": "no-store" } }
        )
      );
    }

    return auth.attachCookie(
      NextResponse.json({ error: `Unsupported admin action: ${action}` }, { status: 400 })
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { error: (err as Error).message || "Admin action failed." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminUser(req);
  if (!auth.ok) return auth.response;

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const action = String(body.action || "update_user");
    if (action !== "update_user") {
      return auth.attachCookie(
        NextResponse.json({ error: `Unsupported admin patch action: ${action}` }, { status: 400 })
      );
    }

    const targetUserId = String(body.userId || "").trim();
    if (!targetUserId) {
      return auth.attachCookie(
        NextResponse.json({ error: "userId is required." }, { status: 400 })
      );
    }

    const account = adminUpdateAccount(auth.user.id, targetUserId, {
      name: body.name !== undefined ? String(body.name) : undefined,
      role: body.role === "admin" || body.role === "member" ? body.role : undefined,
      status: body.status === "active" || body.status === "disabled" ? body.status : undefined,
      resetPassword:
        typeof body.resetPassword === "string" && body.resetPassword
          ? body.resetPassword
          : undefined,
    });

    return auth.attachCookie(
      NextResponse.json(
        { ok: true, account, users: listAllAccounts() },
        { headers: { "Cache-Control": "no-store" } }
      )
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { error: (err as Error).message || "Could not update user account." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdminUser(req);
  if (!auth.ok) return auth.response;

  try {
    const inviteId = req.nextUrl.searchParams.get("inviteId")?.trim();
    const userId = req.nextUrl.searchParams.get("userId")?.trim();

    if (inviteId) {
      const ok = adminRevokeInviteCode(inviteId);
      if (!ok) {
        return auth.attachCookie(
          NextResponse.json({ error: "Invite code not found." }, { status: 404 })
        );
      }
      return auth.attachCookie(
        NextResponse.json(
          { ok: true, inviteCodes: adminListInviteCodes() },
          { headers: { "Cache-Control": "no-store" } }
        )
      );
    }

    if (userId) {
      adminDeleteAccount(auth.user.id, userId);
      return auth.attachCookie(
        NextResponse.json(
          { ok: true, users: listAllAccounts() },
          { headers: { "Cache-Control": "no-store" } }
        )
      );
    }

    return auth.attachCookie(
      NextResponse.json({ error: "Provide inviteId or userId to delete." }, { status: 400 })
    );
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { error: (err as Error).message || "Delete failed." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
