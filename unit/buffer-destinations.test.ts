import assert from "node:assert/strict";
import test from "node:test";
import {
  BufferDirectoryBatch, resolveBufferDestination, type BufferAccountScope,
} from "../src/lib/buffer-directory";
import { loadBufferAccount } from "../src/lib/buffer-destinations";
import { findBufferDispatchMatches, readBufferQueue } from "../src/lib/buffer-queue";
import { bufferChannel } from "./helpers/buffer-fixtures";

const scope: BufferAccountScope = { id: "personal", name: "Personal", mappings: [] };
const profile = bufferChannel("profile");
const page = bufferChannel("company", "Company name", "linkedin", "org-1", { type: "page" });
const disconnected = bufferChannel("disconnected", "Unavailable channel", "linkedin", "org-1", { isDisconnected: true });

function directoryFixture(channels: ReturnType<typeof bufferChannel>[]) {
  return new BufferDirectoryBatch(async (_url, init) => {
    const { query } = JSON.parse(String(init?.body));
    return Response.json(query.includes("organizations")
      ? { data: { account: { organizations: [{ id: "org-1", name: "Workspace" }] } } }
      : { data: { channels } });
  });
}

function withMapping(id: string, extra?: Record<string, string>) {
  return { ...scope, mappings: [{ account_id: scope.id, network: "LinkedIn", buffer_channel_id: id, ...extra }] };
}

test("Personal LinkedIn requires a connected profile and does not infer a replacement for a stale mapping", async () => {
  const directory = await directoryFixture([profile, page, disconnected]).read("credential");
  const automatic = resolveBufferDestination(directory, scope, "LinkedIn");
  assert.equal(automatic.status, "resolved");
  assert.equal(automatic.channel?.serviceId, "external-profile");
  assert.equal(automatic.channel?.organizationName, "Workspace");
  assert.equal(resolveBufferDestination(directory, withMapping("company"), "LinkedIn").status, "incompatible");
  assert.equal(resolveBufferDestination(directory, withMapping("disconnected"), "LinkedIn").status, "disconnected");
  const stale = resolveBufferDestination(directory, withMapping("old-channel"), "LinkedIn");
  assert.equal(stale.status, "stale");
  assert.equal(stale.channel, null);
  assert.deepEqual(stale.candidates.map(({ id }) => id), ["profile"]);
  assert.equal(resolveBufferDestination(directory, withMapping("profile", {
    buffer_organization_id: "another-organization",
    buffer_service_id: "external-profile",
  }), "LinkedIn").status, "stale");
  assert.equal(resolveBufferDestination(directory, withMapping("profile", {
    buffer_organization_id: "org-1",
    buffer_service_id: "changed-identity",
  }), "LinkedIn").status, "stale");
});

test("shared credentials require an explicit choice and profiles used by another app account are excluded", async () => {
  const directory = await directoryFixture([profile, page]).read("credential");
  assert.equal(resolveBufferDestination(directory, { ...scope, sharedCredential: true }, "LinkedIn").status, "ambiguous");
  assert.equal(resolveBufferDestination(directory, {
    ...scope,
    mappings: [{ account_id: "other-account", network: "LinkedIn", buffer_channel_id: "profile" }],
  }, "LinkedIn").status, "missing");
});

test("partial organization reads and mismatched organization IDs fail the directory", async () => {
  let recover = false;
  const batch = new BufferDirectoryBatch(async (_url, init) => {
    const { query, variables } = JSON.parse(String(init?.body));
    if (query.includes("organizations")) {
      return Response.json({ data: { account: { organizations: [{ id: "org-1", name: "One" }, { id: "org-2", name: "Two" }] } } });
    }
    const organization = variables.input.organizationId;
    if (organization === "org-2" && !recover) return new Response("", { status: 503 });
    return Response.json({ data: { channels: organization === "org-1" ? [profile] : [] } });
  });
  await assert.rejects(batch.read("credential"), /consultar todos/);
  recover = true;
  assert.equal((await batch.read("credential")).channels.length, 1);
  await assert.rejects(directoryFixture([bufferChannel("bad", "Wrong org", "linkedin", "org-2")]).read("credential"), /consultar todos/);
  await assert.rejects(directoryFixture([profile, profile]).read("credential"), /consultar todos/);
});

test("directory caching separates credentials and a rejected target refreshes the batch", async () => {
  let requests = 0;
  const batch = new BufferDirectoryBatch(async (_url, init) => {
    const { query } = JSON.parse(String(init?.body));
    if (query.includes("organizations")) {
      requests++;
      return Response.json({ data: { account: { organizations: [{ id: "org-1", name: "One" }] } } });
    }
    return Response.json({ data: { channels: [bufferChannel(`profile-${requests}`)] } });
  });
  assert.equal((await batch.read("first")).channels[0].identity.id, "profile-1");
  assert.equal((await batch.read("first")).channels[0].identity.id, "profile-1");
  assert.equal((await batch.read("second")).channels[0].identity.id, "profile-2");
  assert.equal((await batch.read("first", true)).channels[0].identity.id, "profile-3");
});

test("account settings read only the owner's mappings and enabled networks", async () => {
  const filters: [string, string][] = [];
  const previous = process.env.BUFFER_API_KEY_PERSONAL;
  const previousJug = process.env.BUFFER_API_KEY_BARCELONA_JUG;
  process.env.BUFFER_API_KEY_PERSONAL = "shared";
  process.env.BUFFER_API_KEY_BARCELONA_JUG = "shared";
  const mappings = [{ account_id: "personal", network: "LinkedIn", buffer_channel_id: "profile" }];
  const filter = (column: string, value: string) => filters.push([column, value]);
  const mockSupabase = {
    from: (table: string) => ({
      select: () => ({
        eq: (column: string, value: string) => {
          filter(column, value);
          if (table === "account_buffer_channels") return Promise.resolve({ data: mappings, error: null });
          return { eq: (column: string, value: string) => {
            filter(column, value);
            return { maybeSingle: async () => ({ data: { name: "Personal", networks: ["LinkedIn", "unknown"] }, error: null }) };
          } };
        },
      }),
    }),
  };
  try {
    const account = await loadBufferAccount(mockSupabase, "owner-a", "personal");
    assert.equal(account.apiKey, "shared");
    assert.equal(account.scope.sharedCredential, true);
    assert.deepEqual(account.networks, ["LinkedIn"]);
    assert.deepEqual(account.scope.mappings, mappings);
    assert.deepEqual(filters, [["owner_id", "owner-a"], ["id", "personal"], ["owner_id", "owner-a"]]);
  } finally {
    if (previous === undefined) delete process.env.BUFFER_API_KEY_PERSONAL;
    else process.env.BUFFER_API_KEY_PERSONAL = previous;
    if (previousJug === undefined) delete process.env.BUFFER_API_KEY_BARCELONA_JUG;
    else process.env.BUFFER_API_KEY_BARCELONA_JUG = previousJug;
  }
});

const target = {
  scheduling_buffer_channel_id: "original-channel",
  scheduling_buffer_organization_id: "original-org",
  scheduling_buffer_due_at: "2026-12-15T10:00:00.000Z",
  scheduling_buffer_started_at: "2026-12-13T16:00:00.000Z",
};

test("reconciliation searches the exact original destination across pages and includes sent posts", async () => {
  const cursors: (string | null)[] = [];
  const result = await findBufferDispatchMatches("credential", target, "Post content", async (_url, init) => {
    const { query, variables } = JSON.parse(String(init?.body));
    if (query.includes("organizations")) {
      return Response.json({ data: { account: { organizations: [{ id: "original-org", name: "Original" }] } } });
    }
    if (query.includes("GetChannels")) {
      return Response.json({ data: { channels: [bufferChannel("original-channel", "Profile", "linkedin", "original-org")] } });
    }
    const { input, after } = variables;
    assert.equal(input.organizationId, "original-org");
    assert.deepEqual(input.filter, {
      channelIds: ["original-channel"], createdAt: { start: "2026-12-13T15:59:00.000Z" },
    });
    cursors.push(after);
    const post = { id: after ? "matching" : "same-time", status: "sent", channelId: "original-channel", dueAt: target.scheduling_buffer_due_at, text: after ? "Post content" : "Other post" };
    return Response.json({ data: { posts: {
      edges: [{ node: post }],
      pageInfo: { hasNextPage: !after, endCursor: after ? null : "next" },
    } } });
  });
  assert.deepEqual(cursors, [null, "next"]);
  assert.deepEqual(result, [{ id: "same-time", exact: false }, { id: "matching", exact: true }]);
  assert.equal(await findBufferDispatchMatches("key", { ...target, scheduling_buffer_started_at: null }, "Legacy"), null);
});

test("partial or inconsistent queue results cannot count as absence", async () => {
  await assert.rejects(readBufferQueue("key", "org", { channelIds: ["channel"] }, async () =>
    Response.json({ data: { posts: { edges: [], pageInfo: { hasNextPage: true, endCursor: "loop" } } } })), /comprobar la cola/);
  await assert.rejects(readBufferQueue("key", "org", { channelIds: ["channel"] }, async () =>
    Response.json({ data: { posts: { edges: [{ node: { id: "post", text: "Text", channelId: "wrong-channel" } }], pageInfo: { hasNextPage: false } } } })), /comprobar la cola/);
  await assert.rejects(readBufferQueue("key", "org", { channelIds: ["channel"] }, async () =>
    Response.json({ errors: [{ message: "partial read" }] })), /comprobar la cola/);
});

test("reconciliation cannot interpret an empty response for a missing original channel as absence", async () => {
  await assert.rejects(findBufferDispatchMatches("credential", target, "Post content", async (_url, init) => {
    const { query } = JSON.parse(String(init?.body));
    if (query.includes("organizations")) {
      return Response.json({ data: { account: { organizations: [{ id: "original-org", name: "Original" }] } } });
    }
    if (query.includes("GetChannels")) return Response.json({ data: { channels: [] } });
    return assert.fail("Cannot reconcile absence via an unknown destination");
  }), /comprobar la cola/);
});
