import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fetchLumaFeed, lumaSyncStrategy, parseLumaSourceRows } from "../src/lib/luma-sync";
import type { SyncSource } from "../src/lib/source-sync";

const fixture = readFileSync(new URL("./fixtures/luma-sample.ics", import.meta.url), "utf8");
const source: SyncSource = {
  id: "luma-1",
  ownerId: "owner-1",
  name: "Luma",
  feedUrl: "https://lu.ma/calendar.ics",
};

describe("luma-sync strategy", () => {
  it("parses Luma iCal events and reports malformed VEVENTs", () => {
    const parsed = parseLumaSourceRows(source, fixture);
    assert.equal(parsed.rows.length, 3);
    assert.equal(parsed.skippedEvents, 0);

    const withInvalid = parseLumaSourceRows(source, fixture.replace("SUMMARY:AI Builders\\, Madrid", "SUMMARY:"));
    assert.equal(withInvalid.rows.length, 2);
    assert.equal(withInvalid.skippedEvents, 1);
  });

  it("filters upcoming events when minStartDate is provided and keeps all rows otherwise", () => {
    const { rows } = parseLumaSourceRows(source, fixture);
    const filtered = lumaSyncStrategy.selectCandidates(rows, { minStartDate: "2026-11-19" });
    assert.equal(filtered.length, 1);
    assert.ok(filtered[0].starts_at > "2026-11-19");

    const unfiltered = lumaSyncStrategy.selectCandidates(rows, {});
    assert.equal(unfiltered.length, rows.length);
  });

  it("fetches Luma iCal feeds via fetchLumaFeed and default strategy fetcher", async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () => new Response(fixture, { status: 200 });
      assert.equal(await fetchLumaFeed(source.feedUrl), fixture);
      assert.equal(await lumaSyncStrategy.fetchFeed(source), fixture);
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.equal(lumaSyncStrategy.id, "luma");
    assert.equal(lumaSyncStrategy.isEventSource, true);
    assert.equal(lumaSyncStrategy.matches(source), true);
  });
});
