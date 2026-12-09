import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  getDatabasePath,
  getDb,
  resetDbForTesting,
  switchConnectedDatabase,
} from "../src/lib/db.ts";
import { ensureDemoUserAndSeed } from "../src/lib/seed-data.ts";
import { browseDesktopDirectory, connectOrSyncLocalSourceFile } from "../src/lib/desktop-files.ts";
import { ingestSource } from "../src/lib/ingestion.ts";
import { retrieveAuthorizedEvidence, verifyAndResolveCitations } from "../src/lib/retrieval.ts";
import {
  executeGroundedGeneration,
  generateQuizItemsWithGemma,
} from "../src/lib/providers.ts";
import {
  buildPdfPageSpeechMap,
  findWordIndexAtChar,
  paginateTextForReader,
} from "../src/lib/pdf-speechify.ts";

test("Notebook Studio enforces local Gemma only, connects Desktop files without duplication, and switches Desktop DBs", async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lll-studio-"));
  const dataDir = path.join(tempRoot, "data");
  const desktopDir = path.join(tempRoot, "Desktop");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(desktopDir, { recursive: true });

  const prevDataDir = process.env.DATA_DIR;
  const prevDesktopDir = process.env.LLL_DESKTOP_DIR;
  process.env.DATA_DIR = dataDir;
  process.env.LLL_DESKTOP_DIR = desktopDir;

  t.after(() => {
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    if (prevDesktopDir === undefined) delete process.env.LLL_DESKTOP_DIR;
    else process.env.LLL_DESKTOP_DIR = prevDesktopDir;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  resetDbForTesting(path.join(dataDir, "studio.sqlite"));
  const { user } = await ensureDemoUserAndSeed();
  const db = getDb();

  // 1. Verify single clean starter notebook and Local Gemma-only provider configuration
  const notebooks = db
    .prepare(`SELECT id, name FROM spaces WHERE workspace_id = ? AND trashed_at IS NULL`)
    .all(user.workspaceId) as Array<{ id: string; name: string }>;
  assert.equal(notebooks.length, 1);
  assert.equal(notebooks[0].name, "My First Notebook");

  const providers = db
    .prepare(`SELECT provider_key, default_model FROM provider_connections WHERE workspace_id = ?`)
    .all(user.workspaceId) as Array<{ provider_key: string; default_model: string }>;
  assert.equal(providers.length, 1);
  assert.equal(providers[0].provider_key, "local");
  assert.equal(providers[0].default_model, "qwen4:latest");

  // 2. Write a Markdown study guide onto simulated Desktop and connect it directly
  const desktopStudyFile = path.join(desktopDir, "linux-hardening.md");
  fs.writeFileSync(
    desktopStudyFile,
    "# SSH Hardening\nDisable root password login and enforce Ed25519 key authentication on port 22.\n\n# Firewall Policy\nUse ufw default deny incoming before opening service ports.",
    "utf8"
  );

  const listing = browseDesktopDirectory();
  assert.ok(listing.entries.some((e) => e.name === "linux-hardening.md" && e.kind === "source_file"));

  const connected = await connectOrSyncLocalSourceFile({
    workspaceId: user.workspaceId,
    userId: user.id,
    filePath: desktopStudyFile,
    spaceIds: [notebooks[0].id],
  });
  assert.equal(connected.status, "ready");
  assert.equal(connected.version, 1);
  assert.ok(connected.chunkCount >= 2);
  assert.equal(connected.localFilePath, desktopStudyFile);

  // Verify no duplicate binary copy was stored
  const storageFiles = fs.existsSync(path.join(dataDir, "storage", user.id))
    ? fs.readdirSync(path.join(dataDir, "storage", user.id))
    : [];
  assert.equal(storageFiles.length, 0);

  // 3. Edit the Desktop file and sync in place -> increments version to v2
  fs.appendFileSync(desktopStudyFile, "\n\n# Kernel Auditing\nEnable auditd rules for /etc/sudoers modifications.", "utf8");
  const synced = await connectOrSyncLocalSourceFile({
    workspaceId: user.workspaceId,
    userId: user.id,
    filePath: desktopStudyFile,
    spaceIds: [notebooks[0].id],
    refreshSourceId: connected.sourceId,
  });
  assert.equal(synced.version, 2);
  assert.ok(synced.chunkCount >= 3);

  // 4. Retrieve grounded evidence & verify non-local providers are rejected while local Gemma works
  const retrieval = retrieveAuthorizedEvidence("SSH Ed25519 authentication", {
    userId: user.id,
    workspaceId: user.workspaceId,
    spaceId: notebooks[0].id,
    selectedSourceIds: [connected.sourceId],
    fallbackToSelectedChunks: true,
  });
  assert.ok(retrieval.passages.length > 0);

  const rejectedCloud = await executeGroundedGeneration({
    workspaceId: user.workspaceId,
    userId: user.id,
    providerKey: "gemini",
    mode: "sources_only",
    prompt: "How should SSH be hardened?",
    passages: retrieval.passages,
    conflicts: retrieval.conflicts,
  });
  assert.equal(rejectedCloud.status, "error");

  const localAnswer = await executeGroundedGeneration({
    workspaceId: user.workspaceId,
    userId: user.id,
    providerKey: "local",
    modelId: "qwen4:latest",
    mode: "sources_only",
    prompt: "How should SSH be hardened?",
    passages: retrieval.passages,
    conflicts: retrieval.conflicts,
    useAuthorizedTestHarness: true,
  });
  assert.equal(localAnswer.status, "ok");
  assert.equal(localAnswer.providerKey, "local");
  assert.equal(localAnswer.modelId, "qwen4:latest");
  assert.ok(localAnswer.verifiedCitations.length > 0);

  // Any other local model ID is strictly coerced to qwen4:latest
  const coercedAnswer = await executeGroundedGeneration({
    workspaceId: user.workspaceId,
    userId: user.id,
    providerKey: "local",
    modelId: "gemma4:12b",
    mode: "sources_only",
    prompt: "How should SSH be hardened?",
    passages: retrieval.passages,
    conflicts: retrieval.conflicts,
    useAuthorizedTestHarness: true,
  });
  assert.equal(coercedAnswer.status, "ok");
  assert.equal(coercedAnswer.modelId, "qwen4:latest");

  // 5. Generate active-recall quiz questions from notebook sources
  const quiz = await generateQuizItemsWithGemma({
    workspaceId: user.workspaceId,
    modelId: "qwen4:latest",
    count: 2,
    passages: retrieval.passages,
    useTestHarness: true,
  });
  assert.equal(quiz.modelId, "qwen4:latest");
  assert.equal(quiz.items.length, 2);
  assert.ok(quiz.items[0].options.includes(quiz.items[0].correctAnswer));

  // 6. Test switching connected database file to a new .sqlite file
  resetDbForTesting(); // clear customTestDbPath override so db-connection.json is used
  const customDbOnDisk = path.join(dataDir, "connected-desktop-study.sqlite");
  const switched = switchConnectedDatabase(customDbOnDisk);
  assert.equal(switched.dbPath, customDbOnDisk);
  assert.equal(getDatabasePath(), customDbOnDisk);
  assert.ok(fs.existsSync(customDbOnDisk));
});


test("Speechify PDF coordinate mapper aligns word hover boxes, boundary indices, and page-referenced Gemma citations", async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lll-speechify-"));
  const prevDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = path.join(tempRoot, "data");
  t.after(() => {
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  resetDbForTesting(path.join(tempRoot, "data", "speechify.sqlite"));
  const { user } = await ensureDemoUserAndSeed();

  // 1. Test PDF item -> viewport pixel WordBoxes & sentence charIndex tracking
  const viewport = {
    width: 612,
    height: 792,
    scale: 1,
    transform: [1, 0, 0, -1, 0, 792],
  };

  const items = [
    {
      str: "Zero-trust networks verify every packet.",
      transform: [12, 0, 0, 12, 72, 700],
      width: 220,
      height: 12,
      fontName: "g_d0_f1",
    },
    {
      str: "Static keys are prohibited on Page 14.",
      transform: [12, 0, 0, 12, 72, 680],
      width: 210,
      height: 12,
      fontName: "g_d0_f1",
    },
  ];

  const mapped = buildPdfPageSpeechMap(items, { g_d0_f1: { ascent: 0.85 } }, viewport);
  assert.equal(mapped.sentences.length, 2);
  assert.equal(mapped.sentences[0].words.length, 5);
  assert.equal(mapped.sentences[0].words[0].word, "Zero-trust");
  assert.ok(mapped.sentences[0].words[0].left >= 70 && mapped.sentences[0].words[0].left <= 75);
  assert.ok(mapped.sentences[0].words[1].left > mapped.sentences[0].words[0].left);

  // Verify SpeechSynthesisUtterance.onboundary charIndex resolves exact word
  const s0 = mapped.sentences[0];
  const verifyIdx = s0.text.indexOf("verify");
  assert.equal(s0.words[findWordIndexAtChar(s0, verifyIdx)].word, "verify");
  const packetIdx = s0.text.indexOf("packet.");
  assert.equal(s0.words[findWordIndexAtChar(s0, packetIdx)].word, "packet.");

  // Verify adjacent lines never overlap vertically and produce continuous line ribbons
  assert.equal(s0.lines.length, 1);
  const s1 = mapped.sentences[1];
  assert.ok(s0.lines[0].top + s0.lines[0].height < s1.lines[0].top);

  // Verify out-of-order PDF stream items ("WARNING" emitted LAST), split-run kerning ("W"+"ARNING"),
  // small-caps ("I"+"NDEPENDENT"), italic+roman punctuation ("malicious"+"."), and gap-bridged hover hitboxes
  const calloutMapped = buildPdfPageSpeechMap(
    [
      {
        str: "This is a book about malware. The links and software described ",
        transform: [12, 0, 0, 12, 72, 704],
        width: 320,
        fontName: "f_body",
      },
      { str: "in this book are ", transform: [12, 0, 0, 12, 72, 688], width: 84, fontName: "f_body" },
      { str: "malicious", transform: [12, 0, 0, 12, 156, 688], width: 48, fontName: "f_italic" },
      {
        str: ". Exercise extreme caution when executing",
        transform: [12, 0, 0, 12, 204.2, 688],
        width: 210,
        fontName: "f_body",
      },
      {
        str: "unknown code and visiting untrusted URLs.",
        transform: [12, 0, 0, 12, 72, 672],
        width: 215,
        fontName: "f_body",
      },
      { str: "I", transform: [10, 0, 0, 10, 72, 646], width: 4.2, fontName: "f_body" },
      { str: "NDEPENDENT", transform: [8, 0, 0, 8, 76.22, 646], width: 52, fontName: "f_body" },
      // Emitted at the end of the PDF stream (like Adobe InDesign callout frames), visually at top (y=740)
      { str: "W", transform: [18, 0, 0, 18, 220, 740], width: 17, fontName: "f_bold" },
      { str: "ARNING", transform: [18, 0, 0, 18, 237, 740], width: 72, fontName: "f_bold" },
    ],
    { f_bold: { ascent: 1.08 }, f_body: { ascent: 0.682 }, f_italic: { ascent: 0.682 } },
    viewport
  );
  assert.equal(calloutMapped.sentences[0].text, "WARNING");
  assert.equal(calloutMapped.sentences[1].text, "This is a book about malware.");
  assert.equal(
    calloutMapped.sentences[2].text,
    "The links and software described in this book are malicious."
  );
  assert.equal(calloutMapped.sentences[2].lines.length, 2);
  assert.equal(
    calloutMapped.sentences[3].text,
    "Exercise extreme caution when executing unknown code and visiting untrusted URLs."
  );
  assert.equal(calloutMapped.sentences[4].text, "INDEPENDENT");
  // Same-line adjacent words bridge their pointer hitboxes at the midpoint with zero hover dead-zone
  const w0 = calloutMapped.sentences[1].words[0];
  const w1 = calloutMapped.sentences[1].words[1];
  assert.ok(w0.hitLeft !== undefined && w0.hitWidth !== undefined && w1.hitLeft !== undefined);
  assert.ok(Math.abs(w0.hitLeft + w0.hitWidth - w1.hitLeft) <= 0.05);
  // Line 2 ("malicious.") must not overlap vertically onto Line 3 ("unknown code...")
  assert.ok(
    calloutMapped.sentences[2].lines[1].top + calloutMapped.sentences[2].lines[1].height <
      calloutMapped.sentences[3].lines[1].top
  );

  // 2. Test virtual page pagination for plain text / Markdown
  const pages = paginateTextForReader(
    Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1}: ${"study ".repeat(40)}`).join("\n\n"),
    800
  );
  assert.ok(pages.length >= 3);

  // 3. Test local qwen4:latest grounded strictly in referenced Page 14
  const pageAnswer = await executeGroundedGeneration({
    workspaceId: user.workspaceId,
    userId: user.id,
    providerKey: "local",
    modelId: "qwen4:latest",
    mode: "sources_explanation",
    prompt: "What does Page 14 say about static keys?",
    passages: [
      {
        chunkId: "live_p14_0",
        sourceId: "reader_doc",
        sourceTitle: "Security+ Guide",
        sourceType: "pdf",
        sourceVersionId: "live_v1",
        version: 1,
        currentSourceVersion: 1,
        isStaleVersion: false,
        evidenceId: "EV-PAGE-14",
        content: mapped.plainText,
        pageNumber: 14,
        sectionHeading: "Page 14",
        timestampStart: null,
        timestampEnd: null,
        score: 1,
        retrievalMethod: "keyword_fts",
      },
    ],
    conflicts: [],
    useAuthorizedTestHarness: true,
  });

  assert.equal(pageAnswer.status, "ok");
  assert.equal(pageAnswer.verifiedCitations.length, 1);
  assert.equal(pageAnswer.verifiedCitations[0].pageNumber, 14);
});


test("Single-source book overview skips front-matter boilerplate, typo-routes multi-source queries, and resolves [S#] citations cleanly", async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "lll-overview-"));
  const prevDataDir = process.env.DATA_DIR;
  process.env.DATA_DIR = path.join(tempRoot, "data");
  t.after(() => {
    if (prevDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = prevDataDir;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  resetDbForTesting(path.join(tempRoot, "data", "overview.sqlite"));
  const { user } = await ensureDemoUserAndSeed();
  const db = getDb();
  const nb = db
    .prepare(`SELECT id FROM spaces WHERE workspace_id = ? LIMIT 1`)
    .get(user.workspaceId) as { id: string };

  // Ingest a simulated multi-page CySA+ textbook containing copyright boilerplate + TOC + Introduction
  const cysaPages = [
    "[Page 1]\nCopyright © 2023 by John Wiley & Sons, Inc. All rights reserved. Limit of Liability and Disclaimer of Warranty.",
    "[Page 2]\nI dedicate this book to my family and mentors.",
    "[Page 3]\nContents at a Glance\nChapter 1 Today's Cybersecurity Analyst 1\nChapter 2 Threat Intelligence and Hunting 45\nChapter 3 Vulnerability Management 95\nChapter 4 Incident Response and Recovery 150",
    "[Page 4]\nIntroduction: What Does This Book Cover? CompTIA CySA+ (CS0-003) validates behavioral analytics, continuous security monitoring, threat hunting, vulnerability management, and incident response.",
    ...Array.from(
      { length: 14 },
      (_, idx) =>
        `[Page ${idx + 5}]\nChapter ${idx + 1} Material: Detailed packet inspection, SIEM correlation rules, and endpoint telemetry analysis on section ${idx + 1}.`
    ),
  ].join("\n\n");

  const cysaSource = await ingestSource({
    workspaceId: user.workspaceId,
    userId: user.id,
    spaceIds: [nb.id],
    title: "CompTIA CySA+ Study Guide Exam CS0-003",
    sourceType: "markdown",
    rawText: cysaPages,
  });

  const rpiSource = await ingestSource({
    workspaceId: user.workspaceId,
    userId: user.id,
    spaceIds: [nb.id],
    title: "raspberry-pi-beginners-book",
    sourceType: "markdown",
    rawText:
      "[Page 1]\nPublishing Director: Russell Barnes. Magazine Subscriptions PO Box 6337.\n\n[Page 2]\nWhat is a Raspberry Pi? Raspberry Pi is a credit-card-sized single-board computer designed for learning programming, GPIO electronics, and Linux projects.",
  });

  // 1. Asking "Tell me about CySA+" with ONLY CySA+ selected returns TOC & Introduction, skipping Wiley copyright & dedication!
  const cysaOverview = retrieveAuthorizedEvidence("Tell me about CySA+", {
    userId: user.id,
    workspaceId: user.workspaceId,
    spaceId: nb.id,
    selectedSourceIds: [cysaSource.sourceId],
    limit: 4,
  });
  assert.ok(cysaOverview.scopeLabel.includes("CompTIA CySA+ Study Guide Exam CS0-003"));
  assert.ok(cysaOverview.passages.some((p) => p.content.includes("What Does This Book Cover")));
  assert.ok(cysaOverview.passages.some((p) => p.content.includes("Contents at a Glance")));
  assert.ok(!cysaOverview.passages.some((p) => p.content.includes("Limit of Liability")));

  // 2. Typo-tolerant multi-source routing: "what is rasberry pi" routes directly to raspberry-pi-beginners-book
  const rpiLookup = retrieveAuthorizedEvidence("what is rasberry pi", {
    userId: user.id,
    workspaceId: user.workspaceId,
    spaceId: nb.id,
    selectedSourceIds: [cysaSource.sourceId, rpiSource.sourceId],
    limit: 4,
  });
  assert.ok(rpiLookup.passages.length >= 1);
  assert.equal(rpiLookup.passages[0].sourceId, rpiSource.sourceId);
  assert.ok(rpiLookup.passages[0].content.includes("single-board computer"));

  // 3. [S1, S2] inline citation tags resolve cleanly to verified citations with sentence-aligned quotes
  const resolved = verifyAndResolveCitations(
    "CompTIA CySA+ focuses on behavioral analytics, threat hunting, and incident response [S1, S2].",
    cysaOverview.passages
  );
  assert.equal(resolved.verifiedCitations.length, 2);
  assert.ok(resolved.normalizedAnswer.includes(`[${cysaOverview.passages[0].evidenceId}]`));
});
