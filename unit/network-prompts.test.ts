import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BUILT_IN_VOICE, fetchNetworkPrompts, resolveNetworkPrompt, validateNetworkPrompt } from "../src/lib/network-prompts";
import { previewAccountNetworkInstructions } from "../src/lib/post-generation-prompt";
import { buildMessages } from "../src/lib/llm-provider";

describe("network prompt settings", () => {
  it("uses the selected network override, the account default, then the built-in voice", () => {
    assert.deepEqual(resolveNetworkPrompt("Default", "  Network override "), { text: "Network override", source: "network" });
    assert.deepEqual(resolveNetworkPrompt(" Default ", " \t "), { text: "Default", source: "account" });
    assert.deepEqual(resolveNetworkPrompt(null, undefined), { text: BUILT_IN_VOICE, source: "built-in" });
  });

  it("validates a nonblank override while recognizing an explicit reset", () => {
    assert.equal(validateNetworkPrompt(null), null);
    assert.equal(validateNetworkPrompt("  Red X\n"), "Red X");
    assert.equal(validateNetworkPrompt("🍕".repeat(2000)), "🍕".repeat(2000));
    assert.throws(() => validateNetworkPrompt("🍕".repeat(2001)), /2.000/);
    assert.throws(() => validateNetworkPrompt(" \t\n "), /Escribe instrucciones/);
    assert.throws(() => validateNetworkPrompt(undefined), /Escribe instrucciones/);
  });

  it("uses the generation system message for a contextual preview", () => {
    const account = { name: "Personal", kind: "Cuenta personal", prompt: "Detallado y cercano." };
    const custom = previewAccountNetworkInstructions(account, "X", "Una observación breve.");
    const [system] = buildMessages({
      accountId: "personal",
      accountName: account.name,
      accountKind: account.kind,
      accountVoice: "Una observación breve.",
      network: "X",
      language: "es",
      event: { title: "Meetup", date: "2099-12-10", time: "15:00", place: "", description: "Test" },
      reminderDays: 7,
    });
    assert.equal(custom.source, "network");
    assert.equal(custom.system, system.content);
    assert.doesNotMatch(custom.system, /Detallado y cercano|informal|genuinely enthusiastic/);
    assert.match(custom.system, /280-character limit/);

    const reset = previewAccountNetworkInstructions(account, "LinkedIn", null);
    assert.equal(reset.source, "account");
    assert.match(reset.system, /Detallado y cercano/);
    assert.match(reset.system, /3000-character limit/);
    assert.equal(previewAccountNetworkInstructions({ ...account, prompt: "" }, "X", null).source, "built-in");
  });

  it("surfaces read failures instead of generating with a different voice", async () => {
    const unavailable = {
      from: () => ({ select: () => ({ eq: () => ({ in: () => ({ data: null, error: { message: "unavailable" } }) }) }) }),
    };
    await assert.rejects(() => fetchNetworkPrompts(unavailable, "owner", ["account"]), /network prompts/);
    assert.deepEqual(await fetchNetworkPrompts({}, "owner", []), new Map());
  });
});
