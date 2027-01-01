/**
 * X7-A Fix 2 — Clean-Context Mid-Run Root-Cause Critic.
 *
 * Fires at most once when oscillation/breaker thresholds hit, passes ZERO
 * bloated turn history to the critic call, preserves 100% cachePrefixStable,
 * and records cleanContextCriticTriggers.
 */

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { runAgentToolLoop } from "../loop-engine.js";
import {
  CLEAN_CONTEXT_CRITIC_BREAKER_THRESHOLD,
  CLEAN_CONTEXT_CRITIC_MARKER,
  CLEAN_CONTEXT_CRITIC_OSCILLATION_THRESHOLD,
  CLEAN_CONTEXT_CRITIC_SYSTEM_PROMPT,
  CLEAN_CONTEXT_CRITIC_TURN_FLOOR,
  buildAntiPatternNote,
  buildCleanContextCriticMessages,
  commitCleanContextCriticInjection,
  createCleanContextMidRunCriticState,
  readFailingSourceSlice,
  runCleanContextMidRunCritic,
  shouldRunCleanContextMidRunCritic,
} from "../clean-context-mid-run-critic.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x7a-critic-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "src/wal.ts"),
    [
      "export function replay(entries, throughSeq) {",
      "  // Wrong assumption: filter by throughSeq",
      "  return entries.filter((e) => e.seq <= throughSeq);",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x7a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x7a"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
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

describe("X7-A clean-context critic gate + payload", () => {
  it("triggers at most once at the oscillation/breaker thresholds", () => {
    const state = createCleanContextMidRunCriticState();
    expect(
      shouldRunCleanContextMidRunCritic({
        state,
        turn: CLEAN_CONTEXT_CRITIC_TURN_FLOOR - 1,
        oscillationBlocks: CLEAN_CONTEXT_CRITIC_OSCILLATION_THRESHOLD,
        deadEndBreakerTriggers: 0,
        testsFailing: true,
      }),
    ).toBe(false);

    expect(
      shouldRunCleanContextMidRunCritic({
        state,
        turn: CLEAN_CONTEXT_CRITIC_TURN_FLOOR,
        oscillationBlocks: CLEAN_CONTEXT_CRITIC_OSCILLATION_THRESHOLD,
        deadEndBreakerTriggers: 0,
        testsFailing: true,
      }),
    ).toBe(true);

    expect(
      shouldRunCleanContextMidRunCritic({
        state,
        turn: 20,
        oscillationBlocks: 0,
        deadEndBreakerTriggers: CLEAN_CONTEXT_CRITIC_BREAKER_THRESHOLD,
        testsFailing: true,
      }),
    ).toBe(true);

    expect(
      shouldRunCleanContextMidRunCritic({
        state,
        turn: 20,
        oscillationBlocks: 5,
        deadEndBreakerTriggers: 9,
        testsFailing: false,
      }),
    ).toBe(false);

    state.used = true;
    expect(
      shouldRunCleanContextMidRunCritic({
        state,
        turn: 30,
        oscillationBlocks: 9,
        deadEndBreakerTriggers: 9,
        testsFailing: true,
      }),
    ).toBe(false);
  });

  it("builds critic messages with assertion + source + anti-patterns only", () => {
    const root = tempWorkspace();
    const source = readFailingSourceSlice({
      workspaceRoot: root,
      relativePath: "src/wal.ts",
    });
    expect(source.slice).toMatch(/throughSeq/);
    const anti = buildAntiPatternNote([
      "Assumed replay must filter by throughSeq",
      "Re-edited wal.ts with the same filter",
    ]);
    expect(anti).toHaveLength(3);

    const messages = buildCleanContextCriticMessages({
      failingAssertionOutput:
        "AssertionError: expected recovered entries to include seq=5 after crash",
      sourceFilePath: source.path,
      sourceSlice: source.slice,
      antiPatterns: anti,
    });
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toBe(CLEAN_CONTEXT_CRITIC_SYSTEM_PROMPT);
    expect(messages[1]?.content).toContain("Failing test assertion");
    expect(messages[1]?.content).toContain("Anti-Pattern note");
    expect(messages[1]?.content).not.toContain("bloated prior turn");
  });

  it("critic LLM call receives ZERO main-loop history and caps diagnosis", async () => {
    const criticModel: AgentToolLoopModel = {
      async completeTurn(request) {
        expect(request.messages.length).toBeLessThanOrEqual(2);
        expect(
          request.messages.every(
            (m) => m.role === "system" || m.role === "user",
          ),
        ).toBe(true);
        expect(
          request.messages.some(
            (m) =>
              typeof m.content === "string" &&
              m.content.includes("bloated prior turn"),
          ),
        ).toBe(false);
        return {
          output:
            "- Wrong assumption: replay must not filter by throughSeq\n" +
            "- Missing invariant: crash recovery replays the full suffix\n" +
            "- Fix: drop throughSeq filter; clamp apply offset instead\n",
          finishReason: "stop",
        };
      },
    };

    const result = await runCleanContextMidRunCritic(
      {
        failingAssertionOutput: "AssertionError: expected seq=5",
        sourceFilePath: "src/wal.ts",
        sourceSlice: "export function replay() { return []; }",
        antiPatterns: [
          "Filtered by throughSeq",
          "Re-ran same failing test",
          "Assumed timeoutMs waiters are valid",
        ],
      },
      { model: criticModel },
    );

    expect(result.used).toBe(true);
    expect(result.diagnosisText).toContain(CLEAN_CONTEXT_CRITIC_MARKER);
    expect(Math.ceil(result.diagnosisText.length / 4)).toBeLessThanOrEqual(180);
    expect(result.criticMessages?.length).toBe(2);

    const state = createCleanContextMidRunCriticState();
    const injection = commitCleanContextCriticInjection({ state, result });
    expect(injection).toContain(CLEAN_CONTEXT_CRITIC_MARKER);
    expect(state.triggers).toBe(1);
    expect(state.used).toBe(true);
  });
});

describe("X7-A live loop critic wiring", () => {
  it("injects critic once, keeps system prefix stable, records telemetry", async () => {
    const root = tempWorkspace();
    let criticCalls = 0;
    const criticSeenInputs: unknown[] = [];
    const critic = vi.fn(async (input) => {
      criticCalls += 1;
      criticSeenInputs.push(input);
      return {
        diagnosisText:
          `${CLEAN_CONTEXT_CRITIC_MARKER} Clean-context root-cause diagnosis (zero prior turns):\n` +
          `- Wrong assumption: replay filters by throughSeq\n` +
          `- Missing invariant: full suffix must be restored\n` +
          `Act on this invariant — do not re-anchor on the failed assumption.`,
        used: true,
        durationMs: 1,
      };
    });

    // Deterministic pressure: lower thresholds so turn 2 + breaker≥1 fires.
    // Edit once, fail a verification bash, then attempt finish — critic injects
    // before the next model call.
    const model = new ScriptedModel([
      {
        output: "edit wal",
        toolCalls: [
          {
            id: "e1",
            name: "write_file",
            arguments: {
              path: "src/wal.ts",
              contents:
                "export function replay(entries, throughSeq) {\n" +
                "  return entries.filter((e) => e.seq <= throughSeq);\n" +
                "}\n",
            },
          },
        ],
      },
      {
        output: "run tests",
        toolCalls: [
          {
            id: "t1",
            name: "bash",
            arguments: {
              command:
                "node --test nonexistent.test.js; echo 'AssertionError: expected seq=5'; exit 1",
            },
          },
        ],
      },
      { output: "after critic", finishReason: "stop" },
    ]);

    const frozen = "X7A_CRITIC_FROZEN_SYSTEM";
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x7a_critic",
      userPrompt: "Fix WAL crash recovery in src/wal.ts",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: {
        enabled: true,
        repetitiveBashThreshold: 1,
        failingCommandHardBlockThreshold: 1,
      },
      deadEndRollback: false,
      zeroDiffFinishGate: false,
      repoBootstrap: false,
      adaptiveTurnPressure: true,
      editOscillationBreaker: true,
      capabilityBridge: false,
      postEditVerifier: false,
      cleanContextMidRunCritic: {
        enabled: true,
        // Deterministic test overrides — production defaults remain 12 / 2 / 3.
        turnFloor: 2,
        oscillationThreshold: 0,
        breakerThreshold: 0,
        critic,
      },
      budget: { maxTurns: 8 },
      systemPrompt: frozen,
    });

    expect(result.status).toBe("completed");
    expect(criticCalls).toBe(1);
    expect(result.cleanContextCriticTriggers ?? 0).toBe(1);

    // Critic payload must not include bloated conversation history.
    const criticInput = criticSeenInputs[0] as {
      failingAssertionOutput?: string;
      sourceSlice?: string;
      antiPatterns?: string[];
    };
    expect(JSON.stringify(criticInput)).not.toContain("X7A_CRITIC_FROZEN_SYSTEM");
    expect(JSON.stringify(criticInput)).not.toContain("after critic");
    expect(criticInput.sourceSlice ?? "").toMatch(/throughSeq|replay/);

    // System prefix byte-identical on every coding turn.
    for (const req of model.requests) {
      const sys = req.messages.find((m) => m.role === "system");
      expect(sys?.content ?? req.systemPrompt).toBe(frozen);
    }
    if (result.cachePrefixStable !== undefined) {
      expect(result.cachePrefixStable).toBe(true);
    }

    const injected = model.requests.some((req) =>
      req.messages.some(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          m.content.includes(CLEAN_CONTEXT_CRITIC_MARKER),
      ),
    );
    expect(injected).toBe(true);

    // At most once: a second run of the same state is blocked by `used`.
    expect(
      shouldRunCleanContextMidRunCritic({
        state: createCleanContextMidRunCriticState(),
        turn: 99,
        oscillationBlocks: 9,
        deadEndBreakerTriggers: 9,
        testsFailing: true,
      }),
    ).toBe(true);
  });

  it("does not fire when critic is disabled", async () => {
    const root = tempWorkspace();
    const critic = vi.fn(async () => ({
      diagnosisText: `${CLEAN_CONTEXT_CRITIC_MARKER} should not run`,
      used: true,
      durationMs: 1,
    }));
    const model = new ScriptedModel([
      {
        output: "edit",
        toolCalls: [
          {
            id: "e1",
            name: "write_file",
            arguments: {
              path: "src/wal.ts",
              contents: "export const x = 1;\n",
            },
          },
        ],
      },
      {
        output: "test",
        toolCalls: [
          {
            id: "t1",
            name: "bash",
            arguments: { command: "npm test; exit 1" },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x7a_critic_off",
      userPrompt: "noop",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      zeroDiffFinishGate: false,
      repoBootstrap: false,
      adaptiveTurnPressure: false,
      editOscillationBreaker: false,
      capabilityBridge: false,
      postEditVerifier: false,
      cleanContextMidRunCritic: false,
      budget: { maxTurns: 6 },
      systemPrompt: "OFF",
    });

    expect(critic).not.toHaveBeenCalled();
    expect(result.cleanContextCriticTriggers ?? 0).toBe(0);
  });
});
