import { detectTitleLanguage } from "./language";
import { fetchPublicFeedWithUrl, filterUpcomingEvents } from "./feed-fetch";
import { enrichMeetupRssItems, isMeetupUrl, normalizeMeetupRssUrl, parseMeetupFeed, parseMeetupRssFeed } from "./meetup";
import { packLocationAndImage } from "./substack";
import type { ParsedSourceRows, PersistableEvent, SourceSyncStrategy, SyncCandidateContext, SyncSource } from "./source-sync";

/** Fetches and enriches a Meetup RSS (or iCal) feed. */
export async function fetchMeetupFeed(url: string): Promise<string> {
  const { targetUrl, rawBody } = await fetchPublicFeedWithUrl(
    url,
    (parsed) => new URL(normalizeMeetupRssUrl(parsed.toString())),
  );
  if (/^BEGIN:VCALENDAR/iu.test(rawBody.trim())) {
    return rawBody;
  }
  const items = parseMeetupRssFeed(rawBody, targetUrl.toString());
  const enriched = await enrichMeetupRssItems(items, targetUrl.toString());
  return JSON.stringify(enriched.filter((item) => Boolean(item.startsAt)));
}

/** Parses Meetup feed payloads into persistable event rows. */
export function parseMeetupSourceRows(source: SyncSource, rawContent: string): ParsedSourceRows {
  const items = parseMeetupFeed(rawContent, source.feedUrl);
  const validItems = items.filter((item): item is typeof item & { startsAt: string } => Boolean(item.startsAt));
  const rows = validItems.map((item): PersistableEvent => ({
    owner_id: source.ownerId,
    source_id: source.id,
    external_id: item.uid,
    title: item.title,
    starts_at: item.startsAt,
    timezone: "Europe/Madrid",
    location: packLocationAndImage(item.location, item.coverImage),
    description: item.description,
    event_url: item.url,
    detected_language: detectTitleLanguage(item.title),
  }));
  return { rows, skippedEvents: items.length - validItems.length };
}

/** Sync strategy for Meetup event groups. */
export const meetupSyncStrategy: SourceSyncStrategy = {
  id: "meetup",
  isEventSource: true,
  matches: (source) => isMeetupUrl(source.feedUrl),
  fetchFeed: (source, fetchRaw = fetchMeetupFeed) => fetchRaw(source.feedUrl),
  parseRows: parseMeetupSourceRows,
  selectCandidates: (rows, context: SyncCandidateContext) =>
    context.minStartDate ? filterUpcomingEvents(rows, context.minStartDate) : [...rows],
};
