/**
 * V28 Track B — Clean-Context Architectural Diagnostician unit + loop tests.
 */

import { execSync } from "node:child_process";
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
import { assertPrefixCacheSafe } from "../model-tiering/prefix-stability.js";
import type {
  AgentLoopMessage,
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../types.js";
import {
  assertOpenAiCompatibleMessagePairing,
  pruneRevertedTurnsOnRollback,
} from "../watchdog/dead-end-rollback.js";
import {
  CLEAN_CONTEXT_DIAGNOSIS_SYSTEM_PROMPT,
  DIAGNOSIS_MAX_DIFF_CHARS,
  DIAGNOSIS_MAX_FAILING_OUTPUT_CHARS,
  DIAGNOSIS_MAX_OUTPUT_TOKENS,
  DIAGNOSIS_MAX_WORKSPACE_FILES,
  appendDiagnosisToFreshStartMessage,
  buildCleanContextDiagnosisMessages,
  buildPostRollbackPivotBrief,
  formatDiagnosisForRollbackMessage,
  listWorkspaceFilesForDiagnosis,
  parseDiagnosisBullets,
  runCleanContextDiagnosis,
  truncateBounded,
  type CleanContextDiagnosisInput,
} from "./clean-context-diagnostician.js";

class CaptureModel implements AgentToolLoopModel {
  readonly requests: AgentModelTurnRequest[] = [];
  constructor(
    private readonly response: AgentModelTurnResponse | (() => AgentModelTurnResponse),
  ) {}
  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    this.requests.push(request);
    return typeof this.response === "function" ? this.response() : this.response;
  }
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

const roots: string[] = [];

function tempWorkspace(prefix = "pos-v28-diag-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  return root;
}

function initGitRepo(root: string): void {
  execSync("git init", { cwd: root, stdio: "ignore" });
  execSync('git config user.email "v28@test.local"', {
    cwd: root,
    stdio: "ignore",
  });
  execSync('git config user.name "V28 Test"', { cwd: root, stdio: "ignore" });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "lock.ts"), "export const lock = 1;\n", "utf8");
  writeFileSync(join(root, "src", "pool.ts"), "export const pool = 1;\n", "utf8");
  // Intentionally failing official test so edit→fail cycles latch.
  writeFileSync(
    join(root, "test.mjs"),
    "import assert from 'node:assert';\nassert.equal(1, 2, 'deadlock timeout in pool.acquire()');\n",
    "utf8",
  );
  execSync("git add -A && git commit -m init", { cwd: root, stdio: "ignore" });
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function sampleInput(
  overrides: Partial<CleanContextDiagnosisInput> = {},
): CleanContextDiagnosisInput {
  return {
    taskPrompt:
      "Fix the async lock deadlock in the worker pool — prefer pool.ts invariants over lock.ts micro-edits.",
    revertedDiffSummary:
      "--- a/src/lock.ts\n+++ b/src/lock.ts\n@@ -1 +1 @@\n-export const lock = 1;\n+export const lock = 2; // retry spin\n",
    restoredPaths: ["src/lock.ts"],
    failingOutput: "AssertionError: deadlock timeout in pool.acquire()",
    workspaceFiles: ["src/lock.ts", "src/pool.ts", "test.mjs"],
    ...overrides,
  };
}

describe("V28 clean-context diagnostician — message construction", () => {
  it("builds a CLEAN 2-message context (system + single user brief)", () => {
    const messages = buildCleanContextDiagnosisMessages(sampleInput());
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toBe(CLEAN_CONTEXT_DIAGNOSIS_SYSTEM_PROMPT);
    expect(messages[1]?.role).toBe("user");
    const user = messages[1]!.content;
    expect(user).toContain("## Original task");
    expect(user).toContain("async lock deadlock");
    expect(user).toContain("## Reverted files");
    expect(user).toContain("src/lock.ts");
    expect(user).toContain("## Reverted diff summary");
    expect(user).toContain("retry spin");
    expect(user).toContain("## Latest failing output");
    expect(user).toContain("deadlock timeout");
    expect(user).toContain("## Workspace files");
    expect(user).toContain("src/pool.ts");
    // Zero tunnel-vision history leakage.
    expect(user).not.toMatch(/tool_call|assistant said|previous turn/i);
    expect(messages.every((m) => m.role === "system" || m.role === "user")).toBe(
      true,
    );
  });

  it("truncates diff / failing output / file list to bounded budgets", () => {
    const hugeDiff = "x".repeat(DIAGNOSIS_MAX_DIFF_CHARS + 500);
    const hugeFail = "y".repeat(DIAGNOSIS_MAX_FAILING_OUTPUT_CHARS + 200);
    const manyFiles = Array.from({ length: 80 }, (_, i) => `f${i}.ts`);
    const messages = buildCleanContextDiagnosisMessages(
      sampleInput({
        revertedDiffSummary: hugeDiff,
        failingOutput: hugeFail,
        workspaceFiles: manyFiles,
      }),
    );
    const user = messages[1]!.content;
    expect(user).toContain("…[truncated");
    expect(user.match(/^- f\d+\.ts$/gm)?.length ?? 0).toBeLessThanOrEqual(
      DIAGNOSIS_MAX_WORKSPACE_FILES,
    );
    const { text: d } = truncateBounded(hugeDiff, DIAGNOSIS_MAX_DIFF_CHARS);
    expect(d.length).toBeLessThan(hugeDiff.length);
  });

  it("lists workspace files with the 40-path cap", () => {
    const root = tempWorkspace();
    mkdirSync(join(root, "src"), { recursive: true });
    for (let i = 0; i < 50; i += 1) {
      writeFileSync(join(root, "src", `f${i}.ts`), `export const n = ${i};\n`);
    }
    const files = listWorkspaceFilesForDiagnosis(root);
    expect(files.length).toBeLessThanOrEqual(DIAGNOSIS_MAX_WORKSPACE_FILES);
    expect(files.every((p) => !p.includes("node_modules"))).toBe(true);
  });
});

describe("V28 clean-context diagnostician — parse + format", () => {
  it("parses 3 bullet lines", () => {
    const bullets = parseDiagnosisBullets(
      [
        "- Root cause: symptom fixed in lock.ts instead of pool coordinator",
        "- Wrong layer/file: src/lock.ts (should have inspected src/pool.ts)",
        "- Pivot plan: restore acquire/release invariant in pool.ts; leave lock.ts alone",
      ].join("\n"),
    );
    expect(bullets).toHaveLength(3);
    expect(bullets[0]).toMatch(/Root cause/i);
    expect(bullets[2]).toMatch(/pool\.ts/i);
  });

  it("formats diagnosis for trailing rollback message", () => {
    const text = formatDiagnosisForRollbackMessage([
      "Root cause: wrong layer",
      "Wrong layer/file: lock.ts",
      "Pivot plan: fix pool.ts",
    ]);
    expect(text).toContain("Clean-context architectural diagnosis");
    expect(text).toContain("Pivot plan: fix pool.ts");
    expect(
      appendDiagnosisToFreshStartMessage("Dead-end rollback: restored.", text),
    ).toContain("Pivot plan");
  });

  it("buildPostRollbackPivotBrief includes reverted files, diagnosis, and inspect-fresh instruction", () => {
    const diagnosis = formatDiagnosisForRollbackMessage([
      "Root cause: wrong layer",
      "Wrong layer/file: lock.ts",
      "Pivot plan: fix pool.ts",
    ]);
    const brief = buildPostRollbackPivotBrief({
      restoredPaths: ["src/lock.ts"],
      failureSignature: "AssertionError: deadlock timeout in pool.acquire()",
      diagnosisText: diagnosis,
      backend: "git",
      editFailCycles: 3,
      deadEndBreakerTriggers: 0,
    });
    expect(brief).toMatch(/Dead-end rollback/i);
    expect(brief).toContain("src/lock.ts");
    expect(brief).toContain("What was tried & reverted");
    expect(brief).toContain("deadlock timeout");
    expect(brief).toContain("Clean-context architectural diagnosis");
    expect(brief).toMatch(/Pivot plan: fix pool\.ts/);
    expect(brief).toMatch(/Inspect the relevant caller\/coordinator files FRESH/i);
    expect(brief).toMatch(/DIFFERENT approach/i);
  });
});

describe("V29 pruneRevertedTurnsOnRollback — unit", () => {
  function longDeadEndTranscript(): AgentLoopMessage[] {
    const system = { role: "system" as const, content: "SYSTEM_PROMPT_V29" };
    const task = {
      role: "user" as const,
      content: "Fix async lock deadlock in pool.ts",
    };
    const mid: AgentLoopMessage[] = [];
    for (let i = 0; i < 6; i += 1) {
      mid.push({
        role: "assistant",
        content: "",
        toolCalls: [
          {
            id: `call_${i}`,
            name: i % 2 === 0 ? "edit_file" : "bash",
            arguments: { path: "src/lock.ts" },
          },
        ],
      });
      mid.push({
        role: "tool",
        toolCallId: `call_${i}`,
        content:
          i % 2 === 0
            ? "edited lock.ts"
            : "AssertionError: deadlock timeout",
        isError: i % 2 === 1,
      });
    }
    return [system, task, ...mid];
  }

  it("prunes to [system, originalUserTask, pivotBrief] with byte-identical prefix", () => {
    const before = longDeadEndTranscript();
    expect(before.length).toBeGreaterThan(10);
    const pairingBefore = assertOpenAiCompatibleMessagePairing(before);
    expect(pairingBefore.ok).toBe(true);

    const systemContent = before[0]!.content;
    const userContent = before[1]!.content;
    const pivot = buildPostRollbackPivotBrief({
      restoredPaths: ["src/lock.ts"],
      failureSignature: "deadlock timeout",
      diagnosisText: formatDiagnosisForRollbackMessage([
        "Root cause: symptom in lock.ts",
        "Wrong layer/file: src/lock.ts",
        "Pivot plan: inspect pool.ts acquire ordering",
      ]),
      backend: "git",
    });

    const after = pruneRevertedTurnsOnRollback(before, pivot);
    expect(after).toHaveLength(3);
    expect(after[0]?.role).toBe("system");
    expect(after[1]?.role).toBe("user");
    expect(after[2]?.role).toBe("user");
    expect(after[0]?.content).toBe(systemContent);
    expect(after[1]?.content).toBe(userContent);
    expect(after[2]?.content).toBe(pivot);
    // Byte-identical KV-cache prefix (same string values as pre-prune).
    expect(after[0]?.content === before[0]?.content).toBe(true);
    expect(after[1]?.content === before[1]?.content).toBe(true);

    const pairingAfter = assertOpenAiCompatibleMessagePairing(after);
    expect(pairingAfter.ok).toBe(true);
    expect(after.some((m) => m.role === "tool")).toBe(false);
    expect(after.some((m) => m.role === "assistant")).toBe(false);
  });

  it("still prunes cleanly when diagnosis is empty (graceful fallback)", () => {
    const before = longDeadEndTranscript();
    const pivot = buildPostRollbackPivotBrief({
      restoredPaths: ["src/lock.ts"],
      failureSignature: "fail",
      backend: "snapshot",
    });
    expect(pivot).not.toMatch(/Clean-context architectural diagnosis/i);
    const after = pruneRevertedTurnsOnRollback(before, pivot);
    expect(after).toHaveLength(3);
    expect(after[2]?.content).toBe(pivot);
    expect(assertOpenAiCompatibleMessagePairing(after).ok).toBe(true);
  });

  it("detects broken tool_call/tool_result pairing", () => {
    const broken: AgentLoopMessage[] = [
      { role: "system", content: "s" },
      { role: "user", content: "u" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "x1", name: "bash", arguments: {} }],
      },
      // missing tool result for x1 — orphan call
    ];
    const result = assertOpenAiCompatibleMessagePairing(broken);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/unpaired|x1/);

    const orphanTool: AgentLoopMessage[] = [
      { role: "system", content: "s" },
      { role: "user", content: "u" },
      { role: "tool", toolCallId: "ghost", content: "orphan" },
    ];
    const orphan = assertOpenAiCompatibleMessagePairing(orphanTool);
    expect(orphan.ok).toBe(false);
  });
});

describe("V28 clean-context diagnostician — model invocation", () => {
  it("invokes the model with tools:[] , maxOutputTokens=600, CLEAN 2-message context", async () => {
    const model = new CaptureModel({
      output: [
        "- Root cause: tunnel-vision edits in lock.ts",
        "- Wrong layer/file: src/lock.ts vs src/pool.ts",
        "- Pivot plan: fix acquire ordering in pool.ts",
      ].join("\n"),
      finishReason: "stop",
    });
    const result = await runCleanContextDiagnosis(sampleInput(), { model });
    expect(result.used).toBe(true);
    expect(result.diagnosisText).toMatch(/pool\.ts/i);
    expect(model.requests).toHaveLength(1);
    const req = model.requests[0]!;
    expect(req.tools).toEqual([]);
    expect(req.maxOutputTokens).toBe(DIAGNOSIS_MAX_OUTPUT_TOKENS);
    expect(req.messages).toHaveLength(2);
    expect(req.messages[0]?.role).toBe("system");
    expect(req.messages[0]?.content).toBe(CLEAN_CONTEXT_DIAGNOSIS_SYSTEM_PROMPT);
    expect(req.messages[1]?.role).toBe("user");
    expect(req.messages.some((m) => m.role === "assistant")).toBe(false);
    expect(req.messages.some((m) => m.role === "tool")).toBe(false);
  });

  it("never throws on model error / timeout — used=false", async () => {
    const model: AgentToolLoopModel = {
      async completeTurn() {
        throw new Error("boom");
      },
    };
    const result = await runCleanContextDiagnosis(sampleInput(), {
      model,
      timeoutMs: 50,
    });
    expect(result.used).toBe(false);
    expect(result.skipped).toBe(true);
    expect(result.diagnosisText).toBe("");
  });

  it("times out a hanging model without crashing", async () => {
    const model: AgentToolLoopModel = {
      async completeTurn() {
        await new Promise(() => {
          /* never resolves */
        });
        return { output: "late", finishReason: "stop" };
      },
    };
    const result = await runCleanContextDiagnosis(sampleInput(), {
      model,
      timeoutMs: 40,
    });
    expect(result.used).toBe(false);
    expect(result.skipReason).toBe("timeout");
  });
});

describe("V28 loop integration — diagnosis on dead-end rollback", () => {
  it("invokes diagnostician with CLEAN context and injects diagnosis into trailing user message while keeping KV prefix byte-identical", async () => {
    const root = tempWorkspace();
    initGitRepo(root);

    let diagnoseCalls = 0;
    let diagnoseInput: CleanContextDiagnosisInput | null = null;

    // Scripted path: 3 edit→fail cycles via edit_file + failing bash, then stop.
    const responses: AgentModelTurnResponse[] = [];
    for (let i = 0; i < 3; i += 1) {
      responses.push({
        output: "",
        finishReason: "tool_calls",
        toolCalls: [
          {
            id: `e${i}`,
            name: "edit_file",
            arguments: {
              path: "src/lock.ts",
              old_string: i === 0 ? "export const lock = 1;" : `export const lock = ${i + 1};`,
              new_string: `export const lock = ${i + 2};`,
            },
          },
        ],
      });
      responses.push({
        output: "",
        finishReason: "tool_calls",
        toolCalls: [
          {
            id: `b${i}`,
            name: "bash",
            arguments: {
              // Official repo test runner so V27.1 latch counts edit→fail.
              command: "node --test test.mjs",
            },
          },
        ],
      });
    }
    responses.push({ output: "pivoted", finishReason: "stop" });
    const model = new ScriptedModel(responses);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "v28",
      runId: "v28_diag",
      userPrompt:
        "Fix async lock deadlock — inspect pool.ts coordinator, not lock.ts alone.",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src", "."],
        }),
        allowedReadPaths: ["src", ".", "test.mjs"],
      },
      permissionRules: [{ effect: "allow", tool: "shell" }],
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      deadEndCircuitBreaker: {
        enabled: true,
        identicalEditThreshold: 99,
        repetitiveBashThreshold: 99,
        zeroEditExit0SoftThreshold: 99,
        zeroEditExit0HardThreshold: 99,
      },
      deadEndRollback: {
        enabled: true,
        editFailCycleThreshold: 3,
        breakerTriggerThreshold: 99,
      },
      cleanContextRollbackDiagnosis: {
        enabled: true,
        diagnose: (input) => {
          diagnoseCalls += 1;
          diagnoseInput = input;
          // Assert clean brief shape (no coding history fields).
          expect(input.taskPrompt).toContain("async lock deadlock");
          expect(input.restoredPaths.length).toBeGreaterThan(0);
          return {
            diagnosisText: formatDiagnosisForRollbackMessage([
              "Root cause: symptom patched in lock.ts",
              "Wrong layer/file: src/lock.ts (need src/pool.ts)",
              "Pivot plan: fix acquire/release ordering in pool.ts",
            ]),
            used: true,
            durationMs: 1,
          };
        },
      },
      postEditVerifier: false,
      zeroDiffFinishGate: false,
      contextCompactor: false,
      contextCompaction: false,
      budget: { maxTurns: 20, maxWallClockMs: 60_000 },
    });

    expect(result.deadEndRollbacks ?? 0).toBe(1);
    expect(diagnoseCalls).toBe(1);
    expect(diagnoseInput).not.toBeNull();
    expect(result.rollbackDiagnosisUsed).toBe(true);

    // Trailing user message carries diagnosis; system+initial user prefix stable.
    const firstSystem = model.requests[0]?.messages.find(
      (m) => m.role === "system",
    )?.content;
    expect(typeof firstSystem).toBe("string");
    expect(() => assertPrefixCacheSafe(String(firstSystem))).not.toThrow();

    const firstUser = model.requests[0]?.messages.find((m) => m.role === "user")
      ?.content;
    expect(typeof firstUser).toBe("string");

    for (let i = 1; i < model.requests.length; i += 1) {
      const sys = model.requests[i]?.messages.find((m) => m.role === "system")
        ?.content;
      expect(sys).toBe(firstSystem);
      const users = model.requests[i]?.messages.filter((m) => m.role === "user") ?? [];
      // Initial user prompt (first user message in the transcript) stays identical.
      expect(users[0]?.content).toBe(firstUser);
    }

    // V29: after rollback the next model turn must see a pruned transcript:
    // [system, originalUserTask, pivotBrief] — drastically shorter, no tool spam.
    const postRollbackReq = model.requests.find((r) =>
      r.messages.some(
        (m) =>
          m.role === "user" &&
          /Dead-end rollback/i.test(m.content) &&
          /Clean-context architectural diagnosis/i.test(m.content),
      ),
    );
    expect(postRollbackReq).toBeTruthy();
    const pruned = postRollbackReq!.messages;
    expect(pruned).toHaveLength(3);
    expect(pruned[0]?.role).toBe("system");
    expect(pruned[1]?.role).toBe("user");
    expect(pruned[2]?.role).toBe("user");
    expect(pruned[0]?.content).toBe(firstSystem);
    expect(pruned[1]?.content).toBe(firstUser);
    expect(pruned[2]?.content).toMatch(/pool\.ts/i);
    expect(pruned[2]?.content).toMatch(/Inspect the relevant caller\/coordinator files FRESH/i);
    expect(pruned.some((m) => m.role === "tool")).toBe(false);
    expect(assertOpenAiCompatibleMessagePairing(pruned).ok).toBe(true);

    // Pre-rollback turns grew well past 3 messages (edit/fail history).
    const preRollbackLens = model.requests
      .slice(0, model.requests.indexOf(postRollbackReq!))
      .map((r) => r.messages.length);
    expect(Math.max(0, ...preRollbackLens)).toBeGreaterThan(3);

    const trailing = pruned[2]?.content;
    expect(trailing).toBeTruthy();
    expect(trailing).toMatch(/pool\.ts/i);
    expect(trailing).toMatch(/DIFFERENT approach/i);
  }, 90_000);

  it("keeps default fresh-start message when diagnostician throws/times out", async () => {
    const root = tempWorkspace();
    initGitRepo(root);

    const responses: AgentModelTurnResponse[] = [];
    for (let i = 0; i < 3; i += 1) {
      responses.push({
        output: "",
        finishReason: "tool_calls",
        toolCalls: [
          {
            id: `e${i}`,
            name: "edit_file",
            arguments: {
              path: "src/lock.ts",
              old_string:
                i === 0 ? "export const lock = 1;" : `export const lock = ${i + 1};`,
              new_string: `export const lock = ${i + 2};`,
            },
          },
        ],
      });
      responses.push({
        output: "",
        finishReason: "tool_calls",
        toolCalls: [
          {
            id: `b${i}`,
            name: "bash",
            arguments: {
              command: "node --test test.mjs",
            },
          },
        ],
      });
    }
    responses.push({ output: "done", finishReason: "stop" });
    const model = new ScriptedModel(responses);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "v28",
      runId: "v28_diag_fail",
      userPrompt: "Fix deadlock",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src", "."],
        }),
        allowedReadPaths: ["src", ".", "test.mjs"],
      },
      permissionRules: [{ effect: "allow", tool: "shell" }],
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      // Breaker must stay armed — rollback observe/maybeRollback live under it.
      deadEndCircuitBreaker: {
        enabled: true,
        identicalEditThreshold: 99,
        repetitiveBashThreshold: 99,
        zeroEditExit0SoftThreshold: 99,
        zeroEditExit0HardThreshold: 99,
      },
      deadEndRollback: {
        enabled: true,
        editFailCycleThreshold: 3,
        breakerTriggerThreshold: 99,
      },
      cleanContextRollbackDiagnosis: {
        enabled: true,
        diagnose: async () => {
          throw new Error("diagnostician exploded");
        },
      },
      postEditVerifier: false,
      zeroDiffFinishGate: false,
      contextCompactor: false,
      contextCompaction: false,
      budget: { maxTurns: 20, maxWallClockMs: 60_000 },
    });

    // Rollback still succeeds; diagnosis not used — but V29 still prunes.
    expect(result.deadEndRollbacks ?? 0).toBe(1);
    expect(result.rollbackDiagnosisUsed).toBeUndefined();

    const postRollbackReq = model.requests.find((r) =>
      r.messages.some(
        (m) => m.role === "user" && /Dead-end rollback/i.test(m.content),
      ),
    );
    expect(postRollbackReq).toBeTruthy();
    const pruned = postRollbackReq!.messages;
    expect(pruned).toHaveLength(3);
    expect(pruned[0]?.role).toBe("system");
    expect(pruned[1]?.role).toBe("user");
    expect(pruned[2]?.role).toBe("user");
    expect(assertOpenAiCompatibleMessagePairing(pruned).ok).toBe(true);

    const trailing = pruned[2]?.content;
    expect(trailing).toBeTruthy();
    expect(trailing).toMatch(/DIFFERENT approach/i);
    expect(trailing).toMatch(/Inspect the relevant caller\/coordinator files FRESH/i);
    expect(trailing).not.toMatch(/Clean-context architectural diagnosis/i);
  }, 90_000);

  it("opt-out via cleanContextRollbackDiagnosis:false skips diagnostician", async () => {
    const root = tempWorkspace();
    initGitRepo(root);
    let diagnoseCalls = 0;

    const responses: AgentModelTurnResponse[] = [];
    for (let i = 0; i < 3; i += 1) {
      responses.push({
        output: "",
        finishReason: "tool_calls",
        toolCalls: [
          {
            id: `e${i}`,
            name: "edit_file",
            arguments: {
              path: "src/lock.ts",
              old_string:
                i === 0 ? "export const lock = 1;" : `export const lock = ${i + 1};`,
              new_string: `export const lock = ${i + 2};`,
            },
          },
        ],
      });
      responses.push({
        output: "",
        finishReason: "tool_calls",
        toolCalls: [
          {
            id: `b${i}`,
            name: "bash",
            arguments: {
              command: "node --test test.mjs",
            },
          },
        ],
      });
    }
    responses.push({ output: "done", finishReason: "stop" });
    const model = new ScriptedModel(responses);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "v28",
      runId: "v28_diag_off",
      userPrompt: "Fix deadlock",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src", "."],
        }),
        allowedReadPaths: ["src", ".", "test.mjs"],
      },
      permissionRules: [{ effect: "allow", tool: "shell" }],
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      deadEndCircuitBreaker: {
        enabled: true,
        identicalEditThreshold: 99,
        repetitiveBashThreshold: 99,
        zeroEditExit0SoftThreshold: 99,
        zeroEditExit0HardThreshold: 99,
      },
      deadEndRollback: {
        enabled: true,
        editFailCycleThreshold: 3,
        breakerTriggerThreshold: 99,
      },
      cleanContextRollbackDiagnosis: false,
      postEditVerifier: false,
      zeroDiffFinishGate: false,
      contextCompactor: false,
      contextCompaction: false,
      budget: { maxTurns: 20, maxWallClockMs: 60_000 },
    });

    expect(result.deadEndRollbacks ?? 0).toBe(1);
    expect(diagnoseCalls).toBe(0);
    expect(result.rollbackDiagnosisUsed).toBeUndefined();
  }, 90_000);
});
