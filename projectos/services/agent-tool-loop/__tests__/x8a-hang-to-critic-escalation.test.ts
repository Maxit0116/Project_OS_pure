/**
 * X8-A Fix 2 — Hang-to-Critic Escalation.
 *
 * After testHangKill + 2 consecutive non-mutating bash probes without a
 * source edit, immediately escalate to Clean-Context Critic (deadlock
 * hypothesis) while keeping cachePrefixStable / system prefix intact.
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
  CLEAN_CONTEXT_CRITIC_MARKER,
  CLEAN_CONTEXT_HANG_CRITIC_SYSTEM_PROMPT,
  buildCleanContextCriticMessages,
} from "../clean-context-mid-run-critic.js";
import {
  HANG_PROBE_ESCALATION_THRESHOLD,
  createHangToCriticState,
  noteHangKill,
  noteNonMutatingBashProbe,
  noteSourceEditForHangEscalation,
  shouldEscalateHangToCleanContextCritic,
} from "../hang-to-critic-escalation.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolDefinition,
  AgentToolLoopModel,
} from "../types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x8a-hang-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "src/lock.ts"),
    [
      "export async function withLock(fn) {",
      "  // Missing unlock on error path — deadlock under contention.",
      "  await mutex.acquire();",
      "  return fn();",
      "}",
      "",
    ].join("\n"),
    "utf8",
  );
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x8a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x8a"], {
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

/** Deterministic bash stub that can emit hang kills / probe results. */
function createScriptedBashTool(
  script: Array<{
    hang?: boolean;
    commandEcho?: boolean;
  }>,
): AgentToolDefinition {
  let i = 0;
  return {
    name: "bash",
    description: "scripted bash",
    readOnly: false,
    parameters: {
      type: "object",
      properties: {
        command: { type: "string" },
      },
      required: ["command"],
      additionalProperties: false,
    },
    async execute(args) {
      const step = script[i] ?? {};
      i += 1;
      const command =
        typeof args.command === "string" ? args.command : "(none)";
      if (step.hang) {
        return {
          ok: false,
          isError: true,
          content: JSON.stringify(
            {
              ok: false,
              exitCode: null,
              output: `[TEST_HANG_DETECTED:wall] killed after hang on ${command}`,
              testHangDetected: true,
              testHangKills: 1,
              hangDiagnostic: `timeout waiting for ${command}`,
              hangReason: "wall",
            },
            null,
            2,
          ),
          data: {
            ok: false,
            exitCode: null,
            testHangDetected: true,
            testHangKills: 1,
            hangDiagnostic: `timeout waiting for ${command}`,
            hangReason: "wall",
            bashEditDetected: false,
            mutatedFiles: [],
          },
        };
      }
      return {
        ok: true,
        content: JSON.stringify(
          {
            ok: true,
            exitCode: 0,
            output: step.commandEcho ? `probe:${command}` : "ok",
            bashEditDetected: false,
            mutatedFiles: [],
          },
          null,
          2,
        ),
        data: {
          ok: true,
          exitCode: 0,
          bashEditDetected: false,
          mutatedFiles: [],
        },
      };
    },
  };
}

describe("X8-A hang-to-critic gate helpers", () => {
  it("escalates only after hang kill + ≥2 non-mutating probes", () => {
    const state = createHangToCriticState();
    expect(
      shouldEscalateHangToCleanContextCritic({ state }),
    ).toBe(false);

    noteHangKill({
      state,
      command: "node --test test.ts",
      excerpt: "TEST_HANG_DETECTED wall",
    });
    expect(state.testHangKills).toBe(1);
    expect(
      shouldEscalateHangToCleanContextCritic({ state }),
    ).toBe(false);

    noteNonMutatingBashProbe({ state });
    expect(
      shouldEscalateHangToCleanContextCritic({ state }),
    ).toBe(false);

    noteNonMutatingBashProbe({ state });
    expect(state.consecutiveNonMutatingProbesAfterHang).toBe(
      HANG_PROBE_ESCALATION_THRESHOLD,
    );
    expect(
      shouldEscalateHangToCleanContextCritic({ state }),
    ).toBe(true);

    // Source edit resets the probe spin.
    noteSourceEditForHangEscalation({
      state,
      paths: ["src/lock.ts"],
    });
    expect(state.consecutiveNonMutatingProbesAfterHang).toBe(0);
    expect(
      shouldEscalateHangToCleanContextCritic({ state }),
    ).toBe(false);
  });

  it("builds hang-focused critic messages with zero conversation history", () => {
    const messages = buildCleanContextCriticMessages({
      failingAssertionOutput: "Hung test/build command: node --test",
      sourceFilePath: "src/lock.ts",
      sourceSlice: "export async function withLock() {}",
      antiPatterns: [
        "Hang kill ×1",
        "Probe spin without edit",
        "Need deadlock hypothesis",
      ],
      hangContext: {
        hungCommand: "node --test test.ts",
        hangExcerpt: "[TEST_HANG_DETECTED:wall] timeout",
        modifiedFiles: ["src/lock.ts"],
      },
    });
    expect(messages).toHaveLength(2);
    expect(messages[0]?.content).toBe(CLEAN_CONTEXT_HANG_CRITIC_SYSTEM_PROMPT);
    expect(messages[1]?.content).toContain("Hung test/build command");
    expect(messages[1]?.content).toContain("node --test test.ts");
    expect(messages[1]?.content).toContain("src/lock.ts");
    expect(messages[1]?.content).not.toContain("bloated prior turn");
  });
});

describe("X8-A live loop hang→critic escalation", () => {
  it("fires critic immediately after hang kill + 2 probe turns; keeps prefix stable", async () => {
    const root = tempWorkspace();
    let criticCalls = 0;
    const criticSeen: unknown[] = [];
    const critic = vi.fn(async (input) => {
      criticCalls += 1;
      criticSeen.push(input);
      return {
        diagnosisText:
          `${CLEAN_CONTEXT_CRITIC_MARKER} Clean-context root-cause diagnosis (zero prior turns):\n` +
          `- Deadlock: withLock acquires mutex but never releases on throw\n` +
          `- Missing invariant: every acquire must pair with release in finally\n` +
          `Act on this invariant — do not re-anchor on the failed assumption.`,
        used: true,
        durationMs: 1,
      };
    });

    const model = new ScriptedModel([
      {
        output: "edit lock",
        toolCalls: [
          {
            id: "e1",
            name: "write_file",
            arguments: {
              path: "src/lock.ts",
              contents:
                "export async function withLock(fn) {\n" +
                "  await mutex.acquire();\n" +
                "  return fn();\n" +
                "}\n",
            },
          },
        ],
      },
      {
        output: "run hanging test",
        toolCalls: [
          {
            id: "h1",
            name: "bash",
            arguments: { command: "node --test test.ts" },
          },
        ],
      },
      {
        output: "probe 1",
        toolCalls: [
          {
            id: "p1",
            name: "bash",
            arguments: { command: "ps aux | grep node" },
          },
        ],
      },
      {
        output: "probe 2",
        toolCalls: [
          {
            id: "p2",
            name: "bash",
            arguments: { command: "cat /tmp/debug.log" },
          },
        ],
      },
      { output: "after critic", finishReason: "stop" },
    ]);

    const frozen = "X8A_HANG_CRITIC_FROZEN_SYSTEM";
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x8a_hang",
      userPrompt: "Fix async lock deadlock in src/lock.ts",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      tools: [
        createScriptedBashTool([
          { hang: true },
          { commandEcho: true },
          { commandEcho: true },
        ]),
      ],
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      zeroDiffFinishGate: false,
      repoBootstrap: false,
      adaptiveTurnPressure: true,
      editOscillationBreaker: false,
      capabilityBridge: false,
      postEditVerifier: false,
      cleanContextMidRunCritic: {
        enabled: true,
        // Keep oscillation path off; hang path must fire without turn floor.
        turnFloor: 99,
        oscillationThreshold: 99,
        breakerThreshold: 99,
        critic,
      },
      budget: { maxTurns: 10 },
      systemPrompt: frozen,
    });

    expect(result.status).toBe("completed");
    expect(criticCalls).toBe(1);
    expect(result.cleanContextCriticTriggers ?? 0).toBe(1);

    const criticInput = criticSeen[0] as {
      hangContext?: {
        hungCommand?: string;
        hangExcerpt?: string;
        modifiedFiles?: string[];
      };
      failingAssertionOutput?: string;
    };
    expect(criticInput.hangContext?.hungCommand).toMatch(/node --test/);
    expect(criticInput.hangContext?.hangExcerpt ?? "").toMatch(/timeout|HANG/i);
    expect(criticInput.hangContext?.modifiedFiles).toContain("src/lock.ts");
    expect(JSON.stringify(criticInput)).not.toContain(frozen);
    expect(JSON.stringify(criticInput)).not.toContain("after critic");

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
  });
});
