import { detectTitleLanguage, type PostLanguage } from "./language";
import { formatMadridDateTime } from "./madrid-time";
import type { SocialNetwork } from "./social-validation";
import { logger } from "./logger";
import { BufferDirectoryBatch, resolveBufferDestination, type BufferAccountScope, type BufferChannelIdentity, type BufferPostingScheduleDay } from "./buffer-directory";
import { readBufferQueue, type BufferQueuePost } from "./buffer-queue";

export { mapServiceToNetwork } from "./buffer-directory";

export interface BufferScheduledPostItem {
  id: string;
  bufferPostId: string;
  accountName: string;
  accountId: string;
  network: SocialNetwork;
  text: string;
  dueAt: string;
}

export interface BufferDiscoveredChannel {
  network: SocialNetwork;
  channelId: string;
  channelName: string;
}

export interface BufferAccountSyncResult {
  posts: BufferScheduledPostItem[];
  channels: BufferDiscoveredChannel[];
}

export interface BufferSyncAccount {
  id: string;
  name: string;
  apiKey: string | null;
  ownerScope?: BufferAccountScope;
}

export interface BufferPostView {
  id: string;
  eventId: string;
  date: string;
  time: string;
  account: string;
  accountId: string;
  network: SocialNetwork;
  text: string;
  status: "scheduled";
  bufferPostId: string;
  language: PostLanguage;
}

export interface BufferSlot {
  date: string;
  time: string;
}

const WEEKDAY_CODES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

function findFirstFreeTime(
  times: string[],
  date: string,
  isToday: boolean,
  nowTime: string,
  occupiedSlots: Set<string>,
): string | null {
  for (const rawTime of times) {
    const time = rawTime.slice(0, 5);
    if (isToday && time <= nowTime) continue;
    const key = `${date}T${time}`;
    if (!occupiedSlots.has(key)) {
      occupiedSlots.add(key);
      return time;
    }
  }
  return null;
}

export function computeNextSlotFromSchedule(
  network: SocialNetwork,
  schedule: BufferPostingScheduleDay[] | undefined,
  occupiedSlots: Set<string>,
  now: Date = new Date(),
): BufferSlot {
  const defaultTime = network === "X" ? "14:14" : "13:14";
  const nowMadrid = formatMadridDateTime(now);
  const [startYear, startMonth, startDay] = nowMadrid.date.split("-").map(Number);

  for (let offset = 0; offset <= 30; offset += 1) {
    const candidate = new Date(Date.UTC(startYear, startMonth - 1, startDay + offset, 12, 0, 0));
    const date = candidate.toISOString().slice(0, 10);
    const dayCode = WEEKDAY_CODES[candidate.getUTCDay()];
    const dayEntry = schedule && schedule.length > 0
      ? schedule.find((item) => item.day.toLowerCase().slice(0, 3) === dayCode)
      : { day: dayCode, times: [defaultTime], paused: false };
    if (!dayEntry || dayEntry.paused || dayEntry.times.length === 0) continue;

    const freeTime = findFirstFreeTime(dayEntry.times, date, offset === 0, nowMadrid.time, occupiedSlots);
    if (freeTime) return { date, time: freeTime };
  }

  const fallback = new Date(Date.UTC(startYear, startMonth - 1, startDay + 1, 12, 0, 0)).toISOString().slice(0, 10);
  return { date: fallback, time: defaultTime };
}

interface ResolvedCalendarChannel {
  identity: BufferChannelIdentity;
  postingSchedule: BufferPostingScheduleDay[];
}

const NETWORKS = ["LinkedIn", "X", "Bluesky"] as const;

async function resolveCalendarChannels(apiKey: string, scope: BufferAccountScope, batch: BufferDirectoryBatch) {
  const directory = await batch.read(apiKey);
  return (scope.networks ?? NETWORKS).flatMap((network) => {
    const destination = resolveBufferDestination(directory, scope, network);
    const resolved = destination.status === "resolved" && destination.channel
      ? directory.byId.get(destination.channel.id)
      : undefined;
    return resolved ? [resolved] : [];
  });
}

async function readScheduledChannels(
  apiKey: string,
  channels: ResolvedCalendarChannel[],
  fetchImpl: typeof fetch,
) {
  const byOrg = new Map<string, string[]>();
  for (const { identity } of channels) {
    const ids = byOrg.get(identity.organizationId) ?? [];
    ids.push(identity.id);
    byOrg.set(identity.organizationId, ids);
  }
  return (await Promise.all([...byOrg].map(([organizationId, channelIds]) =>
    readBufferQueue(apiKey, organizationId, { channelIds, status: ["scheduled"] }, fetchImpl)
  ))).flat();
}

function scheduledItem(
  post: BufferQueuePost,
  accountName: string,
  accountId: string,
  channels: Map<string, SocialNetwork>,
): BufferScheduledPostItem[] {
  const network = channels.get(post.channelId);
  if (!post.dueAt || !network || post.status !== "scheduled") return [];
  return [{
    id: post.id,
    bufferPostId: post.id,
    text: post.text,
    dueAt: post.dueAt,
    network,
    accountName,
    accountId,
  }];
}

export async function fetchScheduledPostsForAccount(
  apiKey: string,
  accountName: string,
  accountId: string,
  fetchImpl: typeof fetch = fetch,
  scope: BufferAccountScope = { id: accountId, name: accountName, mappings: [] },
  batch = new BufferDirectoryBatch(fetchImpl),
): Promise<BufferAccountSyncResult> {
  if (!apiKey?.trim()) return { posts: [], channels: [] };
  const resolved = await resolveCalendarChannels(apiKey, scope, batch);
  const items = await readScheduledChannels(apiKey, resolved, fetchImpl);
  const networkById = new Map(resolved.map(({ identity }) => [identity.id, identity.network]));
  return {
    posts: items.flatMap((post) => scheduledItem(post, accountName, accountId, networkById)),
    channels: resolved.map(({ identity }) => ({
      network: identity.network, channelId: identity.id, channelName: identity.name,
    })),
  };
}

export async function syncBufferScheduledPosts(
  accounts: BufferSyncAccount[],
  events: Array<{ id: string; title: string }>,
  existingBufferPostIds: Set<string>,
  fetchImpl: typeof fetch = fetch,
): Promise<BufferPostView[]> {
  const resultPosts: BufferPostView[] = [];
  const batch = new BufferDirectoryBatch(fetchImpl);
  const syncedAccounts = await Promise.all(
    accounts.map(async (account) => {
      if (!account.apiKey?.trim()) return null;
      try {
        return await fetchScheduledPostsForAccount(
          account.apiKey,
          account.name,
          account.id,
          fetchImpl,
          account.ownerScope,
          batch,
        );
      } catch (error) {
        logger.warn("Failed to fetch scheduled posts for account during Buffer sync", { accountId: account.id, accountName: account.name }, error);
        return null;
      }
    }),
  );

  for (const syncResult of syncedAccounts) {
    if (!syncResult) continue;

    for (const p of syncResult.posts) {
      if (existingBufferPostIds.has(p.bufferPostId)) continue;
      existingBufferPostIds.add(p.bufferPostId);

      const scheduled = formatMadridDateTime(p.dueAt);
      const matchingEvent = events.find((e) =>
        e.title && p.text.toLowerCase().includes(e.title.toLowerCase()),
      );

      resultPosts.push({
        id: `buffer-${p.id}`,
        eventId: matchingEvent?.id ?? "",
        date: scheduled.date,
        time: scheduled.time,
        account: p.accountName,
        accountId: p.accountId,
        network: p.network,
        text: p.text,
        status: "scheduled",
        bufferPostId: p.bufferPostId,
        language: detectTitleLanguage(p.text),
      });
    }
  }

  return resultPosts;
}

async function loadBufferSchedulesAndOccupied(
  apiKey: string,
  fetchImpl: typeof fetch,
  occupiedByNetwork: Record<SocialNetwork, Set<string>>,
  schedulesByNetwork: Map<SocialNetwork, BufferPostingScheduleDay[]>,
  scope: BufferAccountScope,
): Promise<void> {
  try {
    const channels = await resolveCalendarChannels(apiKey, scope, new BufferDirectoryBatch(fetchImpl));
    const scheduled = await readScheduledChannels(apiKey, channels, fetchImpl);
    const networkById = new Map(channels.map(({ identity }) => [identity.id, identity.network]));
    for (const { identity, postingSchedule } of channels) {
      schedulesByNetwork.set(identity.network, postingSchedule);
    }
    for (const post of scheduled) {
      const network = networkById.get(post.channelId);
      if (!network || !post.dueAt) continue;
      const { date, time } = formatMadridDateTime(post.dueAt);
      occupiedByNetwork[network].add(`${date}T${time}`);
    }
  } catch {
    // Draft suggestions retain their standard times when Buffer cannot be read.
    logger.warn("Buffer queue unavailable for draft time suggestions", { accountId: scope.id });
  }
}

export async function fetchNextChannelSlotsForAccount(
  apiKey: string | null | undefined,
  networks: SocialNetwork[],
  existingOccupiedByNetwork: Partial<Record<SocialNetwork, Set<string>>> = {},
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
  scope: BufferAccountScope = { id: "", name: "", mappings: [] },
): Promise<Record<SocialNetwork, BufferSlot>> {
  const schedulesByNetwork = new Map<SocialNetwork, BufferPostingScheduleDay[]>();
  const occupiedByNetwork: Record<SocialNetwork, Set<string>> = {
    LinkedIn: new Set(existingOccupiedByNetwork.LinkedIn ?? []),
    X: new Set(existingOccupiedByNetwork.X ?? []),
    Bluesky: new Set(existingOccupiedByNetwork.Bluesky ?? []),
  };

  if (apiKey?.trim()) {
    await loadBufferSchedulesAndOccupied(apiKey.trim(), fetchImpl, occupiedByNetwork, schedulesByNetwork, scope);
  }

  const result = {} as Record<SocialNetwork, BufferSlot>;
  for (const network of networks) {
    result[network] = computeNextSlotFromSchedule(
      network,
      schedulesByNetwork.get(network),
      occupiedByNetwork[network],
      now,
    );
  }
  return result;
}
