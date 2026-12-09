import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetDbForTesting, nowIso } from "../src/lib/db.ts";
import { ensureUserWorkspace, encryptSecret } from "../src/lib/security.ts";
import { emptyProfile, readPersonalization, savePersonalization, clearPersonalization, buildPersonalizationContext, extractResumeText } from "../src/lib/personalization.ts";
import { executeGroundedGeneration } from "../src/lib/providers.ts";

test("personalization persistence, ownership, sharing, and provider delivery", async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lll-profile-"));
  const db = resetDbForTesting(path.join(temp, "profile.sqlite"));
  const originalFetch = globalThis.fetch;
  try {
    for (const id of ["profile-alice", "profile-bob"]) {
      db.prepare("INSERT INTO users (id,email,name,password_hash,created_at,updated_at) VALUES (?,?,?,?,?,?)").run(id, `${id}@example.test`, id, "unused", nowIso(), nowIso());
    }
    const aliceWorkspace = ensureUserWorkspace("profile-alice");
    const bobWorkspace = ensureUserWorkspace("profile-bob");
    const details = { ...emptyProfile(), about: "Network technician", hobbies: "Woodworking", certifications: "Pursuing Security+", preferences: "Use small practical steps", resume: "Experience supporting networks", enabled: true };

    await t.test("saves optional fields and keeps profiles isolated", () => {
      assert.equal(readPersonalization("profile-alice").enabled, false);
      savePersonalization("profile-alice", details);
      assert.equal(readPersonalization("profile-alice").hobbies, "Woodworking");
      assert.equal(readPersonalization("profile-bob").hobbies, "");
      assert.equal(buildPersonalizationContext("profile-alice", bobWorkspace, "local"), "");
      assert.equal(buildPersonalizationContext("profile-bob", aliceWorkspace, "local"), "");
      const stored = db.prepare("SELECT profile_json FROM user_personalization WHERE user_id = ?").get("profile-alice") as { profile_json: string };
      assert.equal(JSON.parse(stored.profile_json).certifications, "Pursuing Security+");
      savePersonalization("profile-alice", { enabled: true, allowCloud: false });
      assert.equal(readPersonalization("profile-alice").certifications, details.certifications);
      assert.equal(readPersonalization("profile-alice").hobbies, details.hobbies);
    });

    await t.test("requires independent cloud opt-in and respects the off switch", () => {
      assert.match(buildPersonalizationContext("profile-alice", aliceWorkspace, "local"), /Woodworking/);
      assert.equal(buildPersonalizationContext("profile-alice", aliceWorkspace, "glm"), "");
      assert.equal(buildPersonalizationContext("profile-alice", aliceWorkspace, "gemini"), "");
      savePersonalization("profile-alice", { ...details, allowCloud: true });
      assert.match(buildPersonalizationContext("profile-alice", aliceWorkspace, "glm"), /Woodworking/);
      savePersonalization("profile-alice", { ...details, enabled: false, allowCloud: true });
      assert.equal(buildPersonalizationContext("profile-alice", aliceWorkspace, "local"), "");
      assert.equal(buildPersonalizationContext("profile-alice", aliceWorkspace, "glm"), "");
    });

    await t.test("validates input and bounds model context while retaining preferences", () => {
      assert.throws(() => savePersonalization("profile-alice", { ...details, enabled: "true" }), /true or false/);
      assert.throws(() => savePersonalization("profile-alice", { ...details, resume: "x".repeat(18001) }), /18,000/);
      assert.throws(() => savePersonalization("profile-alice", { ...details, hobbies: ["cycling"] }), /must be text/);
      savePersonalization("profile-alice", { ...details, resume: "R".repeat(18000) });
      const context = buildPersonalizationContext("profile-alice", aliceWorkspace, "local");
      assert.ok(context.length <= 9000);
      assert.match(context, /Use small practical steps/);
      assert.match(context, /not source evidence/);
      assert.match(context, /excerpt/);
      assert.ok(buildPersonalizationContext("profile-alice", aliceWorkspace, "local", 1500).length <= 1500);
    });

    await t.test("includes permitted details in local Gemma payloads, blocks cloud providers, and never substitutes for missing evidence", async () => {
      let payload = "";
      let calls = 0;
      globalThis.fetch = async (_url, init) => {
        calls += 1;
        payload = String(init?.body);
        return new Response(JSON.stringify({ message: { content: "A practical idea." } }), { status: 200 });
      };
      savePersonalization("profile-alice", details);
      const request = { userId: "profile-alice", workspaceId: aliceWorkspace, providerKey: "local", modelId: "qwen4:latest", mode: "brainstorm" as const, prompt: "Suggest a project", passages: [], conflicts: [] };
      assert.equal((await executeGroundedGeneration(request)).status, "ok");
      assert.match(payload, /Woodworking/);
      const previousCalls = calls;
      const cloudBlocked = await executeGroundedGeneration({ ...request, providerKey: "glm" });
      assert.equal(cloudBlocked.status, "error");
      assert.equal(calls, previousCalls);
      const gap = await executeGroundedGeneration({ ...request, mode: "sources_only" });
      assert.match(gap.answer, /No matching passages/);
      assert.equal(calls, previousCalls, "A profile must not substitute for missing evidence.");
    });

    await t.test("imports résumé text without saving until reviewed, and rejects unsupported or empty files", async () => {
      assert.equal(await extractResumeText("resume.txt", Buffer.from("  Network technician  ")), "Network technician");
      assert.equal(readPersonalization("profile-alice").resume, details.resume);
      await assert.rejects(extractResumeText("resume.docx", Buffer.from("data")), /PDF, TXT, or Markdown/);
      await assert.rejects(extractResumeText("resume.txt", Buffer.from("  ")), /No text/);
      await assert.rejects(extractResumeText("resume.pdf", Buffer.from("not a pdf")), /valid PDF/);
    });

    await t.test("saves, validates, preserves, and clears personalization icon without leaking into AI context", () => {
      const validPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
      const savedWithIcon = savePersonalization("profile-alice", { ...details, iconDataUrl: validPng });
      assert.equal(savedWithIcon.iconDataUrl, validPng);
      assert.equal(readPersonalization("profile-alice").iconDataUrl, validPng);
      const context = buildPersonalizationContext("profile-alice", aliceWorkspace, "local");
      assert.doesNotMatch(context, /data:image\/png|iVBORw0KGgo/);

      // Omitting iconDataUrl preserves existing icon
      const preserved = savePersonalization("profile-alice", { enabled: true, allowCloud: false });
      assert.equal(preserved.iconDataUrl, validPng);

      // Invalid/SVG/oversized icons are rejected
      assert.throws(() => savePersonalization("profile-alice", { ...details, iconDataUrl: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" }), /PNG, JPG, WEBP, or GIF/);
      assert.throws(() => savePersonalization("profile-alice", { ...details, iconDataUrl: "https://example.com/icon.png" }), /PNG, JPG, WEBP, or GIF/);
      assert.throws(() => savePersonalization("profile-alice", { ...details, iconDataUrl: `data:image/png;base64,${"A".repeat(520 * 1024)}` }), /too large/);

      // Passing empty string clears the icon
      const clearedIcon = savePersonalization("profile-alice", { ...details, iconDataUrl: "" });
      assert.equal(clearedIcon.iconDataUrl, "");
    });

    await t.test("clearing removes saved data and stops future personalization", () => {
      clearPersonalization("profile-alice");
      assert.deepEqual(readPersonalization("profile-alice"), emptyProfile());
      assert.equal(buildPersonalizationContext("profile-alice", aliceWorkspace, "local"), "");
      assert.equal(db.prepare("SELECT user_id FROM user_personalization WHERE user_id = ?").get("profile-alice"), undefined);
    });
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
