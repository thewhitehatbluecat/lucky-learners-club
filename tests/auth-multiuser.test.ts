import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { NextRequest } from "next/server";
import { getDb, getStorageDir, nowIso, resetDbForTesting, uid } from "../src/lib/db.ts";
import {
  AuthError,
  adminCreateAccount,
  adminCreateInviteCode,
  adminDeleteAccount,
  adminRevokeInviteCode,
  adminUpdateAccount,
  adminUpdateAuthSettings,
  canUseHostDesktopFeatures,
  changeOwnPassword,
  deleteOwnAccount,
  getPublicAuthStatus,
  loginWithPassword,
  registerAccount,
  resetAuthRateLimiterForTesting,
} from "../src/lib/auth.ts";
import {
  createSessionForUser,
  getUserByToken,
  hashPassword,
  needsPasswordRehash,
  verifyPassword,
} from "../src/lib/security.ts";
import { requireAdminUser, requireRequestUser } from "../src/lib/request-auth.ts";
import { searchWorkspace } from "../src/lib/workspace-search.ts";
import { ingestSource } from "../src/lib/ingestion.ts";
import {
  getImagesStorageDir,
  listRecentStudioImages,
  resolveStudioImagePath,
} from "../src/lib/gemini-image.ts";
import {
  deleteSavedAudioOverview,
  getAudioOverviewsDir,
  listSavedAudioOverviews,
  resolveAudioOverviewWavPath,
} from "../src/lib/audio-overview.ts";

function setupIsolatedEnv(t: TestContext) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lll-auth-test-"));
  const dataDir = path.join(tempRoot, "data");
  const dbPath = path.join(dataDir, "studio.sqlite");
  fs.mkdirSync(dataDir, { recursive: true });

  const prevDataDir = process.env.DATA_DIR;
  const prevDbPath = process.env.DB_PATH;
  const prevAuthMode = process.env.AUTH_MODE;
  const prevAllowSignup = process.env.ALLOW_SIGNUP;
  const prevInviteCode = process.env.INVITE_CODE;
  const prevEnableDesktop = process.env.ENABLE_DESKTOP_ACCESS;

  process.env.DATA_DIR = dataDir;
  process.env.DB_PATH = dbPath;
  delete process.env.AUTH_MODE;
  delete process.env.ALLOW_SIGNUP;
  delete process.env.INVITE_CODE;
  delete process.env.ENABLE_DESKTOP_ACCESS;

  resetAuthRateLimiterForTesting();
  resetDbForTesting(dbPath);

  t.after(() => {
    resetAuthRateLimiterForTesting();
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    if (prevDbPath === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = prevDbPath;
    if (prevAuthMode === undefined) delete process.env.AUTH_MODE;
    else process.env.AUTH_MODE = prevAuthMode;
    if (prevAllowSignup === undefined) delete process.env.ALLOW_SIGNUP;
    else process.env.ALLOW_SIGNUP = prevAllowSignup;
    if (prevInviteCode === undefined) delete process.env.INVITE_CODE;
    else process.env.INVITE_CODE = prevInviteCode;
    if (prevEnableDesktop === undefined) delete process.env.ENABLE_DESKTOP_ACCESS;
    else process.env.ENABLE_DESKTOP_ACCESS = prevEnableDesktop;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  return { tempRoot, dataDir, dbPath };
}

function mockRequest(options: { cookie?: string; bearer?: string } = {}): NextRequest {
  const headers = new Headers();
  if (options.bearer) {
    headers.set("authorization", `Bearer ${options.bearer}`);
  }
  return {
    headers,
    cookies: {
      get: (name: string) =>
        name === "lll_session" && options.cookie ? { name, value: options.cookie } : undefined,
    },
    nextUrl: new URL("http://localhost:3000/api/workspace"),
  } as unknown as NextRequest;
}

test("first user becomes admin, subsequent users become members, and salted scrypt + legacy rehash work", (t) => {
  setupIsolatedEnv(t);
  assert.equal(getPublicAuthStatus().needsInitialSetup, true);

  const h1 = hashPassword("StrongPass!123");
  const h2 = hashPassword("StrongPass!123");
  assert.ok(h1.startsWith("scrypt$"));
  assert.notEqual(h1, h2, "per-user random salts must produce distinct hashes");
  assert.equal(verifyPassword("StrongPass!123", h1), true);
  assert.equal(verifyPassword("wrong", h1), false);
  assert.equal(needsPasswordRehash(h1), false);

  const alice = registerAccount({
    name: "Alice Owner",
    email: "Alice@Example.com",
    password: "Password123!",
  });
  assert.equal(alice.user.role, "admin");
  assert.equal(alice.user.email, "alice@example.com");
  assert.equal(getPublicAuthStatus().needsInitialSetup, false);

  const bob = registerAccount({
    name: "Bob Learner",
    email: "bob@example.com",
    password: "Password123!",
  });
  assert.equal(bob.user.role, "member");
  assert.notEqual(alice.user.workspaceId, bob.user.workspaceId);

  // Simulate legacy static-salt password hash and verify transparent upgrade on login
  const db = getDb();
  const legacyHash = crypto.scryptSync("LegacySecret9!", "lll_salt_v1", 64).toString("hex");
  assert.equal(needsPasswordRehash(legacyHash), true);
  assert.equal(verifyPassword("LegacySecret9!", legacyHash), true);
  db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(legacyHash, bob.user.id);

  const loggedInBob = loginWithPassword({
    email: "BOB@EXAMPLE.COM",
    password: "LegacySecret9!",
    ip: "127.0.0.1",
  });
  assert.equal(loggedInBob.user.id, bob.user.id);
  const upgradedRow = db
    .prepare(`SELECT password_hash FROM users WHERE id = ?`)
    .get(bob.user.id) as { password_hash: string };
  assert.ok(upgradedRow.password_hash.startsWith("scrypt$"));
  assert.equal(verifyPassword("LegacySecret9!", upgradedRow.password_hash), true);
});

test("registration validation, duplicate email rejection, invalid login, and rate limiting enforce security", (t) => {
  setupIsolatedEnv(t);

  assert.throws(
    () => registerAccount({ name: "Bad", email: "not-an-email", password: "Password123!" }),
    (err: unknown) => err instanceof AuthError && err.status === 400 && err.code === "INVALID_EMAIL"
  );
  assert.throws(
    () => registerAccount({ name: "Short", email: "short@example.com", password: "123" }),
    (err: unknown) => err instanceof AuthError && err.status === 400 && err.code === "WEAK_PASSWORD"
  );

  registerAccount({
    name: "Admin One",
    email: "admin@example.com",
    password: "AdminPassword!1",
  });

  assert.throws(
    () =>
      registerAccount({
        name: "Duplicate",
        email: "ADMIN@example.com",
        password: "AnotherPassword!2",
      }),
    (err: unknown) => err instanceof AuthError && err.status === 409 && err.code === "EMAIL_EXISTS"
  );

  for (let i = 0; i < 10; i++) {
    assert.throws(
      () =>
        loginWithPassword({
          email: "admin@example.com",
          password: "WrongPassword!",
          ip: "203.0.113.9",
        }),
      (err: unknown) =>
        err instanceof AuthError && err.status === 401 && err.code === "INVALID_CREDENTIALS"
    );
  }

  assert.throws(
    () =>
      loginWithPassword({
        email: "admin@example.com",
        password: "AdminPassword!1",
        ip: "203.0.113.9",
      }),
    (err: unknown) => err instanceof AuthError && err.status === 429 && err.code === "RATE_LIMITED"
  );

  // Different IP succeeds and clears its own bucket cleanly
  const ok = loginWithPassword({
    email: "admin@example.com",
    password: "AdminPassword!1",
    ip: "203.0.113.10",
  });
  assert.equal(ok.user.role, "admin");
});

test("registration policy controls (allowSignup, DB invite codes, expiry, maxUses, and INVITE_CODE env)", (t) => {
  setupIsolatedEnv(t);

  const admin = registerAccount({
    name: "Owner",
    email: "owner@example.com",
    password: "OwnerPassword!1",
  });

  // 1. Disallow open signup
  adminUpdateAuthSettings({ allowSignup: false });
  assert.throws(
    () =>
      registerAccount({
        name: "Blocked",
        email: "blocked@example.com",
        password: "Password123!",
      }),
    (err: unknown) => err instanceof AuthError && err.status === 403 && err.code === "SIGNUP_DISABLED"
  );

  // 2. Enable signup with required DB invite code
  adminUpdateAuthSettings({ allowSignup: true, requireInviteCode: true });
  assert.throws(
    () =>
      registerAccount({
        name: "No Invite",
        email: "noinv@example.com",
        password: "Password123!",
      }),
    (err: unknown) => err instanceof AuthError && err.status === 400 && err.code === "INVITE_REQUIRED"
  );

  const inv = adminCreateInviteCode(admin.user.id, {
    label: "Cohort",
    role: "member",
    maxUses: 1,
  });

  const invitedUser = registerAccount({
    name: "Invited Member",
    email: "invited@example.com",
    password: "Password123!",
    inviteCode: inv.code.toLowerCase(),
  });
  assert.equal(invitedUser.user.role, "member");

  // Reusing exhausted 1-use invite code must fail
  assert.throws(
    () =>
      registerAccount({
        name: "Second",
        email: "second@example.com",
        password: "Password123!",
        inviteCode: inv.code,
      }),
    (err: unknown) => err instanceof AuthError && err.status === 403 && err.code === "INVALID_INVITE"
  );

  // Revoked or expired invite code must fail
  const revInv = adminCreateInviteCode(admin.user.id, { maxUses: 5 });
  adminRevokeInviteCode(revInv.id);
  assert.throws(
    () =>
      registerAccount({
        name: "Revoked",
        email: "revoked@example.com",
        password: "Password123!",
        inviteCode: revInv.code,
      }),
    (err: unknown) => err instanceof AuthError && err.status === 403 && err.code === "INVALID_INVITE"
  );

  const db = getDb();
  const expInv = adminCreateInviteCode(admin.user.id, { maxUses: 5 });
  db.prepare(`UPDATE auth_invite_codes SET expires_at = ? WHERE id = ?`).run(
    "2020-01-01T00:00:00.000Z",
    expInv.id
  );
  assert.throws(
    () =>
      registerAccount({
        name: "Expired",
        email: "expired@example.com",
        password: "Password123!",
        inviteCode: expInv.code,
      }),
    (err: unknown) => err instanceof AuthError && err.status === 403 && err.code === "INVALID_INVITE"
  );

  // 3. Static INVITE_CODE env var works even when DB invite codes aren't used
  process.env.INVITE_CODE = "TEAM-SHARED-CODE";
  const envInvited = registerAccount({
    name: "Env Invited",
    email: "envinvited@example.com",
    password: "Password123!",
    inviteCode: "TEAM-SHARED-CODE",
  });
  assert.equal(envInvited.user.role, "member");
});

test("multi-user isolation covers notebooks, notes, search, studio images, and audio overviews", async (t) => {
  setupIsolatedEnv(t);

  const alice = registerAccount({
    name: "Alice Admin",
    email: "alice@example.com",
    password: "AlicePassword!1",
  });
  const bob = registerAccount({
    name: "Bob Member",
    email: "bob@example.com",
    password: "BobPassword!1",
  });

  const db = getDb();
  const now = nowIso();

  // Create distinct notebooks and notes for Alice and Bob
  const aliceSpace = (
    db
      .prepare(`SELECT id FROM spaces WHERE user_id = ? LIMIT 1`)
      .get(alice.user.id) as { id: string }
  ).id;
  const bobSpace = (
    db
      .prepare(`SELECT id FROM spaces WHERE user_id = ? LIMIT 1`)
      .get(bob.user.id) as { id: string }
  ).id;

  db.prepare(
    `INSERT INTO pages (id, workspace_id, space_id, user_id, title, plain_text, blocks_json, revision, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '[]', 1, ?, ?)`
  ).run(uid("page"), alice.user.workspaceId, aliceSpace, alice.user.id, "Alice Quantum Note", "alice-secret-quantum-token", now, now);

  db.prepare(
    `INSERT INTO pages (id, workspace_id, space_id, user_id, title, plain_text, blocks_json, revision, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '[]', 1, ?, ?)`
  ).run(uid("page"), bob.user.workspaceId, bobSpace, bob.user.id, "Bob Biology Note", "bob-secret-biology-token", now, now);

  // Search isolation
  const aliceHits = searchWorkspace(db, alice.user, { q: "secret" });
  const bobHits = searchWorkspace(db, bob.user, { q: "secret" });
  assert.ok(aliceHits.some((r) => r.title.includes("Alice Quantum")));
  assert.equal(aliceHits.some((r) => r.title.includes("Bob Biology")), false);
  assert.ok(bobHits.some((r) => r.title.includes("Bob Biology")));
  assert.equal(bobHits.some((r) => r.title.includes("Alice Quantum")), false);

  // Per-user images isolation (+ legacy fallback only for admin)
  const aliceImgId = "img_alice001";
  const bobImgId = "img_bob00001";
  const legacyImgId = "img_legacy01";

  const aliceImgDir = getImagesStorageDir(alice.user.id);
  const bobImgDir = getImagesStorageDir(bob.user.id);
  const legacyImgDir = getImagesStorageDir();

  fs.writeFileSync(path.join(aliceImgDir, `${aliceImgId}.png`), Buffer.from([137, 80, 78, 71]));
  fs.writeFileSync(
    path.join(aliceImgDir, `${aliceImgId}.json`),
    JSON.stringify({ id: aliceImgId, url: `/api/images/file?id=${aliceImgId}`, mimeType: "image/png", model: "m", aspectRatio: "16:9", style: "custom", caption: "Alice", createdAt: now })
  );
  fs.writeFileSync(path.join(bobImgDir, `${bobImgId}.png`), Buffer.from([137, 80, 78, 71]));
  fs.writeFileSync(
    path.join(bobImgDir, `${bobImgId}.json`),
    JSON.stringify({ id: bobImgId, url: `/api/images/file?id=${bobImgId}`, mimeType: "image/png", model: "m", aspectRatio: "16:9", style: "custom", caption: "Bob", createdAt: now })
  );
  fs.writeFileSync(path.join(legacyImgDir, `${legacyImgId}.png`), Buffer.from([137, 80, 78, 71]));
  fs.writeFileSync(
    path.join(legacyImgDir, `${legacyImgId}.json`),
    JSON.stringify({ id: legacyImgId, url: `/api/images/file?id=${legacyImgId}`, mimeType: "image/png", model: "m", aspectRatio: "16:9", style: "custom", caption: "Legacy", createdAt: now })
  );

  assert.ok(resolveStudioImagePath(aliceImgId, alice.user.id, true));
  assert.equal(resolveStudioImagePath(bobImgId, alice.user.id, true), null);
  assert.ok(resolveStudioImagePath(legacyImgId, alice.user.id, true), "admin sees legacy image");
  assert.equal(resolveStudioImagePath(aliceImgId, bob.user.id, false), null);
  assert.equal(resolveStudioImagePath(legacyImgId, bob.user.id, false), null, "member must not see legacy image");
  assert.ok(resolveStudioImagePath(bobImgId, bob.user.id, false));

  assert.deepEqual(
    listRecentStudioImages(10, bob.user.id, false).map((i) => i.id),
    [bobImgId]
  );

  // Per-user audio overviews isolation
  const aliceAovId = "aov_alice001";
  const bobAovId = "aov_bob00001";
  const aliceAovDir = getAudioOverviewsDir(alice.user.id);
  const bobAovDir = getAudioOverviewsDir(bob.user.id);

  fs.writeFileSync(path.join(aliceAovDir, `${aliceAovId}.wav`), Buffer.from("RIFF0000WAVE"));
  fs.writeFileSync(
    path.join(aliceAovDir, `${aliceAovId}.json`),
    JSON.stringify({ id: aliceAovId, title: "Alice Pod", createdAt: now })
  );
  fs.writeFileSync(path.join(bobAovDir, `${bobAovId}.wav`), Buffer.from("RIFF0000WAVE"));
  fs.writeFileSync(
    path.join(bobAovDir, `${bobAovId}.json`),
    JSON.stringify({ id: bobAovId, title: "Bob Pod", createdAt: now })
  );

  assert.ok(resolveAudioOverviewWavPath(aliceAovId, alice.user.id, true));
  assert.equal(resolveAudioOverviewWavPath(bobAovId, alice.user.id, true), null);
  assert.equal(resolveAudioOverviewWavPath(aliceAovId, bob.user.id, false), null);
  assert.equal(deleteSavedAudioOverview(aliceAovId, bob.user.id, false), false);
  assert.deepEqual(
    listSavedAudioOverviews(10, bob.user.id, false).map((o) => o.id),
    [bobAovId]
  );
});

test("host desktop capability gating enforces admin-only access and policy overrides", (t) => {
  setupIsolatedEnv(t);

  const admin = registerAccount({
    name: "Admin",
    email: "admin-desk@example.com",
    password: "Password123!",
  });
  const member = registerAccount({
    name: "Member",
    email: "member-desk@example.com",
    password: "Password123!",
  });

  assert.equal(canUseHostDesktopFeatures(null), false);
  assert.equal(canUseHostDesktopFeatures(admin.user), true);
  assert.equal(canUseHostDesktopFeatures(member.user), false);

  adminUpdateAuthSettings({ allowDesktopForAdmins: false });
  assert.equal(canUseHostDesktopFeatures(admin.user), false);

  adminUpdateAuthSettings({ allowDesktopForAdmins: true });
  assert.equal(canUseHostDesktopFeatures(admin.user), true);

  process.env.ENABLE_DESKTOP_ACCESS = "false";
  assert.equal(canUseHostDesktopFeatures(admin.user), false);
});

test("account lifecycle: password change revokes other sessions, disabling revokes all, last-admin is protected, and deletion cleans FTS + files", async (t) => {
  setupIsolatedEnv(t);

  const admin = registerAccount({
    name: "Primary Admin",
    email: "primary@example.com",
    password: "AdminPassword!1",
  });
  const memberSummary = adminCreateAccount(admin.user.id, {
    name: "Member One",
    email: "member1@example.com",
    password: "MemberPassword!1",
    role: "member",
  });

  // Member logs in from two devices
  const sess1 = createSessionForUser(memberSummary.id, "Browser A");
  const sess2 = createSessionForUser(memberSummary.id, "Browser B");
  assert.ok(getUserByToken(sess1));
  assert.ok(getUserByToken(sess2));

  // Changing password keeps current session (sess1) and revokes sess2
  const pwRes = changeOwnPassword(
    memberSummary.id,
    "MemberPassword!1",
    "NewMemberPass!2",
    sess1
  );
  assert.equal(pwRes.revokedOtherSessions, 1);
  assert.ok(getUserByToken(sess1));
  assert.equal(getUserByToken(sess2), null);

  // Disabling member revokes remaining active session
  adminUpdateAccount(admin.user.id, memberSummary.id, { status: "disabled" });
  assert.equal(getUserByToken(sess1), null);
  assert.throws(
    () =>
      loginWithPassword({
        email: "member1@example.com",
        password: "NewMemberPass!2",
      }),
    (err: unknown) => err instanceof AuthError && err.status === 403 && err.code === "ACCOUNT_DISABLED"
  );

  // Last-active-admin safeguard
  assert.throws(
    () => adminUpdateAccount(admin.user.id, admin.user.id, { role: "member" }),
    (err: unknown) => err instanceof AuthError && err.status === 400 && err.code === "LAST_ADMIN"
  );
  assert.throws(
    () => adminUpdateAccount(admin.user.id, admin.user.id, { status: "disabled" }),
    (err: unknown) => err instanceof AuthError && err.status === 400 && err.code === "LAST_ADMIN"
  );
  assert.throws(
    () => deleteOwnAccount(admin.user.id, "AdminPassword!1"),
    (err: unknown) => err instanceof AuthError && err.status === 400 && err.code === "LAST_ADMIN"
  );

  // Re-enable member, ingest a source + create user media, then delete member account cleanly
  adminUpdateAccount(admin.user.id, memberSummary.id, { status: "active" });
  const memberAuth = loginWithPassword({
    email: "member1@example.com",
    password: "NewMemberPass!2",
  });

  const db = getDb();
  const memberSpace = (
    db
      .prepare(`SELECT id FROM spaces WHERE user_id = ? LIMIT 1`)
      .get(memberSummary.id) as { id: string }
  ).id;

  await ingestSource({
    workspaceId: memberAuth.user.workspaceId,
    userId: memberSummary.id,
    spaceIds: [memberSpace],
    title: "Member Private Upload",
    sourceType: "text",
    rawText: "Unique deletion test phrase gamma-delta-99.",
    fileBuffer: Buffer.from("Unique deletion test phrase gamma-delta-99.", "utf8"),
    originalFilename: "member.txt",
  });

  const memberImgDir = getImagesStorageDir(memberSummary.id);
  fs.writeFileSync(path.join(memberImgDir, "img_del0001.png"), Buffer.from([1, 2, 3]));
  assert.ok(fs.existsSync(path.join(getStorageDir(), memberSummary.id)));
  assert.ok(fs.existsSync(path.join(getStorageDir(), "users", memberSummary.id)));

  // Delete via adminDeleteAccount (and verify admin cannot delete self via adminDeleteAccount)
  assert.throws(
    () => adminDeleteAccount(admin.user.id, admin.user.id),
    (err: unknown) =>
      err instanceof AuthError && err.status === 400 && err.code === "CANNOT_DELETE_SELF"
  );

  adminDeleteAccount(admin.user.id, memberSummary.id);

  assert.equal(
    db.prepare(`SELECT COUNT(*) as c FROM users WHERE id = ?`).get(memberSummary.id)?.c,
    0
  );
  assert.equal(
    db.prepare(`SELECT COUNT(*) as c FROM source_chunks_fts WHERE user_id = ?`).get(memberSummary.id)?.c,
    0
  );
  assert.equal(fs.existsSync(path.join(getStorageDir(), memberSummary.id)), false);
  assert.equal(fs.existsSync(path.join(getStorageDir(), "users", memberSummary.id)), false);
  // Admin account remains intact
  assert.equal(
    db.prepare(`SELECT COUNT(*) as c FROM users WHERE id = ?`).get(admin.user.id)?.c,
    1
  );
});

test("requireRequestUser rejects unauthenticated requests by default and supports AUTH_MODE=local opt-in", async (t) => {
  setupIsolatedEnv(t);

  // Unauthenticated request in default accounts mode -> 401 and zero users auto-created
  const unauth = await requireRequestUser(mockRequest());
  assert.equal(unauth.ok, false);
  if (!unauth.ok) {
    assert.equal(unauth.response.status, 401);
    const body = (await unauth.response.json()) as { code?: string };
    assert.equal(body.code, "UNAUTHENTICATED");
  }
  const db = getDb();
  assert.equal(db.prepare(`SELECT COUNT(*) as c FROM users`).get()?.c, 0);

  // Register admin + member and verify session cookie / bearer + admin guard
  const admin = registerAccount({
    name: "Admin",
    email: "req-admin@example.com",
    password: "Password123!",
  });
  const member = registerAccount({
    name: "Member",
    email: "req-member@example.com",
    password: "Password123!",
  });

  const cookieAuth = await requireRequestUser(mockRequest({ cookie: admin.token }));
  assert.equal(cookieAuth.ok, true);
  if (cookieAuth.ok) {
    assert.equal(cookieAuth.user.id, admin.user.id);
    assert.equal(cookieAuth.user.role, "admin");
  }

  const bearerAuth = await requireRequestUser(mockRequest({ bearer: member.token }));
  assert.equal(bearerAuth.ok, true);
  if (bearerAuth.ok) {
    assert.equal(bearerAuth.user.id, member.user.id);
    assert.equal(bearerAuth.user.role, "member");
  }

  const memberAdminGuard = await requireAdminUser(mockRequest({ cookie: member.token }));
  assert.equal(memberAdminGuard.ok, false);
  if (!memberAdminGuard.ok) {
    assert.equal(memberAdminGuard.response.status, 403);
  }

  // AUTH_MODE=local bypass for single-user desktop convenience
  process.env.AUTH_MODE = "local";
  const localAuth = await requireRequestUser(mockRequest());
  assert.equal(localAuth.ok, true);
  if (localAuth.ok) {
    assert.ok(localAuth.newSessionToken);
    assert.equal(localAuth.user.id, admin.user.id);
  }
});
