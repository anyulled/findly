import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fetchPublicFeed, resolvePublicFeedUrl } from "../src/lib/feed-fetch";

const fixture = readFileSync(new URL("./fixtures/luma-sample.ics", import.meta.url), "utf8");

describe("feed-fetch", () => {
  it("rejects invalid, non-HTTPS, credentialed, and private feed URLs", async () => {
    await assert.rejects(fetchPublicFeed("not a URL"), /Invalid feed URL/);
    await assert.rejects(fetchPublicFeed("http://example.test/feed.ics"), /must use HTTPS/);
    await assert.rejects(fetchPublicFeed("https://user:secret@example.test/feed.ics"), /must use HTTPS/);
    for (const host of ["localhost", "api.localhost", "printer.local", "127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.1.1", "172.16.0.1"]) {
      await assert.rejects(fetchPublicFeed(`https://${host}/feed.ics`), /Private feed host/);
    }
  });

  it("applies custom URL normalization only after public HTTPS validation", () => {
    const normalized = resolvePublicFeedUrl(
      "https://example.substack.com/feed",
      (parsed) => new URL(`${parsed.origin}/api/v1/posts`),
    );
    assert.equal(normalized.toString(), "https://example.substack.com/api/v1/posts");
  });

  it("handles HTTP errors, size limits, stream failures, split UTF-8, and empty bodies", async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () => new Response("unavailable", { status: 503 });
      await assert.rejects(fetchPublicFeed("https://example.test/feed.ics"), /Feed request failed/);

      let declaredOversizeChunks = 0;
      let declaredOversizeCancelled = false;
      globalThis.fetch = async () => new Response(new ReadableStream<Uint8Array>({
        pull(controller) {
          declaredOversizeChunks += 1;
          controller.enqueue(new Uint8Array(1));
        },
        cancel() { declaredOversizeCancelled = true; },
      }, { highWaterMark: 0 }), { headers: { "content-length": "2000001" } });
      await assert.rejects(fetchPublicFeed("https://example.test/feed.ics"), /Feed is too large/);
      assert.equal(declaredOversizeChunks, 0);
      assert.equal(declaredOversizeCancelled, true);

      let chunksProduced = 0;
      let streamCancelled = false;
      globalThis.fetch = async () => new Response(new ReadableStream<Uint8Array>({
        pull(controller) {
          chunksProduced += 1;
          controller.enqueue(new Uint8Array(1_000_000));
          if (chunksProduced === 5) controller.close();
        },
        cancel() { streamCancelled = true; },
      }));
      await assert.rejects(fetchPublicFeed("https://example.test/feed.ics"), /Feed is too large/);
      assert.ok(chunksProduced <= 4);
      assert.equal(streamCancelled, true);

      globalThis.fetch = async () => new Response("x", { headers: { "content-length": "2000001" } });
      await assert.rejects(fetchPublicFeed("https://example.test/feed.ics"), /Feed is too large/);

      const readFailure = new Error("stream broke");
      globalThis.fetch = async () => new Response(new ReadableStream<Uint8Array>({
        pull(controller) { controller.error(readFailure); },
      }));
      await assert.rejects(fetchPublicFeed("https://example.test/feed.ics"), /stream broke/);

      const utf8 = new TextEncoder().encode("BEGIN:VCALENDAR\nSUMMARY:café\nEND:VCALENDAR");
      globalThis.fetch = async () => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          const split = utf8.indexOf(0xc3) + 1;
          controller.enqueue(utf8.slice(0, split));
          controller.enqueue(utf8.slice(split));
          controller.close();
        },
      }));
      assert.equal(await fetchPublicFeed("https://example.test/feed.ics"), "BEGIN:VCALENDAR\nSUMMARY:café\nEND:VCALENDAR");

      globalThis.fetch = async () => new Response(null, { status: 200 });
      assert.equal(await fetchPublicFeed("https://example.test/feed.ics"), "");

      globalThis.fetch = async () => new Response(fixture, { headers: { "content-length": String(Buffer.byteLength(fixture)) } });
      assert.equal(await fetchPublicFeed("https://example.test/feed.ics"), fixture);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
