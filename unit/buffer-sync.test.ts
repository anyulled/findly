import assert from "node:assert/strict";
import test from "node:test";
import { BufferDirectoryBatch } from "../src/lib/buffer-directory";
import { bufferChannel } from "./helpers/buffer-fixtures";
import {
  computeNextSlotFromSchedule,
  fetchNextChannelSlotsForAccount,
  fetchScheduledPostsForAccount,
  mapServiceToNetwork,
  syncBufferScheduledPosts,
  type BufferSyncAccount,
} from "../src/lib/buffer-sync";

test("mapServiceToNetwork maps known social network services", () => {
  assert.equal(mapServiceToNetwork("twitter"), "X");
  assert.equal(mapServiceToNetwork("Twitter"), "X");
  assert.equal(mapServiceToNetwork("x"), "X");
  assert.equal(mapServiceToNetwork("linkedin"), "LinkedIn");
  assert.equal(mapServiceToNetwork("LinkedIn"), "LinkedIn");
  assert.equal(mapServiceToNetwork("bluesky"), "Bluesky");
  assert.equal(mapServiceToNetwork("instagram"), null);
  assert.equal(mapServiceToNetwork("facebook"), null);
});

test("fetchScheduledPostsForAccount returns empty results when API key is missing or blank", async () => {
  const result1 = await fetchScheduledPostsForAccount("", "Personal", "acc-1");
  assert.deepEqual(result1, { posts: [], channels: [] });

  const result2 = await fetchScheduledPostsForAccount("   ", "Personal", "acc-1");
  assert.deepEqual(result2, { posts: [], channels: [] });
});

test("fetchScheduledPostsForAccount reports unavailable on network failure or HTTP errors", async () => {
  const mockFetchNetworkError: typeof fetch = async () => {
    throw new Error("Network offline");
  };
  await assert.rejects(fetchScheduledPostsForAccount("valid-key", "Personal", "acc-1", mockFetchNetworkError), /consultar todos/);

  const mockFetchHttp500: typeof fetch = async () => {
    return new Response("Internal Server Error", { status: 500 });
  };
  await assert.rejects(fetchScheduledPostsForAccount("valid-key", "Personal", "acc-1", mockFetchHttp500), /consultar todos/);
});

test("fetchScheduledPostsForAccount returns empty results when no organization is found", async () => {
  const mockFetchNoOrg: typeof fetch = async () => {
    return new Response(JSON.stringify({ data: { account: { organizations: [] } } }), { status: 200 });
  };
  const result = await fetchScheduledPostsForAccount("valid-key", "Personal", "acc-1", mockFetchNoOrg);
  assert.deepEqual(result, { posts: [], channels: [] });
});

test("fetchScheduledPostsForAccount discovers channels and retrieves scheduled posts", async () => {
  const mockFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(init?.body as string) as { query: string };
    if (body.query.includes("organizations")) {
      return new Response(JSON.stringify({
        data: {
          account: {
            organizations: [{ id: "org-123", name: "My Org" }],
          },
        },
      }), { status: 200 });
    }
    if (body.query.includes("GetChannels")) {
      return new Response(JSON.stringify({
        data: {
          channels: [
            bufferChannel("chan-x", "My X", "twitter", "org-123"),
            bufferChannel("chan-li", "My LinkedIn", "linkedin", "org-123"),
            bufferChannel("chan-bs", "My Bluesky", "bluesky", "org-123"),
            bufferChannel("chan-ig", "My Instagram", "instagram", "org-123"),
          ],
        },
      }), { status: 200 });
    }
    if (body.query.includes("GetBufferQueue")) {
      return new Response(JSON.stringify({
        data: {
          posts: {
            pageInfo: { hasNextPage: false, endCursor: null },
            edges: [
              {
                node: {
                  id: "post-1",
                  text: "Hello from Bluesky",
                  dueAt: "2026-11-02T13:00:00.000Z",
                  channelId: "chan-bs",
                  status: "scheduled",
                },
              },
              {
                node: {
                  id: "post-2",
                  text: "Hello from X",
                  dueAt: "2026-11-02T14:00:00.000Z",
                  channelId: "chan-x",
                  status: "scheduled",
                },
              },
            ],
          },
        },
      }), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  };

  const result = await fetchScheduledPostsForAccount("valid-key", "Personal", "acc-1", mockFetch);
  assert.equal(result.channels.length, 3);
  assert.deepEqual(result.channels[0], { network: "LinkedIn", channelId: "chan-li", channelName: "My LinkedIn" });
  assert.deepEqual(result.channels[1], { network: "X", channelId: "chan-x", channelName: "My X" });
  assert.deepEqual(result.channels[2], { network: "Bluesky", channelId: "chan-bs", channelName: "My Bluesky" });

  assert.equal(result.posts.length, 2);
  assert.deepEqual(result.posts[0], {
    id: "post-1",
    bufferPostId: "post-1",
    accountName: "Personal",
    accountId: "acc-1",
    network: "Bluesky",
    text: "Hello from Bluesky",
    dueAt: "2026-11-02T13:00:00.000Z",
  });
  assert.deepEqual(result.posts[1], {
    id: "post-2",
    bufferPostId: "post-2",
    accountName: "Personal",
    accountId: "acc-1",
    network: "X",
    text: "Hello from X",
    dueAt: "2026-11-02T14:00:00.000Z",
  });
});

test("syncBufferScheduledPosts aggregates posts across accounts and links matching events", async () => {
  const mockFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(init?.body as string) as { query: string };
    if (body.query.includes("organizations")) {
      return new Response(JSON.stringify({
        data: { account: { organizations: [{ id: "org-1", name: "Org" }] } },
      }), { status: 200 });
    }
    if (body.query.includes("GetChannels")) {
      return new Response(JSON.stringify({
        data: {
          channels: [bufferChannel("chan-x", "X", "twitter")],
        },
      }), { status: 200 });
    }
    if (body.query.includes("GetBufferQueue")) {
      return new Response(JSON.stringify({
        data: {
          posts: {
            pageInfo: { hasNextPage: false, endCursor: null },
            edges: [
              {
                node: {
                  id: "post-existing",
                  text: "Already stored in DB",
                  dueAt: "2026-11-02T13:00:00.000Z",
                  channelId: "chan-x",
                  status: "scheduled",
                },
              },
              {
                node: {
                  id: "post-new",
                  text: "Join us for Lightning Talks: Java 27!",
                  dueAt: "2026-11-05T11:00:00.000Z",
                  channelId: "chan-x",
                  status: "scheduled",
                },
              },
            ],
          },
        },
      }), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  };

  const accounts: BufferSyncAccount[] = [
    { id: "acc-no-key", name: "Empty", apiKey: null },
    { id: "acc-with-key", name: "Barcelona JUG", apiKey: "valid-key" },
  ];
  const events = [{ id: "event-java-27", title: "Lightning Talks: Java 27" }];
  const existingBufferPostIds = new Set(["post-existing"]);

  const posts = await syncBufferScheduledPosts(
    accounts,
    events,
    existingBufferPostIds,
    mockFetch,
  );

  // Only post-new was added (post-existing was skipped)
  assert.equal(posts.length, 1);
  assert.equal(posts[0].id, "buffer-post-new");
  assert.equal(posts[0].bufferPostId, "post-new");
  assert.equal(posts[0].account, "Barcelona JUG");
  assert.equal(posts[0].eventId, "event-java-27");
  assert.equal(posts[0].date, "2026-11-05");
  assert.equal(posts[0].time, "12:00");
  assert.equal(posts[0].status, "scheduled");
});

test("syncBufferScheduledPosts survives a scheduled-post fetch error", async () => {
  const mockFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(init?.body as string) as { query: string };
    if (body.query.includes("organizations")) {
      return new Response(JSON.stringify({
        data: { account: { organizations: [{ id: "org-1", name: "Org" }] } },
      }), { status: 200 });
    }
    if (body.query.includes("GetChannels")) {
      return new Response(JSON.stringify({
        data: { channels: [bufferChannel("chan-1", "X", "twitter")] },
      }), { status: 200 });
    }
    return new Response("Error", { status: 500 });
  };

  const accounts: BufferSyncAccount[] = [
    { id: "acc-1", name: "Personal", apiKey: "key" },
  ];

  const posts = await syncBufferScheduledPosts(
    accounts,
    [],
    new Set(),
    mockFetch,
  );

  assert.deepEqual(posts, []);
});

test("computeNextSlotFromSchedule picks the earliest available slot and skips occupied slots", () => {
  const now = new Date("2026-11-01T10:00:00.000Z"); // Sunday Nov 1, 2026 11:00 Madrid
  const schedule = [
    { day: "mon", times: ["09:00", "14:00"], paused: false },
    { day: "tue", times: ["12:00"], paused: false },
    { day: "sun", times: ["18:00"], paused: true },
  ];
  const slot1 = computeNextSlotFromSchedule("X", schedule, new Set(), now);
  assert.deepEqual(slot1, { date: "2026-11-02", time: "09:00" });

  const slot2 = computeNextSlotFromSchedule("X", schedule, new Set(["2026-11-02T09:00"]), now);
  assert.deepEqual(slot2, { date: "2026-11-02", time: "14:00" });

  // Empty schedule falls back to default network time (13:14 for LinkedIn)
  const fallback = computeNextSlotFromSchedule("LinkedIn", [], new Set(), now);
  assert.deepEqual(fallback, { date: "2026-11-01", time: "13:14" });
});

test("fetchNextChannelSlotsForAccount queries Buffer schedule and scheduled posts", async () => {
  const now = new Date("2026-11-01T10:00:00.000Z");
  const mockFetch: typeof fetch = async (_url, init) => {
    const body = JSON.parse(init?.body as string) as { query: string };
    if (body.query.includes("organizations")) {
      return new Response(JSON.stringify({
        data: { account: { organizations: [{ id: "org-1", name: "Org" }] } },
      }), { status: 200 });
    }
    if (body.query.includes("GetChannels")) {
      return new Response(JSON.stringify({
        data: {
          channels: [
            bufferChannel("chan-x", "X", "twitter", "org-1", {
              postingSchedule: [{ day: "mon", times: ["14:00"], paused: false }],
            }),
          ],
        },
      }), { status: 200 });
    }
    if (body.query.includes("GetBufferQueue")) {
      return new Response(JSON.stringify({
        data: {
          posts: {
            pageInfo: { hasNextPage: false, endCursor: null },
            edges: [
              {
                node: {
                  id: "p1",
                  text: "Scheduled",
                  dueAt: "2026-11-02T13:00:00.000Z", // 14:00 Europe/Madrid
                  channelId: "chan-x",
                  status: "scheduled",
                },
              },
            ],
          },
        },
      }), { status: 200 });
    }
    return new Response("Not found", { status: 404 });
  };

  const slots = await fetchNextChannelSlotsForAccount("valid-key", ["X", "Bluesky"], {}, mockFetch, now);
  // Monday Nov 2 14:00 is occupied, so next Monday Nov 9 14:00 is chosen for X
  assert.deepEqual(slots.X, { date: "2026-11-09", time: "14:00" });
  // Bluesky has no channel in Buffer response so falls back to default (13:14)
  assert.deepEqual(slots.Bluesky, { date: "2026-11-01", time: "13:14" });

  const fallbackSlots = await fetchNextChannelSlotsForAccount(null, ["X"], {}, mockFetch, now);
  assert.deepEqual(fallbackSlots.X, { date: "2026-11-01", time: "14:14" });
});

test("the calendar reads only the confirmed channel even when it is in a later organization", async () => {
  const calls: string[] = [];
  const scope = {
    id: "acc",
    name: "Personal",
    mappings: [{ account_id: "acc", network: "LinkedIn", buffer_channel_id: "target" }],
  };
  const mockFetch: typeof fetch = async (_url, init) => {
    const { query, variables } = JSON.parse(String(init?.body));
    if (query.includes("organizations")) {
      return Response.json({ data: { account: { organizations: [{ id: "first", name: "1" }, { id: "second", name: "2" }] } } });
    }
    const { organizationId } = variables.input;
    if (query.includes("GetChannels")) {
      const id = organizationId === "first" ? "other" : "target";
      return Response.json({ data: { channels: [bufferChannel(id, id, "linkedin", organizationId)] } });
    }
    calls.push(organizationId);
    assert.deepEqual(variables.input.filter.channelIds, ["target"]);
    return Response.json({ data: { posts: { edges: [], pageInfo: { hasNextPage: false, endCursor: null } } } });
  };
  const batch = new BufferDirectoryBatch(mockFetch);
  const verified = await fetchScheduledPostsForAccount("key", "Personal", "acc", mockFetch, scope, batch);
  const noMapping = await fetchScheduledPostsForAccount("key", "Personal", "acc", mockFetch, { ...scope, mappings: [] }, batch);
  assert.deepEqual(calls, ["second"]);
  assert.equal(verified.channels[0]?.channelId, "target");
  assert.deepEqual(noMapping.channels, []);
});
