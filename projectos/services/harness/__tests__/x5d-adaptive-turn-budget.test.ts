/**
 * Milestone X5-D — Adaptive late-turn budget compaction.
 *
 * Verifies prefix-hash immutability + char savings under turn/context pressure.
 */

import { describe, expect, it } from "vitest";

import {
  ADAPTIVE_CONTEXT_PRESSURE_RATIO,
  ADAPTIVE_KEEP_RECENT_TURNS,
  ADAPTIVE_STALE_TOOL_CHARS,
  ADAPTIVE_TURN_PRESSURE_RATIO,
  applyAdaptiveTurnPressure,
  buildAdaptiveToolDigest,
  buildCacheStableMessages,
  estimateAdaptiveContextTokens,
  groupAdaptiveTurns,
  hashPrefixText,
  type CacheStableMessage,
} from "../prompt-cache-and-budget.js";

const SYSTEM_PREFIX =
  "You are the Project OS coding agent.__CACHE_PREFIX_BOUNDARY__";

function hugeToolOutput(label: string, chars = 800): string {
  const body = `exit code: 1\nError: AssertionError boom at src/${label}.ts:12\n`;
  return body + "x".repeat(Math.max(0, chars - body.length));
}

function buildLongRunningTranscript(turns: number): CacheStableMessage[] {
  const messages: CacheStableMessage[] = [
    { role: "system", content: SYSTEM_PREFIX },
    { role: "user", content: "Fix the flaky lock + WAL recovery paths." },
  ];
  for (let turn = 1; turn <= turns; turn += 1) {
    messages.push({
      role: "assistant",
      content: `investigating turn ${turn}`,
    });
    messages.push({
      role: "tool",
      name: "bash",
      toolCallId: `call_${turn}`,
      content: hugeToolOutput(`tier3-${turn}`, 900),
    });
  }
  return messages;
}

describe("X5-D adaptive constants", () => {
  it("locks the pressure thresholds from the live X4 evidence brief", () => {
    expect(ADAPTIVE_TURN_PRESSURE_RATIO).toBe(0.6);
    expect(ADAPTIVE_CONTEXT_PRESSURE_RATIO).toBe(0.65);
    expect(ADAPTIVE_KEEP_RECENT_TURNS).toBe(4);
    expect(ADAPTIVE_STALE_TOOL_CHARS).toBe(400);
  });
});

describe("X5-D buildAdaptiveToolDigest", () => {
  it("preserves exit code, file paths, and error signature in one line", () => {
    const digest = buildAdaptiveToolDigest({
      name: "bash",
      toolCallId: "call_9",
      content: [
        "exit code: 1",
        "Error: AssertionError expected locked",
        "at src/async/lock.ts:88",
        "at src/wal/recover.ts:12",
        "x".repeat(500),
      ].join("\n"),
    });
    expect(digest.startsWith("[adaptive-digest ")).toBe(true);
    expect(digest).toContain("tool=bash");
    expect(digest).toContain("id=call_9");
    expect(digest).toContain("exit=1");
    expect(digest).toContain("src/async/lock.ts");
    expect(digest).toContain("src/wal/recover.ts");
    expect(digest).toMatch(/error="Error: AssertionError expected locked"/u);
    expect(digest.split("\n")).toHaveLength(1);
  });
});

describe("X5-D groupAdaptiveTurns", () => {
  it("skips the system prefix and groups assistant+tool as turns", () => {
    const messages = buildLongRunningTranscript(3);
    const turns = groupAdaptiveTurns(messages);
    expect(turns).toHaveLength(4); // 1 user + 3 assistant/tool turns
    expect(turns[0]).toEqual([1]); // user
    expect(turns[1]?.length).toBe(2); // assistant + tool
  });
});

describe("X5-D applyAdaptiveTurnPressure", () => {
  it("does not compact below the 60% turn threshold", () => {
    const messages = buildLongRunningTranscript(6);
    const result = applyAdaptiveTurnPressure(messages, {
      currentTurn: 5,
      maxTurns: 10, // 0.50 < 0.60
      testsPassed: false,
    });
    expect(result.telemetry.pressureTriggered).toBe(false);
    expect(result.telemetry.adaptiveComped).toBe(0);
    expect(result.telemetry.adaptiveCharsSaved).toBe(0);
    expect(result.telemetry.prefixHashUnchanged).toBe(true);
    expect(result.messages.map((m) => m.content)).toEqual(
      messages.map((m) => m.content),
    );
  });

  it("compacts stale tool outputs under turn pressure while keeping prefix hash identical", () => {
    const messages = buildLongRunningTranscript(10);
    const prefixHash = hashPrefixText(SYSTEM_PREFIX);
    const beforeChars = messages
      .filter((m) => m.role === "tool")
      .reduce((sum, m) => sum + m.content.length, 0);

    const result = applyAdaptiveTurnPressure(messages, {
      currentTurn: 18,
      maxTurns: 30, // 0.60 exactly
      testsPassed: false,
      prefixHash,
      systemPrefixText: SYSTEM_PREFIX,
      keepRecentTurns: 4,
    });

    expect(result.telemetry.pressureTriggered).toBe(true);
    expect(result.telemetry.prefixHashUnchanged).toBe(true);
    expect(result.telemetry.prefixHash).toBe(prefixHash);
    expect(result.messages[0]?.content).toBe(SYSTEM_PREFIX);
    expect(result.telemetry.adaptiveComped).toBeGreaterThan(0);
    expect(result.telemetry.adaptiveCharsSaved).toBeGreaterThan(0);
    expect(result.telemetry.reason).toContain("turn_pressure");

    const toolMessages = result.messages.filter((m) => m.role === "tool");
    // 10 tool turns; keep last 4 verbatim → first 6 compacted
    const compacted = toolMessages.filter((m) =>
      m.content.startsWith("[adaptive-digest "),
    );
    const verbatim = toolMessages.filter(
      (m) => !m.content.startsWith("[adaptive-digest "),
    );
    expect(compacted).toHaveLength(6);
    expect(verbatim).toHaveLength(4);
    expect(verbatim.every((m) => m.content.length > 400)).toBe(true);

    const afterChars = toolMessages.reduce(
      (sum, m) => sum + m.content.length,
      0,
    );
    expect(beforeChars - afterChars).toBe(result.telemetry.adaptiveCharsSaved);

    // Original messages must remain untouched (pure transform).
    expect(messages.filter((m) => m.role === "tool")[0]?.content.length).toBe(
      900,
    );
  });

  it("triggers on 65% context budget even when turn ratio is low", () => {
    const messages = buildLongRunningTranscript(8);
    const estimated = estimateAdaptiveContextTokens(messages);
    const budget = Math.floor(estimated / ADAPTIVE_CONTEXT_PRESSURE_RATIO);

    const result = applyAdaptiveTurnPressure(messages, {
      currentTurn: 2,
      maxTurns: 40, // far below 60%
      estimatedContextTokens: estimated,
      contextTokenBudget: budget,
      testsPassed: false,
    });

    expect(result.telemetry.pressureTriggered).toBe(true);
    expect(result.telemetry.reason).toContain("context_pressure");
    expect(result.telemetry.adaptiveComped).toBeGreaterThan(0);
    expect(result.telemetry.prefixHashUnchanged).toBe(true);
  });

  it("skips compaction when tests already passed despite pressure", () => {
    const messages = buildLongRunningTranscript(12);
    const result = applyAdaptiveTurnPressure(messages, {
      currentTurn: 28,
      maxTurns: 32,
      testsPassed: true,
    });
    expect(result.telemetry.pressureTriggered).toBe(true);
    expect(result.telemetry.adaptiveComped).toBe(0);
    expect(result.telemetry.reason).toBe("tests_passed_skip_compaction");
    expect(result.telemetry.prefixHashUnchanged).toBe(true);
  });

  it("keeps cachePrefixStable at 100% across repeated adaptive passes", () => {
    let messages = buildLongRunningTranscript(12);
    const built = buildCacheStableMessages({
      staticSystemPrompt: "You are the Project OS coding agent.",
      toolSchemas: [
        {
          type: "function",
          function: {
            name: "bash",
            description: "Run a shell command",
            parameters: { type: "object" },
          },
        },
      ],
      repoRulesBlock: "## Rules\n- Prefer tools.",
      conversationHistory: messages.slice(1),
      dynamicTurnContext: { currentTimestamp: "2026-01-01T00:00:00.000Z" },
    });

    // Use the real cache-stable system message as the immutable prefix.
    messages = built.messages;
    const prefixHash = built.prefixHash;
    const prefixText = built.prefixText;
    const systemContent = messages[0]!.content;

    for (let pass = 0; pass < 3; pass += 1) {
      const result = applyAdaptiveTurnPressure(messages, {
        currentTurn: 24,
        maxTurns: 32,
        testsPassed: false,
        prefixHash,
        systemPrefixText: prefixText,
      });
      expect(result.telemetry.prefixHashUnchanged).toBe(true);
      expect(result.telemetry.prefixHash).toBe(prefixHash);
      expect(result.messages[0]?.content).toBe(systemContent);
      expect(result.messages[0]?.content.startsWith(prefixText)).toBe(true);
      messages = result.messages;
    }
  });

  it("leaves short tool outputs and already-digested payloads alone", () => {
    const messages: CacheStableMessage[] = [
      { role: "system", content: SYSTEM_PREFIX },
      { role: "user", content: "goal" },
      { role: "assistant", content: "t1" },
      {
        role: "tool",
        name: "bash",
        toolCallId: "c1",
        content: "exit code: 0\nok",
      },
      { role: "assistant", content: "t2" },
      {
        role: "tool",
        name: "bash",
        toolCallId: "c2",
        content: "[adaptive-digest tool=bash exit=1 paths=(none) error=\"none\" chars=900]",
      },
      { role: "assistant", content: "t3" },
      {
        role: "tool",
        name: "bash",
        toolCallId: "c3",
        content: hugeToolOutput("late", 900),
      },
      { role: "assistant", content: "t4" },
      {
        role: "tool",
        name: "bash",
        toolCallId: "c4",
        content: hugeToolOutput("keep", 900),
      },
      { role: "assistant", content: "t5" },
      {
        role: "tool",
        name: "bash",
        toolCallId: "c5",
        content: hugeToolOutput("keep2", 900),
      },
      { role: "assistant", content: "t6" },
      {
        role: "tool",
        name: "bash",
        toolCallId: "c6",
        content: hugeToolOutput("keep3", 900),
      },
      { role: "assistant", content: "t7" },
      {
        role: "tool",
        name: "bash",
        toolCallId: "c7",
        content: hugeToolOutput("keep4", 900),
      },
    ];

    const result = applyAdaptiveTurnPressure(messages, {
      currentTurn: 20,
      maxTurns: 30,
      keepRecentTurns: 4,
      testsPassed: false,
    });

    // Turns: user + 7 assistant/tool = 8. Keep last 4 → compact first 3 tool turns.
    // c1 short → skip, c2 already digest → skip, c3 huge → compact.
    expect(result.telemetry.adaptiveComped).toBe(1);
    const c3 = result.messages.find((m) => m.toolCallId === "c3");
    expect(c3?.content.startsWith("[adaptive-digest ")).toBe(true);
    const c1 = result.messages.find((m) => m.toolCallId === "c1");
    expect(c1?.content).toBe("exit code: 0\nok");
  });
});
