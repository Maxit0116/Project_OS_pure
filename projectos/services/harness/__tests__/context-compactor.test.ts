import { describe, expect, it } from "vitest";

import {
  buildToolResultStub,
  compactContextMessages,
  countPreservedPrefix,
  estimateMessagesTokens,
  estimateTokensFromText,
  maybeCompactContextMessages,
  measurePrefixTokenReuse,
  resolveContextCompactorConfig,
  segmentTurnsAfterPrefix,
  validateToolCallPairing,
  type CompactorMessage,
} from "../context-compactor.js";

function bulky(seed: string, chars: number): string {
  const unit = `${seed}-payload-`;
  return unit.repeat(Math.ceil(chars / unit.length)).slice(0, chars);
}

function numberedRead(path: string, startLine: number, lineCount: number, padChars = 0): string {
  const lines: string[] = [];
  for (let i = 0; i < lineCount; i += 1) {
    const n = startLine + i;
    lines.push(`${String(n).padStart(4, " ")}|// ${path} line ${n} ${"x".repeat(20)}`);
  }
  let body = lines.join("\n");
  if (padChars > body.length) {
    body = `${body}\n${bulky("PAD", padChars - body.length)}`;
  } else if (padChars > 0 && padChars < body.length) {
    body = body.slice(0, padChars);
  }
  return body;
}

function buildCodingTurn(input: {
  turn: number;
  tools: Array<{
    name: string;
    args: Record<string, unknown>;
    content: string;
    isError?: boolean;
  }>;
  assistantNote?: string;
}): CompactorMessage[] {
  const toolCalls = input.tools.map((tool, index) => ({
    id: `call_t${input.turn}_${index}`,
    name: tool.name,
    arguments: tool.args,
  }));
  const messages: CompactorMessage[] = [
    {
      role: "assistant",
      content: input.assistantNote ?? `Turn ${input.turn}: explore and edit.`,
      toolCalls,
    },
  ];
  for (let i = 0; i < input.tools.length; i += 1) {
    const tool = input.tools[i]!;
    messages.push({
      role: "tool",
      toolCallId: toolCalls[i]!.id,
      content: tool.content,
      ...(tool.isError ? { isError: true } : {}),
    });
  }
  return messages;
}

function buildSession(options: {
  turns: number;
  toolResultChars?: number;
  parallelTools?: boolean;
}): CompactorMessage[] {
  const chars = options.toolResultChars ?? 4_000;
  const messages: CompactorMessage[] = [
    {
      role: "system",
      content: "You are Project OS coding agent. Tools: read_file, grep, bash, edit_file.",
    },
    {
      role: "user",
      content: "Fix the token-budget compactor so long sessions preserve KV-cache prefixes.",
    },
  ];

  for (let turn = 1; turn <= options.turns; turn += 1) {
    const path = `src/module_${turn}.ts`;
    if (options.parallelTools) {
      messages.push(
        ...buildCodingTurn({
          turn,
          tools: [
            {
              name: "read_file",
              args: { path, offset: 1, limit: 220 },
              content: numberedRead(path, 1, 220, chars),
            },
            {
              name: "grep",
              args: { pattern: `symbol_${turn}` },
              content: Array.from({ length: 40 }, (_, i) =>
                `${path}:${10 + i}:match symbol_${turn} hit ${i} ${bulky("G", 80)}`,
              ).join("\n"),
            },
            {
              name: "bash",
              args: { command: `npm test -- module_${turn}` },
              content: JSON.stringify(
                {
                  ok: turn % 7 !== 0,
                  exitCode: turn % 7 === 0 ? 1 : 0,
                  stdout: bulky(`TEST${turn}`, Math.floor(chars / 2)),
                  output: [
                    `PASS module_${turn}`,
                    bulky(`OUT${turn}`, Math.floor(chars / 3)),
                    `done turn ${turn}`,
                  ].join("\n"),
                },
                null,
                2,
              ),
            },
          ],
        }),
      );
    } else {
      const kind = turn % 3;
      if (kind === 1) {
        messages.push(
          ...buildCodingTurn({
            turn,
            tools: [
              {
                name: "read_file",
                args: { path, offset: 1, limit: 220 },
                content: numberedRead(path, 1, 220, chars),
              },
            ],
          }),
        );
      } else if (kind === 2) {
        messages.push(
          ...buildCodingTurn({
            turn,
            tools: [
              {
                name: "grep",
                args: { pattern: `TODO_${turn}` },
                content: Array.from({ length: 42 }, (_, i) =>
                  `src/a.ts:${i + 1}:TODO_${turn} ${bulky("g", 60)}`,
                ).join("\n"),
              },
            ],
          }),
        );
      } else {
        messages.push(
          ...buildCodingTurn({
            turn,
            tools: [
              {
                name: "bash",
                args: { command: `ls -la src && echo turn_${turn}` },
                content: JSON.stringify(
                  {
                    ok: true,
                    exitCode: 0,
                    output: bulky(`BASH${turn}`, chars),
                  },
                  null,
                  2,
                ),
              },
            ],
          }),
        );
      }
    }
  }
  return messages;
}

describe("resolveContextCompactorConfig", () => {
  it("defaults to 65%/40% watermarks of 128k", () => {
    const cfg = resolveContextCompactorConfig();
    expect(cfg.contextWindowTokens).toBe(128_000);
    expect(cfg.highWatermarkTokens).toBe(Math.floor(128_000 * 0.65));
    expect(cfg.lowWatermarkTokens).toBe(Math.floor(128_000 * 0.4));
    expect(cfg.keepRecentTurns).toBe(4);
    expect(cfg.maxToolResultChars).toBe(1_600);
  });

  it("accepts absolute watermark overrides", () => {
    const cfg = resolveContextCompactorConfig({
      highWatermarkTokens: 5_000,
      lowWatermarkTokens: 2_000,
    });
    expect(cfg.highWatermarkTokens).toBe(5_000);
    expect(cfg.lowWatermarkTokens).toBe(2_000);
  });
});

describe("tool result stubs", () => {
  it("formats read_file / grep / bash stubs as specified", () => {
    // Keep all 220 numbered lines intact (no pad truncation) so the stub
    // reports lines=1-220 with the real char count.
    const readBody = numberedRead("src/foo.ts", 1, 220, 0);
    const read = buildToolResultStub({
      toolName: "read_file",
      args: { path: "src/foo.ts" },
      content: readBody,
    });
    expect(read).toBe(
      `[compacted read_file path="src/foo.ts" lines=1-220 chars=${readBody.length}; re-read if needed]`,
    );

    const grepBody = Array.from({ length: 42 }, (_, i) =>
      `src/a.ts:${i + 1}:hit ${i}\nsrc/b.ts:${i + 1}:hit ${i}`,
    ).join("\n");
    const grep = buildToolResultStub({
      toolName: "grep",
      args: { pattern: "TODO" },
      content: grepBody,
    });
    expect(grep).toContain('[compacted grep pattern="TODO" matches=');
    expect(grep).toContain("top files:");

    const bash = buildToolResultStub({
      toolName: "bash",
      args: { command: "npm test" },
      content: JSON.stringify({
        ok: true,
        exitCode: 0,
        output: "line1\nline2\nline3\nline4",
      }),
    });
    expect(bash).toContain('[compacted bash cmd="npm test" exit=0 chars=');
    expect(bash).toContain("tail:");
    expect(bash).toContain("line4");
  });
});

describe("watermark hysteresis — between watermarks", () => {
  it("performs 0 mutations and keeps a 100% byte-identical prefix", () => {
    const messages = buildSession({ turns: 6, toolResultChars: 800 });
    const tokens = estimateMessagesTokens(messages);
    const high = tokens + 10_000;
    const result = compactContextMessages(messages, {
      highWatermarkTokens: high,
      lowWatermarkTokens: Math.floor(high * 0.5),
      keepRecentTurns: 4,
      maxToolResultChars: 1_600,
    });

    expect(result.compacted).toBe(false);
    expect(result.strategy).toBe("none");
    expect(result.stubsCreated).toBe(0);
    expect(result.prefixPreservedCount).toBe(messages.length);
    expect(result.messages).toHaveLength(messages.length);
    expect(JSON.stringify(result.messages)).toBe(JSON.stringify(messages));
    expect(countPreservedPrefix(messages, result.messages)).toBe(messages.length);
  });
});

describe("above high watermark — surgical tool stubs", () => {
  it("stubs oversized old read_file/grep/bash while last 4 turns stay verbatim", () => {
    const messages = buildSession({ turns: 12, toolResultChars: 5_000 });
    const tokensBefore = estimateMessagesTokens(messages);
    expect(tokensBefore).toBeGreaterThan(8_000);

    const result = compactContextMessages(messages, {
      highWatermarkTokens: 8_000,
      lowWatermarkTokens: 50_000, // force stop after tool-stub stage
      keepRecentTurns: 4,
      maxToolResultChars: 1_600,
    });

    expect(result.compacted).toBe(true);
    expect(result.strategy).toBe("tool-stub");
    expect(result.stubsCreated).toBeGreaterThan(0);
    expect(result.tokensAfter).toBeLessThan(result.tokensBefore);

    // Immutable prefix
    expect(result.messages[0]).toEqual(messages[0]);
    expect(result.messages[1]).toEqual(messages[1]);
    expect(result.prefixPreservedCount).toBeGreaterThanOrEqual(2);

    // Last 4 turns remain verbatim (each turn = assistant + 1 tool => 8 messages).
    const turns = segmentTurnsAfterPrefix(messages);
    const recent = turns.slice(-4).flat();
    for (const index of recent) {
      expect(result.messages[index]).toEqual(messages[index]);
      if (messages[index]!.role === "tool") {
        expect(result.messages[index]!.content.length).toBeGreaterThan(1_600);
      }
    }

    // Older oversized tools became stubs
    const middle = turns.slice(0, -4).flat();
    const stubbed = middle.filter((index) => {
      const before = messages[index]!;
      const after = result.messages[index]!;
      return (
        before.role === "tool" &&
        before.content.length > 1_600 &&
        after.role === "tool" &&
        after.content.startsWith("[compacted ")
      );
    });
    expect(stubbed.length).toBe(result.stubsCreated);

    expect(validateToolCallPairing(result.messages).ok).toBe(true);
  });
});

describe("tool_call / tool_result pairing invariant", () => {
  it("holds across a 60-turn multi-tool parallel coding session", () => {
    const messages = buildSession({
      turns: 60,
      toolResultChars: 3_500,
      parallelTools: true,
    });
    expect(validateToolCallPairing(messages).ok).toBe(true);

    // Drive below budget with window-summary if needed.
    const result = compactContextMessages(messages, {
      highWatermarkTokens: 10_000,
      lowWatermarkTokens: 12_000,
      keepRecentTurns: 4,
      maxToolResultChars: 1_600,
    });

    expect(result.compacted).toBe(true);
    expect(["tool-stub", "window-summary"]).toContain(result.strategy);
    expect(result.messages[0]).toEqual(messages[0]);
    expect(result.messages[1]).toEqual(messages[1]);

    const pairing = validateToolCallPairing(result.messages);
    expect(pairing.ok).toBe(true);
    expect(pairing.orphanToolIds).toEqual([]);
    expect(pairing.unansweredCallIds).toEqual([]);

    if (result.strategy === "window-summary") {
      const summary = result.messages.find(
        (m) =>
          m.role === "user" &&
          m.content.includes("<earlier_progress_summary>"),
      );
      expect(summary).toBeTruthy();
    }

    // Recent 4 turns still present as paired assistant+tools blocks.
    const recentTurns = segmentTurnsAfterPrefix(result.messages).slice(-4);
    expect(recentTurns.length).toBe(4);
    for (const group of recentTurns) {
      const head = result.messages[group[0]!]!;
      expect(head.role).toBe("assistant");
      if (head.role === "assistant") {
        expect(head.toolCalls?.length).toBe(3);
        expect(group.length).toBe(1 + (head.toolCalls?.length ?? 0));
      }
    }
  });

  it("detects orphan tool results and unanswered tool_calls", () => {
    const orphan: CompactorMessage[] = [
      { role: "system", content: "s" },
      { role: "user", content: "u" },
      { role: "tool", toolCallId: "missing", content: "x" },
    ];
    const orphanReport = validateToolCallPairing(orphan);
    expect(orphanReport.ok).toBe(false);
    expect(orphanReport.orphanToolIds).toContain("missing");

    const unanswered: CompactorMessage[] = [
      { role: "system", content: "s" },
      { role: "user", content: "u" },
      {
        role: "assistant",
        content: "call",
        toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.ts" } }],
      },
      { role: "user", content: "follow-up without tool result" },
    ];
    const unansweredReport = validateToolCallPairing(unanswered);
    expect(unansweredReport.ok).toBe(false);
    expect(unansweredReport.unansweredCallIds).toContain("c1");
  });
});

describe("60-turn simulated coding session — budget + prefix reuse", () => {
  it("stays under budget with >80% average prefix-token reuse across turns", () => {
    const contextWindowTokens = 32_000;
    const highWatermarkTokens = Math.floor(contextWindowTokens * 0.65);
    const lowWatermarkTokens = Math.floor(contextWindowTokens * 0.4);
    const config = {
      contextWindowTokens,
      highWatermarkTokens,
      lowWatermarkTokens,
      keepRecentTurns: 4,
      maxToolResultChars: 1_600,
    };

    let messages: CompactorMessage[] = [
      {
        role: "system",
        content: "You are Project OS coding agent with read_file, grep, bash tools.",
      },
      {
        role: "user",
        content: "Implement prefix-preserving compaction for a 60-turn coding session.",
      },
    ];

    const reuseRatios: number[] = [];
    let compactionEvents = 0;

    for (let turn = 1; turn <= 60; turn += 1) {
      const beforeAppend = messages;
      const path = `src/file_${turn}.ts`;
      const nextTurn = buildCodingTurn({
        turn,
        tools: [
          {
            name: "read_file",
            args: { path, offset: 1, limit: 180 },
            content: numberedRead(path, 1, 180, 3_200),
          },
          {
            name: "grep",
            args: { pattern: `export function handle_${turn}` },
            content: Array.from({ length: 30 }, (_, i) =>
              `${path}:${20 + i}:export function handle_${turn} ${bulky("m", 40)}`,
            ).join("\n"),
          },
          {
            name: "bash",
            args: { command: `npx vitest run ${path}` },
            content: JSON.stringify(
              {
                ok: true,
                exitCode: 0,
                output: `PASS ${path}\n${bulky(`T${turn}`, 2_400)}\nOK`,
              },
              null,
              2,
            ),
          },
        ],
      });

      // Append-only growth (models KV-cache reuse of prior prefix).
      const grown = [...messages, ...nextTurn];
      const appendReuse = measurePrefixTokenReuse(beforeAppend, grown);
      expect(appendReuse.preservedPrefixMessages).toBe(beforeAppend.length);

      const compacted = compactContextMessages(grown, config);
      if (compacted.compacted) compactionEvents += 1;
      messages = compacted.messages;

      // Against the pre-compaction grown array, measure how much prefix survived.
      const afterReuse = measurePrefixTokenReuse(grown, messages);
      reuseRatios.push(afterReuse.reuseRatio);

      expect(validateToolCallPairing(messages).ok).toBe(true);
      expect(messages[0]).toEqual(grown[0]);
      expect(messages[1]).toEqual(grown[1]);
      expect(estimateMessagesTokens(messages)).toBeLessThanOrEqual(
        Math.max(highWatermarkTokens, compacted.tokensAfter),
      );
    }

    expect(estimateMessagesTokens(messages)).toBeLessThanOrEqual(highWatermarkTokens);
    expect(compactionEvents).toBeGreaterThan(0);

    const avgReuse =
      reuseRatios.reduce((sum, ratio) => sum + ratio, 0) / reuseRatios.length;
    expect(avgReuse).toBeGreaterThan(0.8);

    // Between-watermark appends dominate: most turns should be near-100% reuse.
    const highReuseTurns = reuseRatios.filter((ratio) => ratio >= 0.95).length;
    expect(highReuseTurns).toBeGreaterThan(40);
  });
});

describe("maybeCompactContextMessages opt-in helper", () => {
  it("no-ops when disabled even above the high watermark", () => {
    const messages = buildSession({ turns: 20, toolResultChars: 4_000 });
    const result = maybeCompactContextMessages({
      messages,
      enabled: false,
      config: { highWatermarkTokens: 100, lowWatermarkTokens: 50 },
    });
    expect(result.compacted).toBe(false);
    expect(result.strategy).toBe("none");
    expect(result.messages).toHaveLength(messages.length);
  });
});

describe("token estimator sanity", () => {
  it("uses chars/4 heuristic", () => {
    expect(estimateTokensFromText("abcd")).toBe(1);
    expect(estimateTokensFromText("a".repeat(400))).toBe(100);
  });
});
