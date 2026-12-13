import assert from "node:assert/strict";
import test from "node:test";
import {
  approveAndSchedulePost,
  schedulePostWithBuffer,
  schedulePostWithSupabase,
  retryPostWithSupabase,
  SupabasePostPublishingRepository,
  type PostToSchedule,
} from "../src/lib/post-publishing";
import { BufferClient } from "../src/lib/buffer";
import { bufferChannel, bufferDirectoryResponse } from "./helpers/buffer-fixtures";

const futureDueAt = new Date(Date.now() + 14 * 86400000).toISOString();

const post: PostToSchedule = {
  id: "post-uuid",
  attempt_id: "attempt-uuid",
  account_id: "account-uuid",
  network: "LinkedIn",
  due_at: futureDueAt,
  content: "Join us next week!",
};

function bufferResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function fakeSupabase(options: { channelId?: string; status?: string; confirmedPersistenceFails?: boolean; scheduledPost?: PostToSchedule } = {}) {
  const calls: string[] = [];
  process.env.BUFFER_API_KEY_PERSONAL = "mock-buffer-key";
  const rpcArguments: Array<{ name: string; args: Record<string, unknown> }> = [];
  let status = options.status ?? "approved";
  let bufferPostId: string | null = null;
  let lastError: string | null = null;
  let attemptId: string | null = null;
  let attempts = 0;

  function rpc(name: string, args: Record<string, unknown>) {
    calls.push(name);
    rpcArguments.push({ name, args });
    const execute = async () => {
      if (name === "claim_post_for_buffer_dispatch") {
        if (status !== (args.p_retry ? "failed" : "approved") || bufferPostId) return { data: null, error: null };
        status = "scheduling";
        attemptId = `attempt-${++attempts}`;
        return { data: { ...(options.scheduledPost ?? post), attempt_id: attemptId }, error: null };
      }
      if ((name === "mark_post_scheduled" || name === "mark_post_scheduling_failure") &&
          (status !== "scheduling" || args.p_attempt_id !== attemptId)) {
        return { data: null, error: { message: "Post is not held by this scheduling attempt" } };
      }
      if (name === "mark_post_scheduled") {
        if (options.confirmedPersistenceFails) return { data: null, error: { message: "database unavailable" } };
        status = "scheduled";
        bufferPostId = String(args.p_buffer_post_id);
      } else if (name === "mark_post_scheduling_failure") {
        status = args.p_needs_reconciliation ? "needs_reconciliation" : "failed";
        lastError = String(args.p_error);
      }
      return { data: null, error: null };
    };
    return {
      maybeSingle: execute,
      then: (resolve: (value: Awaited<ReturnType<typeof execute>>) => unknown, reject?: (reason: unknown) => unknown) => execute().then(resolve, reject),
    };
  }

  const supabase = {
    from: (table: string) => ({
      ...(table === "account_buffer_channels" ? {
        select: () => ({ eq: async () => ({ data: options.channelId ? [{ account_id: post.account_id, network: "LinkedIn", buffer_channel_id: options.channelId }] : [], error: null }) }),
      } : {
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: options.channelId ? { buffer_channel_id: options.channelId } : null, error: null }) }),
            maybeSingle: async () => ({ data: { name: "Personal", networks: ["LinkedIn", "X"] }, error: null }),
          }),
        }),
      }),
      }),
    }),
    rpc,
  };

  return {
    supabase: supabase as unknown as Parameters<typeof schedulePostWithSupabase>[1],
    calls,
    rpcArguments,
    reconcileMissing() {
      if (status !== "needs_reconciliation") return false;
      status = "failed";
      return true;
    },
    get state() { return { status, bufferPostId, lastError }; },
  };
}

test("review approval records approval before Buffer scheduling and stores confirmed ID", async () => {
  const database = fakeSupabase({ channelId: "buffer-channel-1" });
  const result = await approveAndSchedulePost(
    post.id,
    post.content,
    database.supabase,
    "owner-uuid",
    async (_url, request) => {
      const directory = bufferDirectoryResponse(request, "buffer-channel-1");
      if (directory) return directory;
      assert.equal(request?.headers && new Headers(request.headers).get("Authorization"), "Bearer mock-buffer-key");
      const body = JSON.parse(String(request?.body)) as { variables: { input: { channelId: string; dueAt: string; mode: string; text: string } } };
      assert.equal(body.variables.input.channelId, "buffer-channel-1");
      assert.equal(body.variables.input.dueAt, futureDueAt);
      assert.equal(body.variables.input.mode, "customScheduled");
      assert.equal(body.variables.input.text, post.content);
      return bufferResponse({ data: { createPost: { __typename: "PostActionSuccess", post: { id: "buffer-post-1", text: post.content } } } });
    },
  );

  assert.equal(result.kind, "scheduled");
  assert.deepEqual(database.calls, ["approve_post", "claim_post_for_buffer_dispatch", "record_buffer_dispatch_target", "mark_post_scheduled"]);
  assert.equal(database.rpcArguments.find((call) => call.name === "claim_post_for_buffer_dispatch")?.args.p_owner_id, "owner-uuid");
  assert.equal(database.rpcArguments.find((call) => call.name === "mark_post_scheduled")?.args.p_owner_id, "owner-uuid");
  assert.equal(database.rpcArguments.find((call) => call.name === "mark_post_scheduled")?.args.p_attempt_id, "attempt-1");
  assert.deepEqual(database.state, { status: "scheduled", bufferPostId: "buffer-post-1", lastError: null });
});

test("automatic dispatch claims a generated post without invoking review approval", async () => {
  const database = fakeSupabase({ channelId: "buffer-channel-1" });
  const result = await schedulePostWithSupabase(
    post.id,
    database.supabase,
    "owner-uuid",
    async (_url, request) => bufferDirectoryResponse(request, "buffer-channel-1") ?? bufferResponse({ data: { createPost: { __typename: "PostActionSuccess", post: { id: "buffer-post-2", text: post.content } } } }),
  );
  assert.equal(result.kind, "scheduled");
  assert.equal(database.calls.includes("approve_post"), false);
  assert.equal(database.state.status, "scheduled");
});

test("a database failure after Buffer confirmation requires reconciliation, never retry", async () => {
  const database = fakeSupabase({ channelId: "buffer-channel-1", confirmedPersistenceFails: true });
  let requests = 0;
  const fetchImpl: typeof fetch = async (_url, request) => {
    const directory = bufferDirectoryResponse(request, "buffer-channel-1");
    if (directory) return directory;
    requests += 1;
    return bufferResponse({ data: { createPost: { __typename: "PostActionSuccess", post: { id: "buffer-post-3", text: post.content } } } });
  };
  const first = await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", fetchImpl);
  const second = await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", fetchImpl);
  assert.equal(first.kind, "needs_reconciliation");
  assert.equal(second.kind, "not_claimed");
  assert.equal(database.state.status, "needs_reconciliation");
  assert.equal(requests, 1);
});

test("Buffer rejection is stored as failed and can be safely retried after correction", async () => {
  const database = fakeSupabase({ channelId: "buffer-channel-1" });
  const result = await schedulePostWithSupabase(
    post.id,
    database.supabase,
    "owner-uuid",
    async (_url, request) => bufferDirectoryResponse(request, "buffer-channel-1") ?? bufferResponse({ data: { createPost: { __typename: "MutationError", message: "Channel rejected this post" } } }),
  );
  assert.equal(result.kind, "failed");
  assert.equal(database.state.status, "failed");
  assert.match(database.state.lastError ?? "", /Revisar canal de Buffer/);
  const automatic = await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", async () => {
    assert.fail("automatic dispatch must not retry a failed post");
  });
  assert.equal(automatic.kind, "not_claimed");
  const explicit = await retryPostWithSupabase(post.id, database.supabase, "owner-uuid", async (_url, request) =>
    bufferDirectoryResponse(request, "buffer-channel-1") ?? bufferResponse({
      data: { createPost: { __typename: "PostActionSuccess", post: { id: "after-correction", text: post.content } } },
    }));
  assert.equal(explicit.kind, "scheduled");
});

test("a transport timeout becomes reconciliation-required and a second dispatch cannot duplicate", async () => {
  const database = fakeSupabase({ channelId: "buffer-channel-1" });
  let requests = 0;
  const fetchImpl: typeof fetch = async (_url, request) => {
    const directory = bufferDirectoryResponse(request, "buffer-channel-1");
    if (directory) return directory;
    requests += 1;
    throw new Error("connection reset");
  };
  const first = await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", fetchImpl);
  const second = await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", fetchImpl);
  assert.equal(first.kind, "needs_reconciliation");
  assert.equal(second.kind, "not_claimed");
  assert.equal(database.state.status, "needs_reconciliation");
  assert.equal(requests, 1);
});

test("publishes to a uniquely connected channel without a stored ID", async () => {
  const database = fakeSupabase();
  const result = await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", async (_url, request) => {
    assert.equal(new Headers(request?.headers).get("Authorization"), "Bearer mock-buffer-key");
    const body = JSON.parse(String(request?.body));
    if (body.query.includes("organizations")) {
      return bufferResponse({ data: { account: { organizations: [{ id: "org-1", name: "First" }, { id: "org-2", name: "Second" }] } } });
    }
    if (body.query.includes("GetChannels")) {
      const channels = body.variables.input.organizationId === "org-2"
        ? [bufferChannel("linkedin-channel", "LinkedIn profile", "linkedin", "org-2")]
        : [bufferChannel("other-channel", "Bluesky profile", "bluesky")];
      return bufferResponse({ data: { channels } });
    }
    assert.equal(body.variables.input.channelId, "linkedin-channel");
    return bufferResponse({ data: { createPost: { __typename: "PostActionSuccess", post: { id: "buffer-post", text: post.content } } } });
  });
  assert.deepEqual(result, { kind: "scheduled", bufferPostId: "buffer-post" });
});

for (const scenario of ["missing", "ambiguous", "unavailable"]) {
  test(`does not publish when channel discovery is ${scenario}`, async () => {
    const database = fakeSupabase();
    const queries: string[] = [];
    const result = await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", async (_url, request) => {
      const { query } = JSON.parse(String(request?.body));
      queries.push(query);
      if (query.includes("organizations")) {
        return bufferResponse({ data: { account: { organizations: [{ id: "org-1", name: "First" }] } } });
      }
      if (scenario === "unavailable") return bufferResponse({ errors: [{ message: "Unavailable" }] });
      const channels = scenario === "ambiguous"
        ? [bufferChannel("a"), bufferChannel("b")]
        : [];
      return bufferResponse({ data: { channels } });
    });
    assert.equal(result.kind, "failed");
    assert.equal(database.state.status, "failed");
    assert.equal(queries.length, 2);
    assert.ok(queries.every((query) => !query.includes("createPost")));
  });
}

test("discovery reuses a channel within a publishing batch and refreshes for the next batch", async () => {
  const database = fakeSupabase();
  let lookups = 0;
  const fetchImpl: typeof fetch = async (_url, request) => {
    const { query } = JSON.parse(String(request?.body));
    if (query.includes("organizations")) {
      lookups += 1;
      return bufferResponse({ data: { account: { organizations: [{ id: "org-1", name: "First" }] } } });
    }
    return bufferResponse({ data: { channels: [bufferChannel(`channel-${lookups}`)] } });
  };
  const supabase = database.supabase as ConstructorParameters<typeof SupabasePostPublishingRepository>[0];
  const batch = new SupabasePostPublishingRepository(supabase, "owner-uuid", fetchImpl);
  const nextBatch = new SupabasePostPublishingRepository(supabase, "owner-uuid", fetchImpl);
  assert.equal((await batch.destination(post.account_id, "LinkedIn")).channel.id, "channel-1");
  assert.equal((await batch.destination(post.account_id, "LinkedIn")).channel.id, "channel-1");
  assert.equal((await nextBatch.destination(post.account_id, "LinkedIn")).channel.id, "channel-2");
});

test("persisted text is validated deterministically before Buffer is called", async () => {
  const tooLongPost = { ...post, network: "X", content: "x".repeat(281) };
  const database = fakeSupabase({ channelId: "buffer-channel-1", scheduledPost: tooLongPost });
  let requests = 0;
  const result = await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", async () => {
    requests += 1;
    return bufferResponse({});
  });
  assert.equal(result.kind, "failed");
  assert.equal(database.state.status, "failed");
  assert.equal(requests, 0);
});


test("an in-flight Buffer request cannot be released and retried by another session", async () => {
  const database = fakeSupabase({ channelId: "buffer-channel-1" });
  let requests = 0;
  let signalStarted!: () => void;
  let finishResponse!: (response: Response) => void;
  const started = new Promise<void>((resolve) => { signalStarted = resolve; });
  const pendingResponse = new Promise<Response>((resolve) => { finishResponse = resolve; });
  const fetchImpl: typeof fetch = async (_url, request) => {
    const directory = bufferDirectoryResponse(request, "buffer-channel-1");
    if (directory) return directory;
    requests += 1;
    signalStarted();
    return pendingResponse;
  };
  const first = schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", fetchImpl);
  await started;
  assert.equal(database.state.status, "scheduling");
  assert.equal(database.reconcileMissing(), false);
  const second = await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", fetchImpl);
  assert.equal(second.kind, "not_claimed");
  assert.equal(requests, 1);
  finishResponse(bufferResponse({ data: { createPost: { __typename: "PostActionSuccess", post: { id: "only-buffer-post", text: post.content } } } }));
  assert.equal((await first).kind, "scheduled");
  assert.equal(database.state.bufferPostId, "only-buffer-post");
});

test("the Supabase repository sends the active attempt ID when recording failure", async () => {
  const database = fakeSupabase({ channelId: "buffer-channel-1" });
  await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", async (_url, request) => {
    const directory = bufferDirectoryResponse(request, "buffer-channel-1");
    if (directory) return directory;
    throw new Error("timeout");
  });
  assert.equal(database.rpcArguments.find((call) => call.name === "mark_post_scheduling_failure")?.args.p_attempt_id, "attempt-1");
});

test("Substack posts use addToQueue mode and include the extracted cover image", async () => {
  let receivedInput: Record<string, unknown> | undefined;
  const outcome = await schedulePostWithBuffer(
    post.id,
    {
      claim: async () => post,
      destination: async () => ({
        apiKey: "mock-key",
        channel: { ...bufferChannel("buffer-channel-substack"), network: "LinkedIn", organizationName: "Buffer Organization" },
      }),
      recordTarget: async () => {},
      postContext: async () => ({
        eventUrl: "https://etsideusnondaretur.substack.com/p/la-eternidad",
        imageUrl: "https://substackcdn.com/image/cover.jpg",
      }),
      markScheduled: async () => {},
      markFailure: async () => {},
    },
    () =>
      new BufferClient({
        apiKey: "mock-key",
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body)) as { variables: { input: Record<string, unknown> } };
          receivedInput = parsed.variables.input;
          return bufferResponse({
            data: {
              createPost: {
                __typename: "PostActionSuccess",
                post: { id: "substack-buf-1", text: post.content, dueAt: "2026-11-02T13:00:00.000Z" },
              },
            },
          });
        },
      }),
  );

  assert.deepEqual(outcome, { kind: "scheduled", bufferPostId: "substack-buf-1" });
  assert.equal(receivedInput?.mode, "addToQueue");
  assert.equal(receivedInput?.dueAt, undefined);
  assert.deepEqual(receivedInput?.assets, [
    {
      image: {
        url: "https://substackcdn.com/image/cover.jpg",
        thumbnailUrl: "https://substackcdn.com/image/cover.jpg",
      },
    },
  ]);
});

test("Substack posts with customScheduled: true schedule at specified dueAt instead of addToQueue", async () => {
  let receivedInput: Record<string, unknown> | undefined;
  const futureDate = new Date(Date.now() + 86400000).toISOString();
  const outcome = await schedulePostWithBuffer(
    post.id,
    {
      claim: async () => ({ ...post, due_at: futureDate }),
      destination: async () => ({
        apiKey: "mock-key",
        channel: { ...bufferChannel("buffer-channel-substack"), network: "LinkedIn", organizationName: "Buffer Organization" },
      }),
      recordTarget: async () => {},
      postContext: async () => ({
        eventUrl: "https://etsideusnondaretur.substack.com/p/la-eternidad",
        imageUrl: "https://substackcdn.com/image/cover.jpg",
        customScheduled: true,
      }),
      markScheduled: async () => {},
      markFailure: async () => {},
    },
    () =>
      new BufferClient({
        apiKey: "mock-key",
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body)) as { variables: { input: Record<string, unknown> } };
          receivedInput = parsed.variables.input;
          return bufferResponse({
            data: {
              createPost: {
                __typename: "PostActionSuccess",
                post: { id: "substack-custom-1", text: post.content, dueAt: futureDate },
              },
            },
          });
        },
      }),
  );

  assert.deepEqual(outcome, { kind: "scheduled", bufferPostId: "substack-custom-1" });
  assert.equal(receivedInput?.mode, "customScheduled");
  assert.equal(receivedInput?.dueAt, futureDate);
});

test("Luma and external events without a pre-stored cover image extract OpenGraph thumbnail before scheduling in Buffer", async () => {
  process.env.BUFFER_API_KEY_PERSONAL = "mock-buffer-key";
  let bufferInput: Record<string, unknown> | undefined;
  const supabase = {
    from: (table: string) => ({
      select: () => ({
        eq: () => table === "account_buffer_channels" ? Promise.resolve({
          data: [{ account_id: post.account_id, network: "LinkedIn", buffer_channel_id: "buffer-channel-luma" }], error: null,
        }) : ({
          eq: () => ({
            maybeSingle: async () => {
              if (table === "accounts") return { data: { name: "Personal", networks: ["LinkedIn"] }, error: null };
              if (table === "posts") return { data: { event_id: "event-luma-1" }, error: null };
              if (table === "events") return { data: { event_url: "https://lu.ma/java-27", location: "Barcelona, Spain" }, error: null };
              return { data: null, error: null };
            },
          }),
        }),
      }),
    }),
    rpc: (name: string) => {
      const execute = async () => {
        if (name === "claim_post_for_buffer_dispatch") return { data: { ...post, attempt_id: "attempt-og-1" }, error: null };
        return { data: null, error: null };
      };
      return {
        maybeSingle: execute,
        then: (resolve: (value: Awaited<ReturnType<typeof execute>>) => unknown) => execute().then(resolve),
      };
    },
  };

  const result = await schedulePostWithSupabase(
    post.id,
    supabase,
    "owner-uuid",
    async (input, init) => {
      const url = String(input);
      if (url === "https://lu.ma/java-27") {
        return new Response(
          `<html><head><meta property="og:image" content="https://images.lumacdn.com/java-27-og.jpg" /></head></html>`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      }
      const directory = bufferDirectoryResponse(init, "buffer-channel-luma");
      if (directory) return directory;
      const parsed = JSON.parse(String(init?.body)) as { variables: { input: Record<string, unknown> } };
      bufferInput = parsed.variables.input;
      return bufferResponse({
        data: {
          createPost: {
            __typename: "PostActionSuccess",
            post: { id: "luma-buf-1", text: post.content },
          },
        },
      });
    },
  );

  assert.equal(result.kind, "scheduled");
  assert.deepEqual(bufferInput?.assets, [
    {
      image: {
        url: "https://images.lumacdn.com/java-27-og.jpg",
        thumbnailUrl: "https://images.lumacdn.com/java-27-og.jpg",
      },
    },
  ]);
});

test("marked channel rejection refreshes the directory and records the originally verified target", async () => {
  const database = fakeSupabase({ channelId: "buffer-channel-1" });
  let directoryReads = 0;
  let mutations = 0;
  const outcome = await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", async (_url, request) => {
    const { query } = JSON.parse(String(request?.body));
    if (query.includes("organizations")) directoryReads++;
    const directory = bufferDirectoryResponse(request, "buffer-channel-1");
    if (directory) return directory;
    mutations++;
    return bufferResponse({ data: { createPost: { __typename: "NotFoundError", message: "Channel not found" } } });
  });
  assert.equal(outcome.kind === "failed" && outcome.channelNeedsReview, true);
  assert.equal(directoryReads, 2);
  assert.equal(mutations, 1);
  assert.deepEqual(database.rpcArguments.find(({ name }) => name === "record_buffer_dispatch_target")?.args, {
    p_post_id: post.id,
    p_owner_id: "owner-uuid",
    p_attempt_id: "attempt-1",
    p_channel_id: "buffer-channel-1",
    p_organization_id: "org-1",
    p_due_at: futureDueAt,
  });
});

for (const details of [{ isDisconnected: true }, { type: "page" }, { id: "replacement" }]) {
  test("a saved destination never submits to a disconnected, incompatible or replacement channel", async () => {
    const database = fakeSupabase({ channelId: "stored" });
    const outcome = await schedulePostWithSupabase(post.id, database.supabase, "owner-uuid", async (_url, request) => {
      const { query } = JSON.parse(String(request?.body));
      if (query.includes("GetChannels")) {
        return bufferResponse({ data: { channels: [bufferChannel("stored", "Profile", "linkedin", "org-1", details)] } });
      }
      return bufferDirectoryResponse(request) ?? assert.fail("Unresolved destinations must make zero publication mutations");
    });
    assert.equal(outcome.kind === "failed" && outcome.channelNeedsReview, true);
    assert.equal(database.calls.includes("record_buffer_dispatch_target"), false);
  });
}

test("explicit retry rechecks the saved time before posting", async () => {
  const database = fakeSupabase({ channelId: "stored", status: "failed", scheduledPost: { ...post, due_at: "2000-01-01T10:00:00Z" } });
  const result = await retryPostWithSupabase(post.id, database.supabase, "owner-uuid", async (_url, request) =>
    bufferDirectoryResponse(request, "stored") ?? assert.fail("Past publication times must not be sent"));
  assert.equal(result.kind, "failed");
  assert.match(database.state.lastError ?? "", /hora programada/);
  assert.equal(database.calls.includes("record_buffer_dispatch_target"), false);
});
