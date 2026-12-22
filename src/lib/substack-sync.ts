import { detectTitleLanguage } from "./language";
import { fetchPublicFeed } from "./feed-fetch";
import {
  isSubstackUrl,
  normalizeSubstackPostsApiUrl,
  packLocationAndImage,
  parseSubstackFeed,
  sortSubstackPostsReverseChronological,
} from "./substack";
import type { ParsedSourceRows, PersistableEvent, SourceSyncStrategy, SyncCandidateContext, SyncSource } from "./source-sync";

export const MAX_SUBSTACK_SYNC_ITEMS = 5;

function normalizeSubstackFeedTarget(parsed: URL): URL {
  if (/\/feed\/?$/iu.test(parsed.pathname)) {
    return new URL(normalizeSubstackPostsApiUrl(parsed.toString()));
  }
  return parsed;
}

/** Fetches a Substack feed, normalizing `/feed` URLs to `/api/v1/posts`. */
export async function fetchSubstackFeed(url: string): Promise<string> {
  return fetchPublicFeed(url, normalizeSubstackFeedTarget);
}

/** Parses Substack feed payloads into reverse-chronological persistable items. */
export function parseSubstackSourceRows(source: SyncSource, rawContent: string): ParsedSourceRows {
  const items = sortSubstackPostsReverseChronological(parseSubstackFeed(rawContent, source.feedUrl))
    .slice(0, MAX_SUBSTACK_SYNC_ITEMS);
  const contentTypesByExternalId: Record<string, "podcast" | "article"> = {};
  const rows = items.map((item): PersistableEvent => {
    if (item.contentType) {
      contentTypesByExternalId[item.uid] = item.contentType;
    }
    return {
      owner_id: source.ownerId,
      source_id: source.id,
      external_id: item.uid,
      title: item.title,
      starts_at: item.publishedAt,
      timezone: "Europe/Madrid",
      location: packLocationAndImage("", item.coverImage),
      description: item.description,
      event_url: item.url,
      detected_language: detectTitleLanguage(item.title),
    };
  });
  return { rows, skippedEvents: 0, contentTypesByExternalId };
}

/**
 * Selects Substack posts for automatic sync using the source's high-water mark
 * instead of future-event filtering.
 */
export function selectSubstackSyncCandidates(
  rows: readonly PersistableEvent[],
  context: SyncCandidateContext,
): PersistableEvent[] {
  if (!context.minStartDate) return [...rows];
  const latestMs = context.latestImportedAt ? Date.parse(context.latestImportedAt) : Number.NaN;
  if (!Number.isFinite(latestMs)) {
    return rows.slice(0, 1);
  }
  return rows.filter((row) => {
    const rowMs = Date.parse(row.starts_at);
    return Number.isFinite(rowMs) && rowMs >= latestMs;
  });
}

/** Sync strategy for Substack publications and podcasts. */
export const substackSyncStrategy: SourceSyncStrategy = {
  id: "substack",
  isEventSource: false,
  matches: (source) => isSubstackUrl(source.feedUrl),
  fetchFeed: (source, fetchRaw = fetchSubstackFeed) => fetchRaw(source.feedUrl),
  parseRows: parseSubstackSourceRows,
  selectCandidates: selectSubstackSyncCandidates,
};
