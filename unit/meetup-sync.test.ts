import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fetchMeetupFeed, meetupSyncStrategy, parseMeetupSourceRows } from "../src/lib/meetup-sync";
import type { SyncSource } from "../src/lib/source-sync";

const source: SyncSource = {
  id: "meetup-1",
  ownerId: "owner-1",
  name: "Barcelona JUG",
  feedUrl: "https://www.meetup.com/barcelonajug/",
};

const sampleRss = `<?xml version="1.0" encoding="utf-8"?>
  <rss version="2.0"><channel>
    <item>
      <title><![CDATA[⚡Lightning Talks: Java 27]]></title>
      <link>https://www.meetup.com/barcelonajug/events/317230196/</link>
      <guid>https://www.meetup.com/barcelonajug/events/317230196/</guid>
      <description><![CDATA[📅 **Jueves, 19 de noviembre de 2026**\n🏢 **Skyscanner**\n📍 Gran Via de les Corts Catalanes, 764, Barcelona.]]></description>
    </item>
    <item>
      <title><![CDATA[Sin fecha confirmada]]></title>
      <link>https://www.meetup.com/barcelonajug/events/999/</link>
      <guid>https://www.meetup.com/barcelonajug/events/999/</guid>
      <description><![CDATA[Descripción sin fecha.]]></description>
    </item>
  </channel></rss>`;

describe("meetup-sync strategy", () => {
  it("matches Meetup URLs and parses valid dated events while counting undated ones as skipped", () => {
    assert.equal(meetupSyncStrategy.id, "meetup");
    assert.equal(meetupSyncStrategy.isEventSource, true);
    assert.equal(meetupSyncStrategy.matches(source), true);
    assert.equal(meetupSyncStrategy.matches({ ...source, feedUrl: "https://lu.ma/bcn" }), false);

    const parsed = parseMeetupSourceRows(source, sampleRss);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.skippedEvents, 1);
    assert.equal(parsed.rows[0]?.external_id, "event_317230196@meetup.com");
    assert.equal(parsed.rows[0]?.starts_at, "2026-11-19T17:30:00.000Z");
  });

  it("packs coverImage into location when present in enriched JSON", () => {
    const jsonPayload = JSON.stringify([
      {
        uid: "event_1@meetup.com",
        title: "Meetup con portada",
        description: "Detalle",
        url: "https://www.meetup.com/barcelonajug/events/1/",
        startsAt: "2026-12-28T18:00:00.000Z",
        location: "Skyscanner, Barcelona",
        coverImage: "https://secure-content.meetupstatic.com/cover.jpg",
      },
    ]);
    const parsed = parseMeetupSourceRows(source, jsonPayload);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0]?.location, "Skyscanner, Barcelona\nhttps://secure-content.meetupstatic.com/cover.jpg");
  });

  it("filters future Meetup candidates when minStartDate is passed", () => {
    const { rows } = parseMeetupSourceRows(source, sampleRss);
    assert.equal(meetupSyncStrategy.selectCandidates(rows, { minStartDate: "2026-11-19" }).length, 0);
    assert.equal(meetupSyncStrategy.selectCandidates(rows, { minStartDate: "2026-11-18" }).length, 1);
    assert.equal(meetupSyncStrategy.selectCandidates(rows, {}).length, 1);
  });

  it("normalizes and enriches RSS feeds or passes through VCALENDAR via fetchMeetupFeed", async () => {
    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    try {
      globalThis.fetch = async (input) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.endsWith("/events/rss/")) return new Response(sampleRss, { status: 200 });
        if (url.endsWith("/events/ical/")) return new Response("BEGIN:VCALENDAR\nVERSION:2.0\nEND:VCALENDAR", { status: 200 });
        return new Response("<html></html>", { status: 200 });
      };

      const enrichedJson = await fetchMeetupFeed(source.feedUrl);
      assert.equal(requestedUrls[0], "https://www.meetup.com/barcelonajug/events/rss/");
      const items = JSON.parse(enrichedJson) as Array<{ uid: string }>;
      assert.equal(items.length, 1);
      assert.equal(items[0]?.uid, "event_317230196@meetup.com");

      const icalBody = "BEGIN:VCALENDAR\nVERSION:2.0\nEND:VCALENDAR";
      globalThis.fetch = async () => new Response(icalBody, { status: 200 });
      assert.equal(await meetupSyncStrategy.fetchFeed(source), icalBody);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
