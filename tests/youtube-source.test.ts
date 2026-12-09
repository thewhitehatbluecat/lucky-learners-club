import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resetDbForTesting, nowIso } from "../src/lib/db.ts";
import { normalizeYoutubeUrl, youtubeEmbedUrl, youtubeTimestampUrl } from "../src/lib/youtube-url.ts";
import { youtubeFetch, captionsToVtt } from "../src/lib/youtube-transcript.ts";
import { importYoutubeSource } from "../src/lib/youtube-source.ts";
import { retrieveAuthorizedEvidence } from "../src/lib/retrieval.ts";

test("YouTube URLs normalize video links and reject arbitrary addresses", () => {
  for (const url of ["https://youtu.be/jNQXAC9IVRw?t=2", "https://www.youtube.com/watch?v=jNQXAC9IVRw&list=abc", "https://m.youtube.com/shorts/jNQXAC9IVRw", "https://www.youtube.com/live/jNQXAC9IVRw"]) assert.equal(normalizeYoutubeUrl(url).url, "https://www.youtube.com/watch?v=jNQXAC9IVRw");
  for (const url of ["http://127.0.0.1/watch?v=jNQXAC9IVRw", "https://youtube.com.evil.test/watch?v=jNQXAC9IVRw", "https://www.youtube.com/playlist?list=abc", "https://www.youtube.com/watch?v=bad", "https://user:password@youtube.com/watch?v=jNQXAC9IVRw"]) assert.throws(() => normalizeYoutubeUrl(url));
  assert.equal(youtubeTimestampUrl("https://youtu.be/jNQXAC9IVRw", "01:02:03.500"), "https://www.youtube.com/watch?v=jNQXAC9IVRw&t=3723s");
  assert.equal(youtubeTimestampUrl("javascript:alert(1)"), null);
  assert.equal(youtubeEmbedUrl("https://youtu.be/jNQXAC9IVRw"), "https://www.youtube-nocookie.com/embed/jNQXAC9IVRw?rel=0");
  assert.equal(youtubeEmbedUrl("https://www.youtube.com/watch?v=jNQXAC9IVRw", "01:02:03.500"), "https://www.youtube-nocookie.com/embed/jNQXAC9IVRw?start=3723&rel=0");
  assert.equal(youtubeEmbedUrl("javascript:alert(1)"), null);
});

test("caption requests reject external/internal hosts and redirects, and enforce response size", async () => {
  await assert.rejects(youtubeFetch({ url: "https://127.0.0.1/api/timedtext" }), /unsupported caption address/);
  await assert.rejects(youtubeFetch({ url: "https://www.youtube.com/redirect?q=http://127.0.0.1" }), /unsupported caption address/);
  const originalFetch = globalThis.fetch;
  try {
    let redirect: RequestRedirect | undefined;
    globalThis.fetch = async (_url, init) => { redirect = init?.redirect; return new Response("x".repeat(8 * 1024 * 1024 + 1)); };
    await assert.rejects(youtubeFetch({ url: "https://www.youtube.com/watch?v=jNQXAC9IVRw" }), /too large/);
    assert.equal(redirect, "error");
  } finally { globalThis.fetch = originalFetch; }
  assert.throws(() => captionsToVtt([{ text: "", offset: 0, duration: 1, lang: "en" }]), /No readable captions/);
});

test("video ingestion stores searchable timestamps, deduplicates, and recovers from missing captions", async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lll-youtube-"));
  const db = resetDbForTesting(path.join(temp, "youtube.sqlite"));
  const originalFetch = globalThis.fetch;
  const now = nowIso();
  let unavailable = false;
  let fetches = 0;
  globalThis.fetch = async (url) => {
    fetches += 1;
    if (String(url).includes("/watch")) return new Response('"INNERTUBE_API_KEY":"fixture-key"');
    if (String(url).includes("/youtubei/")) return Response.json({ playabilityStatus: { status: "OK" }, videoDetails: { title: "Networking lesson", author: "Example teacher" }, ...(unavailable ? {} : { captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: "https://www.youtube.com/api/timedtext?v=jNQXAC9IVRw", languageCode: "en" }] } } }) });
    return new Response('<transcript><text start="0.5" dur="4">Network switches forward Ethernet frames.</text><text start="5" dur="3">They learn MAC addresses.</text><text start="40" dur="4">Routers forward packets between networks.</text></transcript>');
  };
  try {
    for (const user of ["alice", "bob"]) {
      db.prepare("INSERT INTO users (id,email,name,password_hash,created_at,updated_at) VALUES (?,?,?,?,?,?)").run(user, `${user}@example.test`, user, "unused", now, now);
      db.prepare("INSERT INTO workspaces (id,user_id,name,created_at,updated_at) VALUES (?,?,?,?,?)").run(`ws-${user}`, user, user, now, now);
    }
    for (const [id, user] of [["space-1", "alice"], ["space-2", "alice"], ["space-b", "bob"]]) db.prepare("INSERT INTO spaces (id,workspace_id,user_id,name,created_at,updated_at) VALUES (?,?,?,?,?,?)").run(id, `ws-${user}`, user, id, now, now);
    const input = { userId: "alice", workspaceId: "ws-alice", spaceIds: ["space-1"], url: "https://youtu.be/jNQXAC9IVRw" };
    let sourceId = "";
    await t.test("public captions become a source with real timestamps and provenance", async () => {
      const result = await importYoutubeSource(input); sourceId = result.sourceId;
      assert.equal(result.status, "ready"); assert.equal(result.chunkCount, 2);
      const source = db.prepare("SELECT title,author_channel,origin_url FROM sources WHERE id = ?").get(sourceId) as { title: string; author_channel: string; origin_url: string };
      assert.equal(source.title, "Networking lesson"); assert.equal(source.author_channel, "Example teacher"); assert.equal(source.origin_url, normalizeYoutubeUrl(input.url).url);
      const version = db.prepare("SELECT extraction_method FROM source_versions WHERE source_id = ?").get(sourceId) as { extraction_method: string };
      assert.equal(version.extraction_method, "youtube_public_captions");
      const evidence = retrieveAuthorizedEvidence("Ethernet frames MAC addresses", { userId: "alice", workspaceId: "ws-alice", spaceId: "space-1", selectedSourceIds: [sourceId] });
      assert.ok(evidence.passages.length > 0);
      assert.equal(evidence.passages[0].timestampStart, "00:00:00.500");
    });
    await t.test("repeat and cross-space imports reuse a source without refetching", async () => {
      const before = fetches;
      const result = await importYoutubeSource({ ...input, spaceIds: ["space-2"], url: "https://www.youtube.com/shorts/jNQXAC9IVRw" });
      assert.equal(result.sourceId, sourceId); assert.equal(result.deduplicated, true); assert.equal(fetches, before);
      assert.equal((db.prepare("SELECT COUNT(*) AS n FROM sources").get() as { n: number }).n, 1);
      assert.equal((db.prepare("SELECT COUNT(*) AS n FROM source_space_links WHERE source_id = ?").get(sourceId) as { n: number }).n, 2);
    });
    await t.test("ownership and empty-transcript validation occur before network or writes", async () => {
      const before = fetches;
      await assert.rejects(importYoutubeSource({ ...input, spaceIds: ["space-b"] }), /active space/);
      await assert.rejects(importYoutubeSource({ ...input, transcript: "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n" }), /no spoken text/);
      assert.equal(fetches, before);
      assert.equal(retrieveAuthorizedEvidence("Ethernet", { userId: "bob", workspaceId: "ws-bob", selectedSourceIds: [sourceId] }).passages.length, 0);
    });
    await t.test("unavailable captions stay an unindexed bookmark; retries do not duplicate it", async () => {
      unavailable = true;
      const missing = { ...input, url: "https://www.youtube.com/watch?v=abcdefghijk", title: "My saved video" };
      const first = await importYoutubeSource(missing);
      const retry = await importYoutubeSource(missing);
      assert.equal(first.status, "partial"); assert.equal(first.chunkCount, 0); assert.equal(retry.sourceId, first.sourceId);
      assert.match(retry.statusMessage, /transcript needed/);
      assert.equal((db.prepare("SELECT COUNT(*) AS n FROM source_versions WHERE source_id = ?").get(first.sourceId) as { n: number }).n, 0);
      unavailable = false;
      const recovered = await importYoutubeSource(missing);
      assert.equal(recovered.sourceId, first.sourceId); assert.equal(recovered.status, "ready");
      assert.equal((db.prepare("SELECT COUNT(*) AS n FROM source_versions WHERE source_id = ?").get(first.sourceId) as { n: number }).n, 1);
    });
    await t.test("a user-supplied transcript indexes the saved link without external calls", async () => {
      const before = fetches;
      const result = await importYoutubeSource({ ...input, url: "https://youtu.be/zyxwvutsrqp", transcript: "[00:01:15] Firewalls filter network traffic using configured rules." });
      assert.equal(result.status, "ready"); assert.equal(fetches, before);
      const version = db.prepare("SELECT extraction_method FROM source_versions WHERE source_id = ?").get(result.sourceId) as { extraction_method: string };
      assert.equal(version.extraction_method, "youtube_user_supplied_transcript");
      const updated = await importYoutubeSource({ ...input, url: "https://youtu.be/zyxwvutsrqp", title: "Updated lesson title", transcript: "[00:01:15] Firewalls filter packets using configured security rules." });
      assert.equal(updated.sourceId, result.sourceId); assert.equal(updated.version, result.version + 1);
      assert.equal((db.prepare("SELECT title FROM sources WHERE id = ?").get(result.sourceId) as { title: string }).title, "Updated lesson title");
      assert.equal((db.prepare("SELECT COUNT(*) AS n FROM source_versions WHERE source_id = ?").get(result.sourceId) as { n: number }).n, 2);
    });
  } finally { globalThis.fetch = originalFetch; db.close(); fs.rmSync(temp, { recursive: true, force: true }); }
});
