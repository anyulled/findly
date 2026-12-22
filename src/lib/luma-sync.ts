import { detectTitleLanguage } from "./language";
import { fetchPublicFeed, filterUpcomingEvents } from "./feed-fetch";
import { parseLumaIcal, type LumaCalendarEvent } from "./luma-ical";
import type { ParsedSourceRows, PersistableEvent, SourceSyncStrategy, SyncCandidateContext, SyncSource } from "./source-sync";

/** Fetches a public Luma iCal feed. */
export async function fetchLumaFeed(url: string): Promise<string> {
  return fetchPublicFeed(url);
}

/** Parses Luma iCal feed text into persistable event rows. */
export function parseLumaSourceRows(source: SyncSource, rawContent: string): ParsedSourceRows {
  const parsed = parseLumaIcal(rawContent);
  const rows = parsed.events.map((event: LumaCalendarEvent): PersistableEvent => ({
    owner_id: source.ownerId,
    source_id: source.id,
    external_id: event.uid,
    title: event.title,
    starts_at: event.startsAt,
    timezone: "Europe/Madrid",
    location: event.location,
    description: event.description,
    event_url: event.url,
    detected_language: detectTitleLanguage(event.title),
  }));
  return { rows, skippedEvents: parsed.issues.length };
}

/** Sync strategy for Luma iCal event calendars. */
export const lumaSyncStrategy: SourceSyncStrategy = {
  id: "luma",
  isEventSource: true,
  matches: () => true,
  fetchFeed: (source, fetchRaw = fetchLumaFeed) => fetchRaw(source.feedUrl),
  parseRows: parseLumaSourceRows,
  selectCandidates: (rows, context: SyncCandidateContext) =>
    context.minStartDate ? filterUpcomingEvents(rows, context.minStartDate) : [...rows],
};
