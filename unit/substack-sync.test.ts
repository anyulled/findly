import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  fetchSubstackFeed,
  parseSubstackSourceRows,
  selectSubstackSyncCandidates,
  substackSyncStrategy,
} from "../src/lib/substack-sync";
import type { SyncSource } from "../src/lib/source-sync";

const source: SyncSource = {
  id: "sub-1",
  ownerId: "owner-1",
  name: "Substack Podcast",
  feedUrl: "https://etsideusnondaretur.substack.com/feed",
};

const samplePosts = JSON.stringify([
  {
    id: 1,
    title: "Episodio 1",
    body_html: "<p>Primer episodio antiguo</p>",
    canonical_url: "https://etsideusnondaretur.substack.com/p/ep-1",
    post_date: "2026-12-01T08:00:00.000Z",
  },
  {
    id: 2,
    title: "Episodio 2",
    body_html: "<p>Segundo episodio</p>",
    canonical_url: "https://etsideusnondaretur.substack.com/p/ep-2",
    post_date: "2026-12-14T08:00:00.000Z",
  },
  {
    id: 3,
    title: "Episodio 3",
    body_html: "<p>Tercer episodio de hoy</p>",
    canonical_url: "https://etsideusnondaretur.substack.com/p/ep-3",
    post_date: "2026-12-21T08:00:00.000Z",
    cover_image: "https://substackcdn.com/image/cover3.jpg",
  },
]);

describe("substack-sync strategy", () => {
  it("matches Substack URLs and normalizes /feed to /api/v1/posts", async () => {
    assert.equal(substackSyncStrategy.id, "substack");
    assert.equal(substackSyncStrategy.isEventSource, false);
    assert.equal(substackSyncStrategy.matches(source), true);
    assert.equal(substackSyncStrategy.matches({ ...source, feedUrl: "https://lu.ma/bcn" }), false);

    const requestedUrls: string[] = [];
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async (input) => {
        requestedUrls.push(String(input));
        return new Response(samplePosts, { status: 200 });
      };
      const raw = await fetchSubstackFeed(source.feedUrl);
      assert.equal(raw, samplePosts);
      assert.equal(requestedUrls[0], "https://etsideusnondaretur.substack.com/api/v1/posts");

      await substackSyncStrategy.fetchFeed({
        ...source,
        feedUrl: "https://etsideusnondaretur.substack.com/api/v1/posts",
      });
      assert.equal(requestedUrls[1], "https://etsideusnondaretur.substack.com/api/v1/posts");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("parses Substack rows in reverse chronological order, tracks contentType, and packs cover image", () => {
    const parsed = parseSubstackSourceRows(source, samplePosts);
    assert.equal(parsed.skippedEvents, 0);
    assert.deepEqual(parsed.rows.map((r) => r.external_id), ["3", "2", "1"]);
    assert.equal(parsed.rows[0]?.location, "https://substackcdn.com/image/cover3.jpg");
    assert.equal(parsed.rows[0]?.description, "Tercer episodio de hoy");
    assert.deepEqual(parsed.contentTypesByExternalId, { "3": "article", "2": "article", "1": "article" });
  });

  it("selects newly published and same-day posts using high-water mark instead of future date filter", () => {
    const { rows } = parseSubstackSourceRows(source, samplePosts);

    // Same-day or newer posts pass when latestImportedAt is an older episode (different timezone format).
    const newerAndLatest = selectSubstackSyncCandidates(rows, {
      minStartDate: "2026-12-21",
      latestImportedAt: "2026-12-14T09:00:00+01:00",
    });
    assert.deepEqual(newerAndLatest.map((r) => r.external_id), ["3", "2"]);

    // First-ever sync with minStartDate imports only the newest 1 post.
    const firstSync = selectSubstackSyncCandidates(rows, {
      minStartDate: "2026-12-21",
      latestImportedAt: null,
    });
    assert.deepEqual(firstSync.map((r) => r.external_id), ["3"]);

    // Invalid latestImportedAt falls back safely to newest 1 post.
    const invalidWatermark = selectSubstackSyncCandidates(rows, {
      minStartDate: "2026-12-21",
      latestImportedAt: "not-a-date",
    });
    assert.deepEqual(invalidWatermark.map((r) => r.external_id), ["3"]);

    // Unfiltered mode returns all parsed posts.
    const unfiltered = selectSubstackSyncCandidates(rows, {});
    assert.deepEqual(unfiltered.map((r) => r.external_id), ["3", "2", "1"]);
  });
});
