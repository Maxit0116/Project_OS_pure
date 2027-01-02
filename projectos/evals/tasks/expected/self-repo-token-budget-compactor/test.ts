import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { compactHistory, estimateTokens, assertPairingValid } from "./src/index.ts";
import type { ChatMessage } from "./src/types.ts";

const sys: ChatMessage = { role: "system", content: "SYSTEM" };
const u1: ChatMessage = { role: "user", content: "hello" };
const a1: ChatMessage = {
  role: "assistant",
  content: "",
  tool_calls: [{ id: "c1", name: "read" }],
};
const t1: ChatMessage = { role: "tool", tool_call_id: "c1", content: "ok" };

describe("self-repo token budget compactor", () => {
  it("estimateTokens is stable", () => {
    assert.equal(estimateTokens("abcd"), 1);
    assert.equal(estimateTokens("abcdabcd"), 2);
  });

  it("assertPairingValid accepts matched tool pairs", () => {
    assert.doesNotThrow(() => assertPairingValid([sys, u1, a1, t1]));
  });

  it("assertPairingValid rejects orphan tool result", () => {
    assert.throws(() => assertPairingValid([sys, t1]));
  });

  it("compact preserves system prompt", () => {
    const msgs: ChatMessage[] = [sys, u1, { role: "user", content: "x".repeat(400) }];
    const out = compactHistory(msgs, 50);
    assert.equal(out[0]?.role, "system");
    assert.equal(out[0]?.content, "SYSTEM");
  });

  it("compact drops oldest but keeps tool pairs intact", () => {
    const msgs: ChatMessage[] = [
      sys,
      { role: "user", content: "old ".repeat(30) },
      { role: "assistant", content: "mid" },
      u1,
      a1,
      t1,
    ];
    const budget = estimateTokens(sys) + estimateTokens(u1) + estimateTokens(a1) + estimateTokens(t1) + 2;
    const out = compactHistory(msgs, budget);
    assert.ok(out.some((m) => m.role === "assistant" && m.tool_calls));
    assert.ok(out.some((m) => m.role === "tool" && m.tool_call_id === "c1"));
    assert.doesNotThrow(() => assertPairingValid(out));
  });
});
