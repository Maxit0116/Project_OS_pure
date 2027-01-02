/**
 * Path C V14-1 — Zero-Diff Finish Gate unit + loop integration tests.
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../harness/tool-policy.js";
import { runAgentToolLoop } from "./loop-engine.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopEvent,
  AgentToolLoopModel,
} from "./types.js";
import {
  ZERO_DIFF_FINISH_NUDGE,
  ZERO_DIFF_NUDGE_LIMIT,
  createZeroDiffFinishGateState,
  markZeroDiffFinishNudgeInjected,
  observeBashMutationForZeroDiffGate,
  observeEditPathsForZeroDiffGate,
  resolveZeroDiffFinishGate,
  shouldInjectZeroDiffFinishNudge,
} from "./zero-diff-finish-gate.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-zdf-"));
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
    if (!next) {
      return { output: "done", finishReason: "stop" };
    }
    return next;
  }
}

function policyForSrc() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src"],
    }),
    allowedReadPaths: ["src"],
  };
}

describe("resolveZeroDiffFinishGate", () => {
  it("defaults off (undefined / false)", () => {
    expect(resolveZeroDiffFinishGate(undefined)).toBe(false);
    expect(resolveZeroDiffFinishGate(false)).toBe(false);
  });

  it("enables only when explicitly true", () => {
    expect(resolveZeroDiffFinishGate(true)).toBe(true);
  });
});

describe("shouldInjectZeroDiffFinishNudge", () => {
  it("injects once when finishing with zero edits and turns remain", () => {
    const state = createZeroDiffFinishGateState();
    expect(
      shouldInjectZeroDiffFinishNudge({
        enabled: true,
        state,
        turn: 2,
        maxTurns: 6,
        toolCallCount: 0,
      }),
    ).toBe(true);
  });

  it("does not inject when disabled, after edits, or at nudge cap", () => {
    const state = createZeroDiffFinishGateState();
    expect(
      shouldInjectZeroDiffFinishNudge({
        enabled: false,
        state,
        turn: 2,
        maxTurns: 6,
        toolCallCount: 0,
      }),
    ).toBe(false);

    observeEditPathsForZeroDiffGate(state, ["src/a.ts"]);
    expect(
      shouldInjectZeroDiffFinishNudge({
        enabled: true,
        state,
        turn: 2,
        maxTurns: 6,
        toolCallCount: 0,
      }),
    ).toBe(false);

    const fresh = createZeroDiffFinishGateState();
    observeBashMutationForZeroDiffGate(fresh);
    expect(
      shouldInjectZeroDiffFinishNudge({
        enabled: true,
        state: fresh,
        turn: 2,
        maxTurns: 6,
        toolCallCount: 0,
      }),
    ).toBe(false);

    const capped = createZeroDiffFinishGateState();
    markZeroDiffFinishNudgeInjected(capped);
    expect(capped.nudgesTriggered).toBe(ZERO_DIFF_NUDGE_LIMIT);
    expect(
      shouldInjectZeroDiffFinishNudge({
        enabled: true,
        state: capped,
        turn: 2,
        maxTurns: 6,
        toolCallCount: 0,
        nudgeLimit: ZERO_DIFF_NUDGE_LIMIT,
      }),
    ).toBe(false);
  });

  it("does not inject when no turns remain or tool calls present", () => {
    const state = createZeroDiffFinishGateState();
    expect(
      shouldInjectZeroDiffFinishNudge({
        enabled: true,
        state,
        turn: 6,
        maxTurns: 6,
        toolCallCount: 0,
      }),
    ).toBe(false);
    expect(
      shouldInjectZeroDiffFinishNudge({
        enabled: true,
        state,
        turn: 2,
        maxTurns: 6,
        toolCallCount: 1,
      }),
    ).toBe(false);
  });
});

describe("zeroDiffFinishGate loop integration", () => {
  it("intercepts a zero-edit premature stop once, then lets the model edit & pass", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "src/math.ts"),
      "export function add(a: number, b: number) { return a - b; }\n",
      "utf8",
    );

    const model = new ScriptedModel([
      // Explore-ish read, then attempt to finish with zero edits.
      {
        output: "looking around",
        toolCalls: [
          {
            id: "r1",
            name: "read_file",
            arguments: { path: "src/math.ts" },
          },
        ],
      },
      // Premature finish → zero-diff nudge.
      { output: "looks fine to me", finishReason: "stop" },
      // After nudge: apply the real fix.
      {
        output: "patching",
        toolCalls: [
          {
            id: "e1",
            name: "edit_file",
            arguments: {
              path: "src/math.ts",
              old_string: "return a - b;",
              new_string: "return a + b;",
            },
          },
        ],
      },
      { output: "fixed", finishReason: "stop" },
    ]);

    const events: AgentToolLoopEvent[] = [];
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj_zdf",
      runId: "run_zdf_once",
      userPrompt: "fix the add function",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      contextCompactor: false,
      postEditVerifier: false,
      completionAndCheckpointGuard: false,
      zeroDiffFinishGate: true,
      budget: { maxTurns: 8 },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("completed");
    expect(result.zeroDiffNudgesTriggered).toBe(1);
    expect(
      events.filter((e) => e.kind === "zero_diff_finish_gate"),
    ).toHaveLength(1);

    // Nudge text appears as a trailing user message after the premature stop.
    const postNudge = model.requests[2]!;
    expect(
      postNudge.messages.some(
        (m) =>
          m.role === "user" &&
          m.content.includes(ZERO_DIFF_FINISH_NUDGE.slice(0, 40)),
      ),
    ).toBe(true);

    expect(readFileSync(join(root, "src/math.ts"), "utf8")).toContain(
      "return a + b;",
    );
    expect(result.fileDiffs.length).toBeGreaterThan(0);
    expect(result.finalOutput).toMatch(/fixed/i);
  });

  it("does not loop infinitely — capped at one nudge even if model keeps finishing empty", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");

    const model = new ScriptedModel([
      { output: "noop 1", finishReason: "stop" },
      { output: "noop 2 still empty", finishReason: "stop" },
      { output: "noop 3 accepted", finishReason: "stop" },
    ]);

    const events: AgentToolLoopEvent[] = [];
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj_zdf_cap",
      runId: "run_zdf_cap",
      userPrompt: "do something",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      contextCompactor: false,
      postEditVerifier: false,
      // Isolate V14-1 gate from V30 pre-finish (tested separately).
      completionAndCheckpointGuard: false,
      zeroDiffFinishGate: true,
      budget: { maxTurns: 6 },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("completed");
    expect(result.zeroDiffNudgesTriggered).toBe(1);
    expect(
      events.filter((e) => e.kind === "zero_diff_finish_gate"),
    ).toHaveLength(1);
    // After the single nudge, the second empty finish is accepted.
    expect(result.finalOutput).toMatch(/noop 2/i);
    expect(model.requests.length).toBe(2);
  });

  it("preserves exact existing behavior when zeroDiffFinishGate is false (default)", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");

    const model = new ScriptedModel([
      { output: "nothing to change", finishReason: "stop" },
    ]);

    const events: AgentToolLoopEvent[] = [];
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj_zdf_off",
      runId: "run_zdf_off",
      userPrompt: "noop",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      contextCompactor: false,
      postEditVerifier: false,
      completionAndCheckpointGuard: false,
      // default: zeroDiffFinishGate undefined/false
      budget: { maxTurns: 4 },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("completed");
    expect(result.zeroDiffNudgesTriggered).toBeUndefined();
    expect(
      events.filter((e) => e.kind === "zero_diff_finish_gate"),
    ).toHaveLength(0);
    expect(result.finalOutput).toMatch(/nothing to change/i);
    expect(model.requests).toHaveLength(1);
  });
});

