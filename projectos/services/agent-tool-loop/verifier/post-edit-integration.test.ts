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
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopEvent,
  AgentToolLoopModel,
} from "../types.js";
import type {
  CleanContextDiffVerifierInput,
  CleanContextDiffVerifierResult,
  VerificationReport,
} from "./types.js";
import {
  canInjectPostEditRepair,
  resolvePostEditVerifier,
  shouldRunPostEditVerifier,
} from "./hook.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-postedit-"));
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

function policyForSrc() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src"],
    }),
    allowedReadPaths: ["src"],
  };
}

function failingTscReport(): VerificationReport {
  return {
    passed: false,
    typecheckErrors: [
      {
        path: "src/types.ts",
        line: 12,
        column: 5,
        code: "TS2375",
        message:
          "Type '{ flag: undefined; }' is not assignable with 'exactOptionalPropertyTypes: true'.",
        severity: "error",
      },
    ],
    testFailures: [],
    diffSummary: {
      changedFiles: ["src/types.ts"],
      unifiedDiff: "+flag: undefined\n",
      truncated: false,
      source: "workspace_fallback",
    },
    durationMs: 20,
  };
}

function cleanReport(): VerificationReport {
  return {
    passed: true,
    typecheckErrors: [],
    testFailures: [],
    diffSummary: {
      changedFiles: ["src/types.ts"],
      unifiedDiff: "+export type Opts = { flag?: boolean };\n",
      truncated: false,
      source: "workspace_fallback",
    },
    durationMs: 15,
  };
}

describe("resolvePostEditVerifier / caps", () => {
  it("defaults off and resolves maxRepairRounds (V11-1 default 1)", () => {
    expect(resolvePostEditVerifier({}).enabled).toBe(false);
    expect(resolvePostEditVerifier({ postEditVerifier: true }).maxRepairRounds).toBe(
      1,
    );
    expect(
      resolvePostEditVerifier({
        postEditVerifier: { maxRepairRounds: 2 },
      }).maxRepairRounds,
    ).toBe(2);
  });

  it("caps infinite repair via canInjectPostEditRepair", () => {
    expect(
      canInjectPostEditRepair({
        repairRoundsUsed: 2,
        maxRepairRounds: 2,
        turn: 3,
        maxTurns: 12,
      }),
    ).toBe(false);
    expect(
      canInjectPostEditRepair({
        repairRoundsUsed: 0,
        maxRepairRounds: 2,
        turn: 12,
        maxTurns: 12,
      }),
    ).toBe(false);
    expect(
      shouldRunPostEditVerifier({
        enabled: true,
        editCount: 1,
        repairRoundsUsed: 99,
        maxRepairRounds: 2,
        turn: 5,
        maxTurns: 12,
        toolCallCount: 0,
      }),
    ).toBe(true); // still invoke gate; injection separately capped
  });

  it("V11-1: fires when workspaceChanged even if editCount is 0", () => {
    expect(
      shouldRunPostEditVerifier({
        enabled: true,
        editCount: 0,
        workspaceChanged: true,
        repairRoundsUsed: 0,
        maxRepairRounds: 1,
        turn: 3,
        maxTurns: 12,
        toolCallCount: 0,
      }),
    ).toBe(true);
    expect(
      shouldRunPostEditVerifier({
        enabled: true,
        editCount: 0,
        workspaceChanged: false,
        repairRoundsUsed: 0,
        maxRepairRounds: 1,
        turn: 3,
        maxTurns: 12,
        toolCallCount: 0,
      }),
    ).toBe(false);
  });
});

describe("postEditVerifier loop integration", () => {
  it("deterministic tsc miss triggers 1-shot repair then succeeds", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "types.ts"), "export type Opts = {};\n");

    let verifyCalls = 0;
    const events: AgentToolLoopEvent[] = [];
    const model = new ScriptedModel([
      {
        output: "editing",
        toolCalls: [
          {
            id: "c1",
            name: "write_file",
            arguments: {
              path: "src/types.ts",
              contents:
                "export type Opts = { flag?: boolean };\nexport const o: Opts = { flag: undefined };\n",
            },
          },
        ],
      },
      { output: "tests passed, done", finishReason: "stop" },
      {
        output: "fixed exactOptionalPropertyTypes",
        toolCalls: [
          {
            id: "c2",
            name: "write_file",
            arguments: {
              path: "src/types.ts",
              contents: "export type Opts = { flag?: boolean };\n",
            },
          },
        ],
      },
      { output: "all green", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-tsc-repair",
      userPrompt:
        "Fix types for exactOptionalPropertyTypes; tsc --noEmit must pass.",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      budget: { maxTurns: 8, maxWallClockMs: 30_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 1,
        runTests: false,
        cleanContextCritic: false,
        runVerification: async () => {
          verifyCalls += 1;
          return verifyCalls === 1 ? failingTscReport() : cleanReport();
        },
      },
      onEvent: (e) => events.push(e),
    });

    expect(result.status).toBe("completed");
    expect(verifyCalls).toBe(2);
    const repairEvents = events.filter(
      (e) =>
        e.kind === "post_edit_verifier" && e.phase === "repair_injected",
    );
    expect(repairEvents).toHaveLength(1);
    expect(repairEvents[0]).toMatchObject({
      kind: "post_edit_verifier",
      phase: "repair_injected",
      repairRound: 1,
      maxRepairRounds: 1,
    });
    // Repair prompt landed in a subsequent model request.
    const repairRequest = model.requests.find((req) =>
      req.messages.some(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          m.content.includes("TS2375"),
      ),
    );
    expect(repairRequest).toBeDefined();
    const approved = events.filter(
      (e) => e.kind === "post_edit_verifier" && e.phase === "approved",
    );
    expect(approved.length).toBeGreaterThanOrEqual(1);
  });

  it("clean-context critic sees ONLY task+diff+report and can force repair", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "index.ts"), "export {};\n");

    const criticInputs: CleanContextDiffVerifierInput[] = [];
    const events: AgentToolLoopEvent[] = [];
    let verifyCalls = 0;
    let criticCalls = 0;

    const model = new ScriptedModel([
      {
        output: "edit barrel",
        toolCalls: [
          {
            id: "c1",
            name: "write_file",
            arguments: {
              path: "src/index.ts",
              contents: "export { foo } from './foo.ts';\n",
            },
          },
        ],
      },
      { output: "done without migrate export", finishReason: "stop" },
      {
        output: "add migrate export",
        toolCalls: [
          {
            id: "c2",
            name: "write_file",
            arguments: {
              path: "src/index.ts",
              contents:
                "export { foo } from './foo.ts';\nexport { migrate } from './migrate.ts';\n",
            },
          },
        ],
      },
      { output: "exports complete", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-critic",
      userPrompt:
        "Keep public exports in src/index.ts including migrate from migrate.ts.",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      // Isolate DiffVerifier clean-context critic from X6/X7 runtime/mid-run critics.
      capabilityBridge: false,
      cleanContextMidRunCritic: false,
      budget: { maxTurns: 8, maxWallClockMs: 30_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 2,
        runTests: false,
        cleanContextCritic: true,
        runVerification: async () => {
          verifyCalls += 1;
          return cleanReport();
        },
        reviewDiff: async (input) => {
          criticCalls += 1;
          criticInputs.push(input);
          if (criticCalls === 1) {
            const out: CleanContextDiffVerifierResult = {
              verdict: "needs_repair",
              repairInstructions: [
                "src/index.ts:1: missing barrel re-export of migrate (acceptance: Keep public exports including migrate)",
              ],
              durationMs: 5,
            };
            return out;
          }
          return {
            verdict: "approve",
            repairInstructions: [],
            durationMs: 3,
          };
        },
      },
      onEvent: (e) => events.push(e),
    });

    expect(result.status).toBe("completed");
    expect(verifyCalls).toBeGreaterThanOrEqual(2);
    expect(criticCalls).toBe(2);
    expect(criticInputs).toHaveLength(2);
    // Critic input must carry task + diff + report only (structurally).
    expect(criticInputs[0]?.taskRequirements).toContain("migrate");
    expect(criticInputs[0]?.diffSummary.changedFiles.length).toBeGreaterThan(0);
    expect(criticInputs[0]?.report.passed).toBe(true);

    const criticEvents = events.filter(
      (e) => e.kind === "post_edit_verifier" && e.phase === "clean_context",
    );
    expect(criticEvents[0]).toMatchObject({
      verdict: "needs_repair",
    });
    const repair = events.find(
      (e): e is Extract<AgentToolLoopEvent, { kind: "post_edit_verifier" }> =>
        e.kind === "post_edit_verifier" && e.phase === "repair_injected",
    );
    expect(repair?.repairInstructions?.[0]).toMatch(/migrate/);
  });

  it("maxRepairRounds prevents infinite repair loops", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");

    let verifyCalls = 0;
    const events: AgentToolLoopEvent[] = [];
    // Model keeps claiming done; verifier always fails.
    const model = new ScriptedModel([
      {
        output: "edit",
        toolCalls: [
          {
            id: "c1",
            name: "write_file",
            arguments: {
              path: "src/a.ts",
              contents: "export const a = 2;\n",
            },
          },
        ],
      },
      { output: "done1", finishReason: "stop" },
      { output: "done2", finishReason: "stop" },
      { output: "done3", finishReason: "stop" },
      { output: "done4", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-cap",
      userPrompt: "Bump a to 2; keep types green.",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      budget: { maxTurns: 10, maxWallClockMs: 30_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 2,
        runTests: false,
        runVerification: async () => {
          verifyCalls += 1;
          return failingTscReport();
        },
      },
      onEvent: (e) => events.push(e),
    });

    expect(result.status).toBe("completed");
    const repairs = events.filter(
      (e): e is Extract<AgentToolLoopEvent, { kind: "post_edit_verifier" }> =>
        e.kind === "post_edit_verifier" && e.phase === "repair_injected",
    );
    expect(repairs).toHaveLength(2);
    expect(verifyCalls).toBeGreaterThanOrEqual(2);
    // Must not keep injecting forever — final stop after cap.
    expect(repairs.every((e) => e.repairRound <= 2)).toBe(true);
  });

  it("V11-1: triggers on write_file AND records verifierMetrics", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");

    let verifyCalls = 0;
    const model = new ScriptedModel([
      {
        output: "edit",
        toolCalls: [
          {
            id: "c1",
            name: "write_file",
            arguments: {
              path: "src/a.ts",
              contents: "export const a = 2;\n",
            },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-v11-metrics",
      userPrompt: "Bump a.",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      contextCompactor: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      budget: { maxTurns: 6, maxWallClockMs: 20_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 1,
        runTests: false,
        runVerification: async () => {
          verifyCalls += 1;
          return cleanReport();
        },
      },
    });

    expect(result.status).toBe("completed");
    expect(verifyCalls).toBe(1);
    expect(result.verifierMetrics).toEqual({
      checksRun: 1,
      failuresCaught: 0,
      repairsSucceeded: 0,
      tscSkippedCount: 0,
    });
  });

  it("V11-1: triggers when workspaceChanged via git dirty without editCount", async () => {
    const root = tempWorkspace();
    // Seed a tracked file via git so porcelain shows dirty after bash write.
    const { execFileSync } = await import("node:child_process");
    execFileSync("git", ["init"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "v11@test"], {
      cwd: root,
      stdio: "ignore",
    });
    execFileSync("git", ["config", "user.name", "v11"], {
      cwd: root,
      stdio: "ignore",
    });
    writeFileSync(join(root, "src", "leak.ts"), "export const x = 1;\n");
    execFileSync("git", ["add", "src/leak.ts"], { cwd: root, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "seed"], {
      cwd: root,
      stdio: "ignore",
    });

    let verifyCalls = 0;
    const model = new ScriptedModel([
      {
        output: "mutate via bash",
        toolCalls: [
          {
            id: "b1",
            name: "bash",
            arguments: {
              command:
                "printf '%s\\n' 'export const x = 2;' > src/leak.ts",
            },
          },
        ],
      },
      { output: "tests ok, done", finishReason: "stop" },
      {
        output: "repair TS2412",
        toolCalls: [
          {
            id: "b2",
            name: "bash",
            arguments: { command: "echo repaired" },
          },
        ],
      },
      { output: "all green", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-bash-dirty",
      userPrompt: "Fix leak via shell.",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src"],
        }),
        allowedReadPaths: ["src"],
      },
      // Stub bash: mutates workspace WITHOUT returning fileDiffs (the V10 miss).
      includeBuiltins: false,
      tools: [
        {
          name: "bash",
          description: "stub bash that rewrites a tracked file",
          readOnly: false,
          parameters: {
            type: "object",
            properties: { command: { type: "string" } },
            required: ["command"],
            additionalProperties: false,
          },
          async execute(args) {
            const command =
              typeof args.command === "string" ? args.command : "";
            if (command.includes("src/leak.ts")) {
              writeFileSync(
                join(root, "src", "leak.ts"),
                "export const x = 2;\n",
              );
            }
            return {
              ok: true,
              content: JSON.stringify({ ok: true, exitCode: 0, stdout: "ok" }),
            };
          },
        },
      ],
      codingDiscipline: false,
      contextCompactor: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      budget: { maxTurns: 8, maxWallClockMs: 30_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 1,
        runTests: false,
        runVerification: async () => {
          verifyCalls += 1;
          if (verifyCalls === 1) {
            return {
              ...failingTscReport(),
              typecheckErrors: [
                {
                  path: "packages/scheduler/cancel.ts",
                  line: 47,
                  column: 3,
                  code: "TS2412",
                  message:
                    "Type 'string' is not assignable with exactOptionalPropertyTypes.",
                  severity: "error",
                },
              ],
            };
          }
          return cleanReport();
        },
      },
    });

    // After bash mutates the tracked file, final answer must arm DiffVerifier
    // even though editCount/fileDiffs stayed empty.
    expect(verifyCalls).toBeGreaterThanOrEqual(1);
    expect(result.verifierMetrics?.checksRun).toBeGreaterThanOrEqual(1);
    expect(result.verifierMetrics?.failuresCaught).toBeGreaterThanOrEqual(1);
    const repair = result.events.find(
      (e) =>
        e.kind === "post_edit_verifier" && e.phase === "repair_injected",
    );
    expect(repair).toBeDefined();
  });

  it("V12-2: triggers on pure-bash edit in non-git temp workspace via mtime fingerprint", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "migrate.ts"), "export const v = 1;\n");

    let verifyCalls = 0;
    const model = new ScriptedModel([
      {
        output: "mutate via bash heredoc",
        toolCalls: [
          {
            id: "b1",
            name: "bash",
            arguments: {
              command:
                "cat <<'EOF' > src/migrate.ts\nexport const v = 2;\nEOF",
            },
          },
        ],
      },
      { output: "migration done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-nongit-bash",
      userPrompt: "Apply schema migration via shell.",
      model,
      policy: policyForSrc(),
      includeBuiltins: false,
      tools: [
        {
          name: "bash",
          description: "stub bash that rewrites a file (no fileDiffs)",
          readOnly: false,
          parameters: {
            type: "object",
            properties: { command: { type: "string" } },
            required: ["command"],
            additionalProperties: false,
          },
          async execute() {
            writeFileSync(
              join(root, "src", "migrate.ts"),
              "export const v = 2;\n",
            );
            return {
              ok: true,
              content: JSON.stringify({ ok: true, exitCode: 0, stdout: "ok" }),
            };
          },
        },
      ],
      codingDiscipline: false,
      contextCompactor: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      budget: { maxTurns: 6, maxWallClockMs: 20_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 0,
        runTests: false,
        runVerification: async () => {
          verifyCalls += 1;
          return cleanReport();
        },
      },
    });

    expect(result.status).toBe("completed");
    expect(verifyCalls).toBeGreaterThanOrEqual(1);
    expect(result.verifierMetrics?.checksRun).toBeGreaterThanOrEqual(1);
  });

  it("V12-2: records verifierMetrics on max_turns budget exit after edits", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");

    let verifyCalls = 0;
    const model = new ScriptedModel([
      {
        output: "edit",
        toolCalls: [
          {
            id: "c1",
            name: "write_file",
            arguments: {
              path: "src/a.ts",
              contents: "export const a = 2;\n",
            },
          },
        ],
      },
      {
        output: "keep going",
        toolCalls: [
          {
            id: "c2",
            name: "write_file",
            arguments: {
              path: "src/a.ts",
              contents: "export const a = 3;\n",
            },
          },
        ],
      },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-budget-final",
      userPrompt: "Edit until budget.",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      contextCompactor: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      budget: { maxTurns: 2, maxWallClockMs: 20_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 0,
        runTests: false,
        runVerification: async () => {
          verifyCalls += 1;
          return cleanReport();
        },
      },
    });

    expect(result.status).toBe("budget_exhausted");
    expect(result.stopReason).toBe("max_turns");
    expect(verifyCalls).toBeGreaterThanOrEqual(1);
    expect(result.verifierMetrics).toEqual({
      checksRun: verifyCalls,
      failuresCaught: 0,
      repairsSucceeded: 0,
      tscSkippedCount: 0,
    });
  });

  it("clean pass adds zero extra model turns when already green", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src", "ok.ts"), "export const ok = false;\n");

    let verifyCalls = 0;
    const model = new ScriptedModel([
      {
        output: "edit",
        toolCalls: [
          {
            id: "c1",
            name: "write_file",
            arguments: {
              path: "src/ok.ts",
              contents: "export const ok = true;\n",
            },
          },
        ],
      },
      { output: "all good", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "p",
      runId: "r-clean",
      userPrompt: "Touch ok.ts.",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      budget: { maxTurns: 6, maxWallClockMs: 20_000 },
      postEditVerifier: {
        enabled: true,
        maxRepairRounds: 2,
        runTests: false,
        cleanContextCritic: false,
        runVerification: async () => {
          verifyCalls += 1;
          return cleanReport();
        },
      },
    });

    expect(result.status).toBe("completed");
    expect(verifyCalls).toBe(1);
    // 1 tool turn + 1 final stop = 2 model requests; no repair turn.
    expect(model.requests).toHaveLength(2);
    expect(result.turns).toHaveLength(2);
  });
});
