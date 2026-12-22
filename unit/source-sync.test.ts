import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { isAuthorizedCronRequest, isCronSyncRequest } from "../src/lib/cron-auth";
import { resolveSourceSyncStrategy, syncSources, type PersistableEvent, type SyncRepository } from "../src/lib/source-sync";
import type { ImportedLumaEvent } from "../src/lib/luma-drafts";

const fixture = readFileSync(new URL("./fixtures/luma-sample.ics", import.meta.url), "utf8");

describe("source-sync template method orchestrator", () => {
  it("keeps cron bearer auth and route scoping intact", () => {
    assert.equal(isAuthorizedCronRequest(new Request("https://example.test", { headers: { authorization: "Bearer secret" } }), "secret"), true);
    assert.equal(isAuthorizedCronRequest(new Request("https://example.test", { headers: { authorization: "Bearer wrong" } }), "secret"), false);
    assert.equal(isAuthorizedCronRequest(new Request("https://example.test"), "secret"), false);
    assert.equal(isCronSyncRequest("POST", "/api/cron/sync"), true);
    assert.equal(isCronSyncRequest("GET", "/api/cron/sync"), false);
    assert.equal(isCronSyncRequest("POST", "/api/cron/sync/other"), false);
  });

  it("resolves the right strategy per source URL", () => {
    assert.equal(resolveSourceSyncStrategy({ id: "1", ownerId: "o", name: "Sub", feedUrl: "https://x.substack.com/feed" }).id, "substack");
    assert.equal(resolveSourceSyncStrategy({ id: "2", ownerId: "o", name: "Meetup", feedUrl: "https://www.meetup.com/bcn/events/rss/" }).id, "meetup");
    assert.equal(resolveSourceSyncStrategy({ id: "3", ownerId: "o", name: "Luma", feedUrl: "https://lu.ma/bcn" }).id, "luma");
  });

  it("repeated sync inserts only new events and does not overwrite stored data", async () => {
    const stored = new Map<string, ImportedLumaEvent>();
    let feedReads = 0;
    const generatedEvents: string[] = [];
    const repository: SyncRepository = {
      async listEnabledSources() {
        return [{ id: "source-1", ownerId: "owner-1", name: "Luma", feedUrl: "https://example.test/feed.ics" }];
      },
      async upsertEvents(events) {
        const inserted: ImportedLumaEvent[] = [];
        for (const event of events) {
          const key = `${event.owner_id}:${event.source_id}:${event.external_id}`;
          if (!stored.has(key)) {
            const imported = { ...event, id: `event-${event.external_id}` };
            stored.set(key, imported);
            inserted.push(imported);
          }
        }
        const available = events.flatMap((event) => {
          const key = `${event.owner_id}:${event.source_id}:${event.external_id}`;
          const persisted = stored.get(key);
          return persisted ? [persisted] : [];
        });
        return { inserted, available };
      },
    };
    const fetchFeed = async () => { feedReads += 1; return fixture; };
    const generatedReminders = new Set<string>();
    const generateDrafts = async (_source: { id: string }, event: ImportedLumaEvent) => {
      if (generatedReminders.has(event.id)) return 0;
      generatedReminders.add(event.id);
      generatedEvents.push(event.id);
      return 2;
    };

    const first = await syncSources(repository, { fetchFeed, generateDrafts });
    const original = [...stored.values()][0];
    const second = await syncSources(repository, { fetchFeed, generateDrafts });

    assert.equal(first.eventsInserted, 3);
    assert.equal(first.draftsCreated, 6);
    assert.equal(second.eventsInserted, 0);
    assert.equal(second.draftsCreated, 0);
    assert.equal(stored.size, 3);
    assert.equal(stored.values().next().value, original);
    assert.equal(generatedEvents.length, 3);
    assert.equal(feedReads, 2);
  });

  it("isolates failed feeds and malformed iCalendar payloads", async () => {
    const inserted: PersistableEvent[] = [];
    const repository: SyncRepository = {
      async listEnabledSources() {
        return [
          { id: "bad", ownerId: "owner-1", name: "Bad", feedUrl: "https://example.test/bad.ics" },
          { id: "bad-cal", ownerId: "owner-1", name: "BadCal", feedUrl: "https://example.test/badcal.ics" },
          { id: "good", ownerId: "owner-1", name: "Good", feedUrl: "https://example.test/good.ics" },
        ];
      },
      async upsertEvents(events) {
        inserted.push(...events);
        const available = events.map((event) => ({ ...event, id: `event-${event.external_id}` }));
        return { inserted: available, available };
      },
    };
    const result = await syncSources(repository, {
      fetchFeed: async (url) => {
        if (url.endsWith("bad.ics")) throw new Error("network failure");
        if (url.endsWith("badcal.ics")) return "not an ical";
        return fixture.replace("SUMMARY:AI Builders\\, Madrid", "SUMMARY:");
      },
    });
    assert.equal(result.sources, 3);
    assert.equal(result.feedsFailed, 2);
    assert.equal(result.feedsSucceeded, 1);
    assert.equal(result.eventsInserted, 2);
    assert.equal(result.draftEventsSkipped, 2);
    assert.deepEqual(result.issues, [
      { sourceId: "bad", code: "feed_unavailable" },
      { sourceId: "bad-cal", code: "invalid_calendar" },
      { sourceId: "good", code: "invalid_calendar", skippedEvents: 1 },
    ]);
  });

  it("isolates database errors on latest-timestamp lookup, upsert, and draft generation", async () => {
    const repository: SyncRepository = {
      async listEnabledSources() {
        return [
          { id: "sub-err", ownerId: "owner-1", name: "SubErr", feedUrl: "https://a.substack.com/feed" },
          { id: "db-err", ownerId: "owner-1", name: "DbErr", feedUrl: "https://example.test/a.ics" },
          { id: "draft-err", ownerId: "owner-1", name: "DraftErr", feedUrl: "https://example.test/b.ics" },
        ];
      },
      async getLatestImportedAt() {
        throw new Error("watermark read failed");
      },
      async upsertEvents(events) {
        if (events[0]?.source_id === "db-err") throw new Error("upsert failed");
        const available = events.map((event) => ({ ...event, id: `event-${event.external_id}` }));
        return { inserted: available, available };
      },
    };

    let calls = 0;
    const result = await syncSources(repository, {
      fetchFeed: async (url) => {
        if (url.includes("substack")) {
          return JSON.stringify([{ id: 1, title: "Post", body_html: "<p>Body</p>", post_date: "2026-12-21T08:00:00Z" }]);
        }
        return fixture;
      },
      generateDrafts: async () => {
        calls += 1;
        if (calls === 1) throw new Error("draft failed");
        return 1;
      },
    });

    assert.equal(result.feedsSucceeded, 3);
    assert.equal(result.eventsInserted, 3);
    assert.equal(result.draftEventsFailed, 1);
    assert.equal(result.draftsCreated, 2);
    assert.deepEqual(result.issues, [
      { sourceId: "sub-err", code: "database_error" },
      { sourceId: "db-err", code: "database_error" },
      { sourceId: "draft-err", eventId: "event-utc-event@example.test", code: "draft_generation_failed" },
    ]);
  });

  it("syncs Substack posts published today while filtering past Luma and Meetup events", async () => {
    const inserted: PersistableEvent[] = [];
    const stored = new Map<string, string>();
    const repository: SyncRepository = {
      async listEnabledSources() {
        return [
          { id: "sub-1", ownerId: "owner-1", name: "Podcast", feedUrl: "https://etsideusnondaretur.substack.com/feed" },
          { id: "meetup-1", ownerId: "owner-1", name: "JUG", feedUrl: "https://www.meetup.com/barcelonajug/events/rss/" },
          { id: "luma-1", ownerId: "owner-1", name: "Luma", feedUrl: "https://lu.ma/calendar.ics" },
        ];
      },
      async getLatestImportedAt(_ownerId, sourceId) {
        return stored.get(sourceId) ?? "2026-12-14T08:00:00.000Z";
      },
      async upsertEvents(events) {
        inserted.push(...events);
        const available = events.map((event) => ({ ...event, id: `event-${event.external_id}` }));
        return { inserted: available, available };
      },
    };

    const substackPayload = JSON.stringify([
      {
        id: 230265356,
        type: "podcast",
        title: "El grito trágico de Unamuno",
        description: "Corto",
        body_html: "<p>Desarrollo completo sobre Unamuno, Heidegger y Sartre.</p>",
        canonical_url: "https://etsideusnondaretur.substack.com/p/unamuno",
        post_date: "2026-12-22T08:00:00.000Z",
      },
      {
        id: 192356480,
        title: "Episodio antiguo",
        body_html: "<p>Anterior</p>",
        post_date: "2026-12-01T08:00:00.000Z",
      },
    ]);
    const meetupJson = JSON.stringify([
      {
        uid: "event_1@meetup.com",
        title: "Java 27",
        description: "Meetup pasado",
        url: "https://www.meetup.com/barcelonajug/events/1/",
        startsAt: "2026-12-20T18:00:00.000Z",
        location: "Barcelona",
        coverImage: null,
      },
    ]);

    const receivedContentTypes: Array<string | undefined> = [];
    const result = await syncSources(repository, {
      minStartDate: "2026-12-22",
      fetchFeed: async (url) => {
        if (url.includes("substack")) return substackPayload;
        if (url.includes("meetup")) return meetupJson;
        return fixture;
      },
      generateDrafts: async (_source, event) => {
        receivedContentTypes.push(event.contentType);
        return 2;
      },
    });

    assert.equal(result.sources, 3);
    assert.equal(result.feedsSucceeded, 3);
    assert.equal(result.eventsInserted, 1);
    assert.equal(result.draftsCreated, 2);
    assert.deepEqual(receivedContentTypes, ["podcast"]);
    assert.equal(inserted[0]?.source_id, "sub-1");
    assert.equal(inserted[0]?.external_id, "230265356");
    assert.equal(inserted[0]?.description, "Desarrollo completo sobre Unamuno, Heidegger y Sartre.");
  });

  it("recovers previously imported Substack events missing drafts and isolates recovery read errors", async () => {
    const retriedEvents: ImportedLumaEvent[] = [];
    const missingPostA: ImportedLumaEvent = {
      id: "event-a",
      owner_id: "owner-1",
      source_id: "sub-ok",
      external_id: "100",
      title: "Finitud",
      starts_at: "2026-12-20T08:00:00.000Z",
      location: "",
      description: "Ideas de Unamuno.",
      event_url: "https://etsideusnondaretur.substack.com/p/finitud",
      detected_language: "es",
    };

    const repository: SyncRepository = {
      async listEnabledSources() {
        return [
          { id: "sub-ok", ownerId: "owner-1", name: "SubOK", feedUrl: "https://etsideusnondaretur.substack.com/feed" },
          { id: "sub-err", ownerId: "owner-1", name: "SubErr", feedUrl: "https://err.substack.com/feed" },
        ];
      },
      async getLatestImportedAt() {
        return "2026-12-21T08:00:00.000Z";
      },
      async listEventsWithoutDrafts(_ownerId, sourceId) {
        if (sourceId === "sub-err") throw new Error("missing-drafts lookup failed");
        return [missingPostA];
      },
      async upsertEvents(events) {
        const available = events.map((event) => ({ ...event, id: `event-${event.external_id}` }));
        return { inserted: available, available };
      },
    };

    const feedPayload = JSON.stringify([
      {
        id: 101,
        type: "podcast",
        title: "Más nuevo",
        body_html: "<p>Ya tiene borradores.</p>",
        post_date: "2026-12-21T08:00:00.000Z",
      },
      {
        id: 100,
        type: "podcast",
        title: "Finitud",
        body_html: "<p>Ideas de Unamuno.</p>",
        post_date: "2026-12-20T08:00:00.000Z",
      },
    ]);

    const result = await syncSources(repository, {
      minStartDate: "2026-12-22",
      fetchFeed: async () => feedPayload,
      generateDrafts: async (_source, event) => {
        retriedEvents.push(event);
        return 1;
      },
    });

    assert.equal(result.eventsInserted, 1);
    assert.equal(result.draftsCreated, 2);
    assert.equal(retriedEvents.some((event) => event.id === "event-a" && event.contentType === "podcast"), true);
    assert.deepEqual(result.issues, [{ sourceId: "sub-err", code: "database_error" }]);
  });
});
