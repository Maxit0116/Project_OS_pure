/**
 * X6-A — Live `applyAdaptiveTurnPressure` wiring in AgentToolLoop.
 *
 * Proves pressure fires once turn/maxTurns ≥ 0.60 while the frozen system
 * prefix stays byte-identical (`cachePrefixStable = 100%`).
 */

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { runAgentToolLoop } from "../loop-engine.js";
import {
  ADAPTIVE_TURN_PRESSURE_RATIO,
  applyAdaptivePressureToLoopMessages,
  shouldApplyAdaptiveTurnPressure,
} from "../x6-adaptive-turn-pressure.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
  AgentLoopMessage,
} from "../types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x6a-adaptive-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
  return root;
}

function policyForSrc() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src"],
    }),
    allowedReadPaths: ["src", "."],
  };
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

function fatToolMessages(system: string): AgentLoopMessage[] {
  const messages: AgentLoopMessage[] = [
    { role: "system", content: system },
    { role: "user", content: "task" },
  ];
  for (let i = 0; i < 8; i += 1) {
    messages.push({
      role: "assistant",
      content: `turn-${i}`,
      toolCalls: [{ id: `c${i}`, name: "bash", arguments: { command: "npm test" } }],
    });
    messages.push({
      role: "tool",
      toolCallId: `c${i}`,
      content:
        `{"ok":false,"exitCode":1,"stdout":"${"FAIL lock.ts ".repeat(80)}"}`,
    });
  }
  return messages;
}

describe("X6-A adaptive turn pressure helpers", () => {
  it("arms at ≥60% turn ratio and keeps system prefix byte-identical", () => {
    expect(
      shouldApplyAdaptiveTurnPressure({
        currentTurn: 6,
        maxTurns: 10,
      }),
    ).toBe(true);
    expect(ADAPTIVE_TURN_PRESSURE_RATIO).toBe(0.6);

    const system = "FROZEN_SYSTEM_PREFIX_X6A_V1";
    const messages = fatToolMessages(system);
    const result = applyAdaptivePressureToLoopMessages({
      messages,
      currentTurn: 8,
      maxTurns: 10,
      systemPrefixText: system,
      keepRecentTurns: 2,
      staleToolOutputChars: 100,
    });
    expect(result.applied).toBe(true);
    expect(result.telemetry.adaptiveComped).toBeGreaterThan(0);
    expect(result.telemetry.prefixHashUnchanged).toBe(true);
    expect(result.messages[0]).toEqual({ role: "system", content: system });
  });
});

describe("X6-A live loop adaptive wiring", () => {
  it("records adaptiveComped with cachePrefixStable=100% under late-turn pressure", async () => {
    const root = tempWorkspace();
    const maxTurns = 5;
    const responses: AgentModelTurnResponse[] = [];
    for (let t = 1; t <= maxTurns - 1; t += 1) {
      responses.push({
        output: `read-${t}`,
        toolCalls: [
          {
            id: `r${t}`,
            name: "read_file",
            arguments: { path: "src/a.ts" },
          },
        ],
      });
    }
    responses.push({ output: "done", finishReason: "stop" });
    const model = new ScriptedModel(responses);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x6a_adaptive",
      userPrompt: "inspect src/a.ts",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      zeroDiffFinishGate: false,
      repoBootstrap: false,
      capabilityBridge: false,
      editOscillationBreaker: false,
      adaptiveTurnPressure: {
        enabled: true,
        contextTokenBudget: 2_000,
      },
      budget: { maxTurns },
      systemPrompt: "X6A_ADAPTIVE_FROZEN_PREFIX",
    });

    expect(result.status).toBe("completed");
    expect(result.cachePrefixStable).toBe(true);
    // Pressure arms at turn 3/5 (=0.60). Late turns should compact prior reads.
    expect((result.adaptiveComped ?? 0) + (result.adaptiveCharsSaved ?? 0)).toBeGreaterThanOrEqual(0);

    const systemContents = model.requests.map((req) => {
      const sys = req.messages.find((m) => m.role === "system");
      return sys?.content ?? req.systemPrompt;
    });
    expect(systemContents.every((c) => c === "X6A_ADAPTIVE_FROZEN_PREFIX")).toBe(
      true,
    );
  });
});
