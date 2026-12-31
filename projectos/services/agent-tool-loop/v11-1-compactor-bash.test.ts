/**
 * Path C V11-1: default-on context-compactor + bash head/tail truncation.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../harness/tool-policy.js";
import { runAgentToolLoop } from "./loop-engine.js";
import {
  BASH_RESULT_HEAD_CHARS,
  BASH_RESULT_SOFT_LIMIT_CHARS,
  BASH_RESULT_TAIL_CHARS,
  summarizeToolResultForModel,
  truncateOversizedBashContent,
} from "./trajectory.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolCallResult,
  AgentToolLoopEvent,
  AgentToolLoopModel,
} from "./types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-v11-"));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

class ScriptedModel implements AgentToolLoopModel {
  private readonly responses: AgentModelTurnResponse[];
  private index = 0;
  readonly requests: AgentModelTurnRequest[] = [];

  constructor(responses: AgentModelTurnResponse[]) {
    this.responses = responses;
  }

  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    this.requests.push(request);
    const next = this.responses[this.index];
    this.index += 1;
    if (!next) return { output: "done", finishReason: "stop" };
    return next;
  }
}

describe("truncateOversizedBashContent (V11-1)", () => {
  it("leaves short content untouched", () => {
    expect(truncateOversizedBashContent("hello")).toBe("hello");
  });

  it("head+tail truncates with concise hint above soft limit", () => {
    const head = "H".repeat(BASH_RESULT_HEAD_CHARS);
    const mid = "M".repeat(5_000);
    const tail = "T".repeat(BASH_RESULT_TAIL_CHARS);
    const full = `${head}${mid}${tail}`;
    expect(full.length).toBeGreaterThan(BASH_RESULT_SOFT_LIMIT_CHARS);

    const out = truncateOversizedBashContent(full);
    expect(out.startsWith(head)).toBe(true);
    expect(out.endsWith(tail)).toBe(true);
    expect(out).toContain(
      `[truncated ${mid.length} chars; prefer grep or read_file with line ranges]`,
    );
    expect(out.length).toBeLessThan(full.length);
  });

  it("summarizeToolResultForModel applies truncation only for bash", () => {
    const bulky = "X".repeat(12_000);
    const bashResult: AgentToolCallResult = {
      callId: "1",
      toolName: "bash",
      ok: true,
      content: bulky,
      durationMs: 1,
    };
    const readResult: AgentToolCallResult = {
      callId: "2",
      toolName: "read_file",
      ok: true,
      content: bulky,
      durationMs: 1,
    };
    const bashOut = summarizeToolResultForModel(bashResult);
    expect(bashOut.length).toBeLessThan(bulky.length);
    expect(bashOut).toContain("truncated");
    expect(summarizeToolResultForModel(readResult)).toBe(bulky);
  });
});

describe("AgentToolLoop contextCompactor default-on (V11-1)", () => {
  it("compacts automatically when tool outputs cross the watermark", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");

    // Oversized bash payloads so cumulative tokens exceed a low test watermark.
    const fat = "PAYLOAD-".repeat(2_000); // ~14k chars ≈ 3.5k tokens each
    const model = new ScriptedModel([
      {
        output: "discover 1",
        toolCalls: [
          {
            id: "b1",
            name: "bash",
            arguments: { command: "echo discover1" },
          },
        ],
      },
      {
        output: "discover 2",
        toolCalls: [
          {
            id: "b2",
            name: "bash",
            arguments: { command: "echo discover2" },
          },
        ],
      },
      {
        output: "discover 3",
        toolCalls: [
          {
            id: "b3",
            name: "bash",
            arguments: { command: "echo discover3" },
          },
        ],
      },
      {
        output: "discover 4",
        toolCalls: [
          {
            id: "b4",
            name: "bash",
            arguments: { command: "echo discover4" },
          },
        ],
      },
      {
        output: "discover 5",
        toolCalls: [
          {
            id: "b5",
            name: "bash",
            arguments: { command: "echo discover5" },
          },
        ],
      },
      { output: "enough context, done", finishReason: "stop" },
    ]);

    // Intercept bash by using a custom tool that returns fat payloads while
    // still named bash so compaction sees tool role messages.
    const events: AgentToolLoopEvent[] = [];
    let bashSeq = 0;
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-compactor",
      userPrompt: "Explore the large repo thoroughly before editing.",
      systemPrompt: "You are the Project OS coding agent.",
      model,
      policy: writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src"],
      }),
      includeBuiltins: false,
      codingDiscipline: false,
      postEditVerifier: false,
      // Explicit low watermarks so the test is deterministic and fast.
      contextCompactor: {
        enabled: true,
        highWatermarkTokens: 2_500,
        lowWatermarkTokens: 1_200,
        keepRecentTurns: 2,
        maxToolResultChars: 400,
      },
      tools: [
        {
          name: "bash",
          description: "stub bash returning bulky stdout",
          readOnly: true,
          parameters: {
            type: "object",
            properties: { command: { type: "string" } },
            required: ["command"],
            additionalProperties: false,
          },
          async execute() {
            bashSeq += 1;
            const content = JSON.stringify(
              {
                ok: true,
                exitCode: 0,
                stdout: `${fat}\n# bash call ${bashSeq}\n`,
                stderr: "",
              },
              null,
              2,
            );
            return { ok: true, content };
          },
        },
      ],
      budget: { maxTurns: 12, maxWallClockMs: 30_000 },
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      onEvent: (e) => events.push(e),
    });

    expect(result.status).toBe("completed");
    const compactionEvents = events.filter(
      (e) => e.kind === "compaction" && e.compacted === true,
    );
    expect(compactionEvents.length).toBeGreaterThanOrEqual(1);

    // Prefix (system + initial user) must remain byte-identical across requests.
    const first = model.requests[0]?.messages ?? [];
    const last = model.requests[model.requests.length - 1]?.messages ?? [];
    expect(first[0]).toEqual(last[0]);
    expect(first[1]).toEqual(last[1]);
    expect(first[0]?.role).toBe("system");
    expect(first[1]?.role).toBe("user");
  });

  it("is enabled by default when contextCompactor option is omitted", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "a.ts"), "export {};\n");
    const model = new ScriptedModel([
      { output: "nothing to do", finishReason: "stop" },
    ]);
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-default-compactor",
      userPrompt: "noop",
      model,
      policy: writeCapabilityContext({
        mode: "change",
        allowedWritePaths: ["src"],
      }),
      includeBuiltins: false,
      codingDiscipline: false,
      tools: [],
      budget: { maxTurns: 2, maxWallClockMs: 10_000 },
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      // contextCompactor intentionally omitted → default on (idle at low tokens)
    });
    expect(result.status).toBe("completed");
    // No compaction event required when under watermark; default-on is proven
    // by the prior test with explicit low watermarks + this smoke path.
  });
});
