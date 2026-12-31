/**
 * V27 Track A — KV-cache-safe long-horizon ContextCompactor unit tests.
 */

import { describe, expect, it } from "vitest";

import type { AgentLoopMessage } from "../types.js";
import {
  ContextCompactor,
  buildStaleToolOutputStub,
  compactStaleToolOutputs,
  estimateMessagesTokens,
  resolveLongHorizonCompactionConfig,
} from "./compactor.js";

function systemUserPrefix(
  system = "SYSTEM_PROMPT_STABLE",
  user = "USER_TASK_STABLE",
): AgentLoopMessage[] {
  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

function toolTurn(input: {
  turn: number;
  toolName: string;
  content: string;
  args?: Record<string, unknown>;
  isError?: boolean;
}): AgentLoopMessage[] {
  const id = `call_${input.turn}_${input.toolName}`;
  return [
    {
      role: "assistant",
      content: `turn ${input.turn}`,
      toolCalls: [
        {
          id,
          name: input.toolName,
          arguments: input.args ?? { path: `src/f${input.turn}.ts` },
        },
      ],
    },
    {
      role: "tool",
      toolCallId: id,
      content: input.content,
      ...(input.isError ? { isError: true } : {}),
    },
  ];
}

function buildLongTranscript(opts?: {
  readBody?: string;
  editBody?: string;
  turns?: number;
}): AgentLoopMessage[] {
  const readBody =
    opts?.readBody ??
    Array.from({ length: 80 }, (_, i) => `${i + 1}| const x${i} = ${i};`).join(
      "\n",
    );
  const editBody =
    opts?.editBody ??
    [
      "diff --git a/src/a.ts b/src/a.ts",
      "@@ -1,3 +1,4 @@",
      " export const a = 1;",
      "+export const b = 2;",
    ].join("\n");
  const turnCount = opts?.turns ?? 14;
  const messages: AgentLoopMessage[] = [...systemUserPrefix()];
  for (let t = 1; t <= turnCount; t += 1) {
    if (t % 4 === 0) {
      messages.push(
        ...toolTurn({
          turn: t,
          toolName: "edit_file",
          content: editBody,
          args: { path: `src/edit${t}.ts` },
        }),
      );
    } else if (t % 5 === 0) {
      messages.push(
        ...toolTurn({
          turn: t,
          toolName: "bash",
          content: `stdout:\n${"line\n".repeat(60)}`,
          args: { command: `echo turn${t}` },
        }),
      );
    } else {
      messages.push(
        ...toolTurn({
          turn: t,
          toolName: "read_file",
          content: readBody,
          args: { path: `src/f${t}.ts` },
        }),
      );
    }
  }
  return messages;
}

describe("ContextCompactor (V27 long-horizon)", () => {
  it("resolves conservative defaults and respects opt-out", () => {
    const defaults = resolveLongHorizonCompactionConfig(true);
    expect(defaults.enabled).toBe(true);
    expect(defaults.keepRecentTurns).toBe(6);
    expect(defaults.turnThreshold).toBe(12);
    expect(defaults.tokenThreshold).toBe(24_000);

    expect(resolveLongHorizonCompactionConfig(false).enabled).toBe(false);
    expect(
      resolveLongHorizonCompactionConfig({ keepRecentTurns: 3 }).keepRecentTurns,
    ).toBe(3);
  });

  it("builds structured stubs for read_file / grep / glob / bash", () => {
    const body = Array.from(
      { length: 50 },
      (_, i) => `${i + 1}| hello ${i}`,
    ).join("\n");
    const stub = buildStaleToolOutputStub({
      toolName: "read_file",
      args: { path: "src/foo.ts" },
      content: body,
    });
    expect(stub).toMatch(
      /^\[compacted read_file src\/foo\.ts lines 1-50 \([\d,]+ chars\) — re-read if needed\]$/u,
    );
    expect(buildStaleToolOutputStub({
      toolName: "grep",
      args: { pattern: "TODO" },
      content: "a.ts:1: TODO\n".repeat(40),
    })).toContain("[compacted grep");
    expect(buildStaleToolOutputStub({
      toolName: "glob",
      args: { pattern: "**/*.ts" },
      content: "src/a.ts\n".repeat(40),
    })).toContain("[compacted glob");
    expect(buildStaleToolOutputStub({
      toolName: "bash",
      args: { command: "ls -la" },
      content: "total 0\n".repeat(40),
    })).toContain("[compacted bash");
  });

  it("keeps system prompt + initial user task byte-identical", () => {
    const messages = buildLongTranscript();
    const systemBefore = messages[0]!.content;
    const userBefore = messages[1]!.content;

    const result = compactStaleToolOutputs(messages, {
      turnThreshold: 4,
      keepRecentTurns: 6,
      tokenThreshold: 1, // force token trigger as well
      minCharsToCompact: 50,
    });

    expect(result.prefixPreserved).toBe(true);
    expect(result.messages[0]!.content).toBe(systemBefore);
    expect(result.messages[1]!.content).toBe(userBefore);
    expect(result.messages[0]).toEqual(messages[0]);
    expect(result.messages[1]).toEqual(messages[1]);
    // Original array must not be mutated.
    expect(messages[0]!.content).toBe(systemBefore);
    expect(messages[1]!.content).toBe(userBefore);
  });

  it("preserves recent turns and edit_file diffs while stubbing stale reads", () => {
    const messages = buildLongTranscript({ turns: 14 });
    const result = compactStaleToolOutputs(messages, {
      turnThreshold: 4,
      keepRecentTurns: 6,
      tokenThreshold: 1,
      minCharsToCompact: 50,
    });

    expect(result.compacted).toBe(true);
    expect(result.compactedToolOutputs).toBeGreaterThan(0);
    expect(result.compactedCharsSaved).toBeGreaterThan(0);

    // All edit_file tool bodies remain verbatim.
    for (let i = 0; i < result.messages.length; i += 1) {
      const msg = result.messages[i]!;
      if (msg.role !== "tool") continue;
      // Find the matching assistant call.
      let toolName = "tool";
      for (let j = i - 1; j >= 0; j -= 1) {
        const prev = result.messages[j]!;
        if (prev.role === "assistant" && prev.toolCalls) {
          const call = prev.toolCalls.find((c) => c.id === msg.toolCallId);
          if (call) {
            toolName = call.name;
            break;
          }
        }
      }
      if (toolName === "edit_file") {
        expect(msg.content).toContain("diff --git");
        expect(msg.content.startsWith("[compacted ")).toBe(false);
      }
    }

    // Latest keepRecentTurns tool messages that were read_file should stay
    // verbatim when they fall inside the recent window.
    const recentStart =
      result.messages.length -
      // approximate: last 6 turns × ~2 messages
      12;
    for (let i = Math.max(2, recentStart); i < result.messages.length; i += 1) {
      const msg = result.messages[i]!;
      if (msg.role === "tool" && msg.content.startsWith("[compacted ")) {
        // Recent window must not contain compacted stubs for messages that
        // were in the original recent slice — verified via index mapping:
        // compacted indices must be < first recent index.
        expect(i).toBeLessThan(recentStart + 2);
      }
    }

    expect(result.tokensAfter).toBeLessThan(result.tokensBefore);
  });

  it("never stubs isError diagnostics or short outputs", () => {
    const messages: AgentLoopMessage[] = [
      ...systemUserPrefix(),
      ...Array.from({ length: 14 }, (_, idx) => {
        const t = idx + 1;
        if (t === 2) {
          return toolTurn({
            turn: t,
            toolName: "read_file",
            content: "ERROR: file not found\n" + "x".repeat(500),
            isError: true,
            args: { path: "missing.ts" },
          });
        }
        if (t === 3) {
          return toolTurn({
            turn: t,
            toolName: "read_file",
            content: "short",
            args: { path: "tiny.ts" },
          });
        }
        return toolTurn({
          turn: t,
          toolName: "read_file",
          content: "LINE\n".repeat(100),
          args: { path: `src/f${t}.ts` },
        });
      }).flat(),
    ];

    const result = compactStaleToolOutputs(messages, {
      turnThreshold: 4,
      keepRecentTurns: 4,
      tokenThreshold: 1,
      minCharsToCompact: 50,
    });

    const errorTool = result.messages.find(
      (m) =>
        m.role === "tool" &&
        m.isError === true &&
        m.content.includes("ERROR: file not found"),
    );
    expect(errorTool).toBeTruthy();
    expect(errorTool!.content.startsWith("[compacted ")).toBe(false);

    const shortTool = result.messages.find(
      (m) => m.role === "tool" && m.content === "short",
    );
    expect(shortTool).toBeTruthy();
  });

  it("exposes accurate compactedToolOutputs & compactedCharsSaved telemetry", () => {
    const bulky = "BODY\n".repeat(200);
    const messages: AgentLoopMessage[] = [
      ...systemUserPrefix(),
      ...Array.from({ length: 10 }, (_, idx) =>
        toolTurn({
          turn: idx + 1,
          toolName: "read_file",
          content: bulky,
          args: { path: `src/f${idx + 1}.ts` },
        }),
      ).flat(),
    ];

    const result = compactStaleToolOutputs(messages, {
      turnThreshold: 3,
      keepRecentTurns: 2,
      tokenThreshold: 1,
      minCharsToCompact: 50,
    });

    expect(result.compactedToolOutputs).toBeGreaterThanOrEqual(6);
    const stubbed = result.messages.filter(
      (m) => m.role === "tool" && m.content.startsWith("[compacted "),
    );
    expect(stubbed.length).toBe(result.compactedToolOutputs);

    let expectedSaved = 0;
    for (const msg of stubbed) {
      // Original bulky length minus stub length.
      expectedSaved += bulky.length - msg.content.length;
    }
    expect(result.compactedCharsSaved).toBe(expectedSaved);
    expect(result.compactedCharsSaved).toBeGreaterThan(0);
  });

  it("ContextCompactor alias matches compactStaleToolOutputs", () => {
    const messages = buildLongTranscript({ turns: 13 });
    const a = ContextCompactor.compact(messages, {
      turnThreshold: 4,
      keepRecentTurns: 6,
      tokenThreshold: 1,
      minCharsToCompact: 50,
    });
    const b = compactStaleToolOutputs(messages, {
      turnThreshold: 4,
      keepRecentTurns: 6,
      tokenThreshold: 1,
      minCharsToCompact: 50,
    });
    expect(a.compactedToolOutputs).toBe(b.compactedToolOutputs);
    expect(a.compactedCharsSaved).toBe(b.compactedCharsSaved);
    expect(estimateMessagesTokens(a.messages)).toBe(a.tokensAfter);
  });

  it("does nothing below thresholds", () => {
    const messages: AgentLoopMessage[] = [
      ...systemUserPrefix(),
      ...toolTurn({
        turn: 1,
        toolName: "read_file",
        content: "LINE\n".repeat(100),
        args: { path: "src/a.ts" },
      }),
    ];
    const result = compactStaleToolOutputs(messages, {
      turnThreshold: 12,
      tokenThreshold: 100_000,
      keepRecentTurns: 6,
    });
    expect(result.compacted).toBe(false);
    expect(result.compactedToolOutputs).toBe(0);
    expect(result.messages[2]).toEqual(messages[2]);
  });
});
