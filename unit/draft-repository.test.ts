import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createSupabaseDraftRepository,
  type SupabaseClientLike,
  type SupabaseTableBuilder,
} from "../src/lib/draft-repository";

function mockTable<T>(tableDef: unknown): SupabaseTableBuilder<T> {
  return tableDef as SupabaseTableBuilder<T>;
}

function mockNetworkPrompts<T>(
  accountIds: string[],
  data: { account_id: string; network: string; prompt: string }[],
): SupabaseTableBuilder<T> {
  return mockTable<T>({
    select: (columns: string) => {
      assert.equal(columns, "account_id,network,prompt");
      return {
        eq: (column: string, value: string) => {
          assert.equal(column, "owner_id");
          assert.equal(value, "owner-1");
          return {
            in: (column: string, values: string[]) => {
              assert.equal(column, "account_id");
              assert.deepEqual(values, accountIds);
              return { data, error: null };
            },
          };
        },
      };
    },
  });
}

describe("draft-repository", () => {
  it("getPublishingMode queries app_settings and maps mode", async () => {
    const supabase: SupabaseClientLike = {
      from<T>(table: string): SupabaseTableBuilder<T> {
        assert.equal(table, "app_settings");
        return mockTable<T>({
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return {
                      async maybeSingle() {
                        return { data: { value: { mode: "automatic" } }, error: null };
                      },
                    };
                  },
                };
              },
            };
          },
        });
      },
    };

    const repo = createSupabaseDraftRepository(supabase, "owner-1");
    const mode = await repo.getPublishingMode?.("owner-1");
    assert.equal(mode, "automatic");
  });

  it("listLinkedAccounts queries accounts and source links", async () => {
    const supabase: SupabaseClientLike = {
      from<T>(table: string): SupabaseTableBuilder<T> {
        if (table === "account_network_prompts") {
          return mockNetworkPrompts<T>(["acc-1"], [
            { account_id: "acc-1", network: "LinkedIn", prompt: "LinkedIn voice" },
            { account_id: "acc-1", network: "X", prompt: "X voice" },
          ]);
        }
        if (table === "source_accounts") {
          return mockTable<T>({
            select() {
              return {
                eq() {
                  return {
                    eq() {
                      return { data: [{ account_id: "acc-1" }], error: null };
                    },
                  };
                },
              };
            },
          });
        }
        if (table === "accounts") {
          return mockTable<T>({
            select() {
              return {
                eq() {
                  return {
                    eq() {
                      return {
                        order() {
                          return {
                            data: [
                              { id: "acc-1", name: "Personal", voice_prompt: "Direct", networks: ["LinkedIn", "X"], enabled: true },
                              { id: "acc-2", name: "JUG", voice_prompt: "Tech", networks: ["LinkedIn"], enabled: true },
                            ],
                            error: null,
                          };
                        },
                      };
                    },
                  };
                },
              };
            },
          });
        }
        throw new Error(`Unexpected table ${table}`);
      },
    };

    const repo = createSupabaseDraftRepository(supabase, "owner-1");
    const linked = await repo.listLinkedAccounts("owner-1", "src-1");
    assert.equal(linked.length, 1);
    assert.equal(linked[0].id, "acc-1");
    assert.deepEqual(linked[0].networks, ["LinkedIn", "X"]);
    assert.deepEqual(linked[0].networkPrompts, { LinkedIn: "LinkedIn voice", X: "X voice" });
  });

  it("listLinkedAccounts filters account networks according to source_accounts link", async () => {
    const supabase: SupabaseClientLike = {
      from<T>(table: string): SupabaseTableBuilder<T> {
        if (table === "account_network_prompts") return mockNetworkPrompts<T>(["acc-1"], []);
        if (table === "source_accounts") {
          return mockTable<T>({
            select() {
              return {
                eq() {
                  return {
                    eq() {
                      return { data: [{ account_id: "acc-1", networks: ["X"] }], error: null };
                    },
                  };
                },
              };
            },
          });
        }
        if (table === "accounts") {
          return mockTable<T>({
            select() {
              return {
                eq() {
                  return {
                    eq() {
                      return {
                        async order() {
                          return {
                            data: [
                              { id: "acc-1", name: "Personal", voice_prompt: "prompt", networks: ["LinkedIn", "X", "Bluesky"] },
                            ],
                            error: null,
                          };
                        },
                      };
                    },
                  };
                },
              };
            },
          });
        }
        throw new Error(`Unexpected table ${table}`);
      },
    };

    const repo = createSupabaseDraftRepository(supabase, "owner-1");
    const linked = await repo.listLinkedAccounts("owner-1", "src-1");
    assert.equal(linked.length, 1);
    assert.equal(linked[0].id, "acc-1");
    assert.deepEqual(linked[0].networks, ["X"]);
  });

  it("uses persisted account selection for manual event generation and retries", async () => {
    const supabase: SupabaseClientLike = {
      from<T>(table: string): SupabaseTableBuilder<T> {
        if (table === "account_network_prompts") return mockNetworkPrompts<T>(["acc-2"], []);
        assert.equal(table, "accounts");
        return mockTable<T>({ select: () => ({ eq: () => ({ eq: () => ({
          order: () => ({ data: [
            { id: "acc-1", name: "Personal", voice_prompt: "Direct", networks: ["LinkedIn"] },
            { id: "acc-2", name: "JUG", voice_prompt: "Tech", networks: ["X"] },
          ], error: null }),
        }) }) }) });
      },
    };
    const repo = createSupabaseDraftRepository(supabase, "owner-1");
    const accounts = await repo.listLinkedAccounts("owner-1", null, ["acc-2"]);
    assert.deepEqual(accounts.map((account) => account.id), ["acc-2"]);
    assert.deepEqual(await repo.listLinkedAccounts("owner-1", null, []), []);
  });

  it("listExistingReminders queries posts for event", async () => {
    const supabase: SupabaseClientLike = {
      from<T>(table: string): SupabaseTableBuilder<T> {
        assert.equal(table, "posts");
        return mockTable<T>({
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return {
                      data: [
                        { account_id: "acc-1", network: "LinkedIn", lead_days: 14 },
                        { account_id: "acc-1", network: "UnknownNet", lead_days: 7 },
                      ],
                      error: null,
                    };
                  },
                };
              },
            };
          },
        });
      },
    };

    const repo = createSupabaseDraftRepository(supabase, "owner-1");
    const reminders = await repo.listExistingReminders("owner-1", "evt-1");
    assert.equal(reminders.length, 1);
    assert.deepEqual(reminders[0], { accountId: "acc-1", network: "LinkedIn", leadDays: 14 });
  });

  it("listApprovedExamples filters by valid networks, languages, and contentKind", async () => {
    const fakeRows = [
      { content: "Example 1", account_id: "acc-1", network: "X", language: "es" },
      { content: "Example 2", account_id: "acc-1", network: "TikTok", language: "es" },
      { content: "Example 3", account_id: "acc-1", network: "X", language: "de" },
    ];
    const recordedFilters: Record<string, unknown> = {};
    const supabase: SupabaseClientLike = {
      from<T>(table: string): SupabaseTableBuilder<T> {
        assert.equal(table, "style_examples");
        const builder = {
          select() { return builder; },
          eq(column: string, value: unknown) {
            recordedFilters[column] = value;
            return builder;
          },
          order() { return builder; },
          async limit() {
            return { data: fakeRows, error: null };
          },
        };
        return builder as unknown as SupabaseTableBuilder<T>;
      },
    };

    const repo = createSupabaseDraftRepository(supabase, "owner-1");
    const examples = await repo.listApprovedExamples("owner-1", ["acc-1"], {
      segments: [{ accountId: "acc-1", network: "X", language: "es" }],
      language: "es",
      contentKind: "substack",
    });
    assert.equal(examples.length, 1);
    assert.deepEqual(examples[0], { text: "Example 1", accountId: "acc-1", network: "X", language: "es" });
    assert.equal(recordedFilters.content_kind, "substack");

    const empty = await repo.listApprovedExamples("owner-1", []);
    assert.deepEqual(empty, []);
  });

  it("insertDrafts upserts into posts table", async () => {
    let upsertCalled = false;
    const supabase: SupabaseClientLike = {
      from<T>(table: string): SupabaseTableBuilder<T> {
        assert.equal(table, "posts");
        return mockTable<T>({
          upsert(rows: unknown) {
            upsertCalled = true;
            assert.equal(Array.isArray(rows), true);
            assert.equal((rows as unknown[]).length, 2);
            return {
              select() {
                return { data: [{ id: "p1" }, { id: "p2" }], error: null };
              },
            };
          },
        });
      },
    };

    const repo = createSupabaseDraftRepository(supabase, "owner-1");
    const count = await repo.insertDrafts([
      { owner_id: "owner-1", event_id: "evt-1", account_id: "acc-1", network: "X", lead_days: 14, due_at: "2026-11-02T13:00:00Z", timezone: "Europe/Madrid", content: "Post 1", status: "review", language: "es" },
      { owner_id: "owner-1", event_id: "evt-1", account_id: "acc-1", network: "X", lead_days: 7, due_at: "2026-11-09T13:00:00Z", timezone: "Europe/Madrid", content: "Post 2", status: "review", language: "es" },
    ]);
    assert.equal(upsertCalled, true);
    assert.equal(count, 2);
  });
});
