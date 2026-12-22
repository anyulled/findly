import { filterUpcomingEvents } from "./feed-fetch";
import { IcalParseError } from "./luma-ical";
import type { ImportedLumaEvent } from "./luma-drafts";
import { lumaSyncStrategy } from "./luma-sync";
import { meetupSyncStrategy } from "./meetup-sync";
import { substackSyncStrategy } from "./substack-sync";
import { logger } from "./logger";

export type SyncSource = { id: string; ownerId: string; name: string; feedUrl: string };

export type PersistableEvent = {
  owner_id: string;
  source_id: string;
  external_id: string;
  title: string;
  starts_at: string;
  timezone: "Europe/Madrid";
  location: string;
  description: string;
  event_url: string | null;
  detected_language: "en" | "es" | "ca";
};

export type ParsedSourceRows = {
  rows: PersistableEvent[];
  skippedEvents: number;
  contentTypesByExternalId?: Record<string, "podcast" | "article">;
};

export type SyncCandidateContext = {
  minStartDate?: string;
  latestImportedAt?: string | null;
};

export type FeedFetcher = (url: string) => Promise<string>;
export type DraftGenerator = (source: SyncSource, event: ImportedLumaEvent) => Promise<number>;

export type SyncOptions = {
  fetchFeed?: FeedFetcher;
  generateDrafts?: DraftGenerator;
  minStartDate?: string;
  strategies?: readonly SourceSyncStrategy[];
};

export type SyncResult = {
  sources: number;
  feedsSucceeded: number;
  feedsFailed: number;
  eventsInserted: number;
  draftsCreated: number;
  draftEventsSkipped: number;
  draftEventsFailed: number;
  issues: Array<{
    sourceId: string;
    eventId?: string;
    code: "feed_unavailable" | "invalid_calendar" | "database_error" | "draft_generation_failed";
    skippedEvents?: number;
  }>;
};

export type SyncRepository = {
  listEnabledSources(): Promise<SyncSource[]>;
  upsertEvents(events: PersistableEvent[]): Promise<{ inserted: ImportedLumaEvent[]; available: ImportedLumaEvent[] }>;
  getLatestImportedAt?(ownerId: string, sourceId: string): Promise<string | null>;
  listEventsWithoutDrafts?(ownerId: string, sourceId: string): Promise<ImportedLumaEvent[]>;
};

export interface SourceSyncStrategy {
  readonly id: "luma" | "meetup" | "substack";
  readonly isEventSource: boolean;
  matches(source: SyncSource): boolean;
  fetchFeed(source: SyncSource, fetchRaw?: FeedFetcher): Promise<string>;
  parseRows(source: SyncSource, rawContent: string): ParsedSourceRows;
  selectCandidates(rows: readonly PersistableEvent[], context: SyncCandidateContext): PersistableEvent[];
}

export const DEFAULT_SYNC_STRATEGIES: readonly SourceSyncStrategy[] = [
  substackSyncStrategy,
  meetupSyncStrategy,
  lumaSyncStrategy,
];

export { filterUpcomingEvents };

/** Resolves the matching sync strategy for a configured source. */
export function resolveSourceSyncStrategy(
  source: SyncSource,
  strategies: readonly SourceSyncStrategy[] = DEFAULT_SYNC_STRATEGIES,
): SourceSyncStrategy {
  return strategies.find((strategy) => strategy.matches(source)) ?? lumaSyncStrategy;
}

async function fetchAndParseSource(
  source: SyncSource,
  strategy: SourceSyncStrategy,
  fetchFeed: FeedFetcher | undefined,
  result: SyncResult,
): Promise<ParsedSourceRows | null> {
  try {
    const raw = await strategy.fetchFeed(source, fetchFeed);
    const parsed = strategy.parseRows(source, raw);
    result.feedsSucceeded += 1;
    if (parsed.skippedEvents) {
      result.issues.push({ sourceId: source.id, code: "invalid_calendar", skippedEvents: parsed.skippedEvents });
    }
    return parsed;
  } catch (error) {
    logger.warn("Failed to fetch or parse feed for source", { sourceId: source.id, feedUrl: source.feedUrl }, error);
    result.feedsFailed += 1;
    result.issues.push({
      sourceId: source.id,
      code: error instanceof IcalParseError ? "invalid_calendar" : "feed_unavailable",
    });
    return null;
  }
}

async function loadLatestImportedAt(
  source: SyncSource,
  strategy: SourceSyncStrategy,
  repository: SyncRepository,
  result: SyncResult,
): Promise<{ ok: true; value: string | null } | { ok: false }> {
  if (strategy.isEventSource || !repository.getLatestImportedAt) {
    return { ok: true, value: null };
  }
  try {
    const value = await repository.getLatestImportedAt(source.ownerId, source.id);
    return { ok: true, value };
  } catch (error) {
    logger.error("Failed to load latest imported timestamp for source", { sourceId: source.id }, error);
    result.issues.push({ sourceId: source.id, code: "database_error" });
    return { ok: false };
  }
}

async function loadEventsWithoutDrafts(
  source: SyncSource,
  strategy: SourceSyncStrategy,
  repository: SyncRepository,
  result: SyncResult,
): Promise<{ ok: true; events: ImportedLumaEvent[] } | { ok: false }> {
  if (strategy.isEventSource || !repository.listEventsWithoutDrafts) {
    return { ok: true, events: [] };
  }
  try {
    const events = await repository.listEventsWithoutDrafts(source.ownerId, source.id);
    return { ok: true, events };
  } catch (error) {
    logger.error("Failed to load source events missing drafts", { sourceId: source.id }, error);
    result.issues.push({ sourceId: source.id, code: "database_error" });
    return { ok: false };
  }
}

function mergeDraftRecoveryEvents(
  persisted: { inserted: ImportedLumaEvent[]; available: ImportedLumaEvent[] },
  missingDraftEvents: readonly ImportedLumaEvent[],
): { inserted: ImportedLumaEvent[]; available: ImportedLumaEvent[] } {
  const seenIds = new Set(persisted.available.map((event) => event.id));
  const missing = missingDraftEvents.filter((event) => !seenIds.has(event.id));
  return {
    inserted: persisted.inserted,
    available: [...persisted.available, ...missing],
  };
}

function attachParsedContentTypes(
  events: ImportedLumaEvent[],
  contentTypesByExternalId?: Record<string, "podcast" | "article">,
): ImportedLumaEvent[] {
  if (!contentTypesByExternalId) return events;
  return events.map((event) => {
    const contentType = event.external_id ? contentTypesByExternalId[event.external_id] : undefined;
    return contentType ? { ...event, contentType } : event;
  });
}

async function persistSourceCandidates(
  source: SyncSource,
  rows: PersistableEvent[],
  repository: SyncRepository,
  result: SyncResult,
): Promise<{ inserted: ImportedLumaEvent[]; available: ImportedLumaEvent[] } | null> {
  try {
    const persisted = await repository.upsertEvents(rows);
    result.eventsInserted += persisted.inserted.length;
    return persisted;
  } catch (error) {
    logger.error("Failed to persist imported events for source", { sourceId: source.id, count: rows.length }, error);
    result.issues.push({ sourceId: source.id, code: "database_error" });
    return null;
  }
}

async function generateDraftsForPersistedEvents(
  source: SyncSource,
  persisted: { inserted: ImportedLumaEvent[]; available: ImportedLumaEvent[] },
  generateDrafts: DraftGenerator | undefined,
  result: SyncResult,
): Promise<void> {
  const newlyInsertedIds = new Set(persisted.inserted.map((event) => event.id));
  for (const event of persisted.available) {
    if (!generateDrafts) {
      if (newlyInsertedIds.has(event.id)) result.draftEventsSkipped += 1;
      continue;
    }
    try {
      result.draftsCreated += await generateDrafts(source, event);
    } catch (error) {
      logger.warn("Failed to generate drafts for event during sync", { sourceId: source.id, eventId: event.id }, error);
      result.draftEventsFailed += 1;
      result.issues.push({ sourceId: source.id, eventId: event.id, code: "draft_generation_failed" });
    }
  }
}

/** Template Method skeleton executing fetch -> parse -> select -> persist -> draft generation. */
async function syncSingleSource(
  source: SyncSource,
  strategy: SourceSyncStrategy,
  repository: SyncRepository,
  result: SyncResult,
  options?: SyncOptions,
): Promise<void> {
  const parsed = await fetchAndParseSource(source, strategy, options?.fetchFeed, result);
  if (!parsed) return;

  const latest = await loadLatestImportedAt(source, strategy, repository, result);
  if (!latest.ok) return;

  const missing = await loadEventsWithoutDrafts(source, strategy, repository, result);
  if (!missing.ok) return;

  const rows = strategy.selectCandidates(parsed.rows, {
    minStartDate: options?.minStartDate,
    latestImportedAt: latest.value,
  });

  const persisted = rows.length
    ? await persistSourceCandidates(source, rows, repository, result)
    : { inserted: [], available: [] };
  if (!persisted) return;

  const merged = mergeDraftRecoveryEvents(persisted, missing.events);
  if (!merged.available.length) return;

  await generateDraftsForPersistedEvents(
    source,
    {
      inserted: merged.inserted,
      available: attachParsedContentTypes(merged.available, parsed.contentTypesByExternalId),
    },
    options?.generateDrafts,
    result,
  );
}

/** Orchestrates synchronization across all enabled sources using provider strategies. */
export async function syncSources(repository: SyncRepository, options?: SyncOptions): Promise<SyncResult> {
  const sources = await repository.listEnabledSources();
  const strategies = options?.strategies ?? DEFAULT_SYNC_STRATEGIES;
  const result: SyncResult = {
    sources: sources.length,
    feedsSucceeded: 0,
    feedsFailed: 0,
    eventsInserted: 0,
    draftsCreated: 0,
    draftEventsSkipped: 0,
    draftEventsFailed: 0,
    issues: [],
  };
  for (const source of sources) {
    const strategy = resolveSourceSyncStrategy(source, strategies);
    await syncSingleSource(source, strategy, repository, result, options);
  }
  return result;
}
