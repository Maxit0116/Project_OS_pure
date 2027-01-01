import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { CheckpointStore } from "../checkpoint/store.js";
import { runAgentToolLoop } from "../loop-engine.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopEvent,
  AgentToolLoopModel,
} from "../types.js";
import { CommandSandbox } from "./command-sandbox.js";
import { GitSnapshotGuard } from "./git-snapshot-guard.js";
import { resolveDurabilityHooks } from "./hooks.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function tempWorkspace(prefix = "atl-durability-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function initGitRepo(root: string): void {
  const run = (args: string[]) => {
    const result = spawnSync("git", args, {
      cwd: root,
      encoding: "utf8",
    });
    if (result.status !== 0) {
      throw new Error(
        `git ${args.join(" ")} failed: ${result.stderr || result.stdout}`,
      );
    }
  };
  run(["init"]);
  run(["config", "user.email", "test@example.com"]);
  run(["config", "user.name", "Test"]);
  writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
  run(["add", "-A"]);
  run(["commit", "-m", "init"]);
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

describe("resolveDurabilityHooks defaults", () => {
  it("keeps all durability hooks off by default", () => {
    const hooks = resolveDurabilityHooks({});
    expect(hooks.checkpoint.enabled).toBe(false);
    expect(hooks.stuckLoop.enabled).toBe(false);
    expect(hooks.subprocessWatchdog.enabled).toBe(false);
    expect(hooks.commandSandbox.enabled).toBe(false);
    expect(hooks.gitSnapshot.enabled).toBe(false);
  });

  it("arms soft command sandbox when enabled as true", () => {
    const hooks = resolveDurabilityHooks({ commandSandbox: true });
    expect(hooks.commandSandbox.enabled).toBe(true);
    expect(hooks.commandSandbox.strictness).toBe("soft");
  });
});

describe("AgentToolLoop live checkpoint + resume", () => {
  it("checkpoints each completed turn and resumes without duplicating side effects", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    const events: AgentToolLoopEvent[] = [];
    const stateDirectory = join(root, ".projectos", "runs", "run_ckpt");

    const firstModel = new ScriptedModel([
      {
        output: "edit",
        toolCalls: [
          {
            id: "call_edit_1",
            name: "edit_patch",
            arguments: {
              path: "src/a.ts",
              hunks: [{ oldText: "a = 1", newText: "a = 2" }],
            },
          },
        ],
        usage: { inputTokens: 10, outputTokens: 5 },
      },
      // Crash before this final answer would have been produced.
    ]);

    const first = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_ckpt",
      userPrompt: "bump a",
      model: firstModel,
      policy: policyForSrc(),
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      checkpoint: { enabled: true, stateDirectory },
      onEvent: (e) => events.push(e),
      budget: { maxTurns: 1 },
    });

    expect(first.status).toBe("budget_exhausted");
    expect(events.some((e) => e.kind === "checkpoint")).toBe(true);
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toContain("a = 2");

    const store = new CheckpointStore({
      runId: "run_ckpt",
      stateDirectory,
    });
    const snap = store.loadLatestSnapshot();
    expect(snap?.lastVerifiedStep).toBe(1);
    expect(snap?.completedSideEffectIds.length).toBeGreaterThan(0);

    // Resume: model asks for the same mutating edit again, then finishes.
    const resumeEvents: AgentToolLoopEvent[] = [];
    let editExecutions = 0;
    const resumeModel = new ScriptedModel([
      {
        output: "retry edit",
        toolCalls: [
          {
            id: "call_edit_1",
            name: "edit_patch",
            arguments: {
              path: "src/a.ts",
              hunks: [{ oldText: "a = 2", newText: "a = 3" }],
            },
          },
        ],
      },
      { output: "all done", finishReason: "stop" },
    ]);

    const resumed = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_ckpt",
      userPrompt: "bump a",
      model: resumeModel,
      policy: policyForSrc(),
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      checkpoint: {
        enabled: true,
        resume: true,
        stateDirectory,
      },
      onEvent: (e) => resumeEvents.push(e),
      budget: { maxTurns: 4 },
      tools: [
        {
          name: "edit_patch",
          description: "count executions",
          readOnly: false,
          parameters: { type: "object", properties: {} },
          async execute(args) {
            editExecutions += 1;
            const path = String(args.path ?? "src/a.ts");
            return {
              ok: true,
              content: `would edit ${path}`,
              fileDiffs: [{ path, diff: "@@ should-not-run @@" }],
            };
          },
        },
      ],
    });

    expect(
      resumeEvents.some((e) => e.kind === "checkpoint" && e.resumed === true),
    ).toBe(true);
    expect(resumed.durability?.resumedFromStep).toBe(1);
    // Duplicate call_edit_1 must be skipped — custom tool never runs.
    expect(editExecutions).toBe(0);
    const skipped = resumed.turns
      .flatMap((turn) => turn.toolCalls)
      .find((call) => call.callId === "call_edit_1");
    expect(skipped?.data?.skipped).toBe(true);
    // File stays at a=2 (skipped re-edit); final status completed.
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toContain("a = 2");
    expect(resumed.status).toBe("completed");
  });
});

describe("AgentToolLoop live stuck-loop breaker", () => {
  it("injects a recovery hint then halts with stopReason stuck_loop", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    const events: AgentToolLoopEvent[] = [];

    const failingEdit = {
      output: "edit",
      toolCalls: [
        {
          id: "c1",
          name: "edit_patch",
          arguments: {
            path: "src/a.ts",
            hunks: [{ oldText: "MISSING", newText: "x" }],
          },
        },
      ],
    };

    const model = new ScriptedModel([
      failingEdit,
      failingEdit,
      failingEdit, // threshold → reflect
      failingEdit,
      failingEdit,
      failingEdit, // re-accumulate → halt
      { output: "should not reach", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_stuck",
      userPrompt: "fix",
      model,
      policy: policyForSrc(),
      stuckLoop: {
        enabled: true,
        consecutiveFailureThreshold: 3,
        escalationBudget: 1,
      },
      onEvent: (e) => events.push(e),
      budget: { maxTurns: 10 },
    });

    const stuckEvents = events.filter((e) => e.kind === "stuck_loop");
    expect(stuckEvents.length).toBeGreaterThanOrEqual(1);
    expect(
      stuckEvents.some((e) => e.kind === "stuck_loop" && e.intervention.kind === "reflect"),
    ).toBe(true);
    expect(
      stuckEvents.some((e) => e.kind === "stuck_loop" && e.intervention.kind === "halt"),
    ).toBe(true);
    expect(result.status).toBe("failed");
    expect(result.stopReason).toBe("stuck_loop");
    expect(result.durability?.stuckLoopReport).toBeTruthy();

    // V17: recovery hint is a trailing user message (system+tools prefix must
    // stay byte-stable for KV-cache). Accept either role for older fixtures.
    const sawHint = model.requests.some((req) =>
      req.messages.some(
        (m) =>
          (m.role === "user" || m.role === "system") &&
          typeof m.content === "string" &&
          m.content.includes("Stuck-loop breaker"),
      ),
    );
    expect(sawHint).toBe(true);
  });
});

describe("AgentToolLoop live subprocess watchdog", () => {
  it("terminates a hung shell command via process-group watchdog", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    const events: AgentToolLoopEvent[] = [];

    const model = new ScriptedModel([
      {
        output: "hang",
        toolCalls: [
          {
            id: "c_sleep",
            name: "run_shell",
            arguments: {
              command: "sleep",
              args: ["30"],
              timeoutMs: 500,
              policyTool: "run_verification",
            },
          },
        ],
      },
      { output: "done after hang", finishReason: "stop" },
    ]);

    const started = Date.now();
    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_watchdog",
      userPrompt: "run sleep",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src"],
        }),
        allowedReadPaths: ["src"],
      },
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      subprocessWatchdog: {
        enabled: true,
        wallClockTimeoutMs: 400,
        idleTimeoutMs: 200,
        gracePeriodMs: 100,
      },
      onEvent: (e) => events.push(e),
      budget: { maxTurns: 3, maxWallClockMs: 15_000 },
    });
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(10_000);
    expect(result.status).toBe("completed");
    const toolResult = result.turns[0]?.toolCalls[0];
    expect(toolResult?.ok).toBe(false);
    expect(
      toolResult?.data?.timedOut === true ||
        toolResult?.data?.idleTimedOut === true ||
        String(toolResult?.content ?? "").includes("timeout"),
    ).toBe(true);
  }, 20_000);
});

describe("AgentToolLoop live command sandbox", () => {
  it("denies catastrophic commands under enforce strictness", async () => {
    const root = tempWorkspace();
    const events: AgentToolLoopEvent[] = [];
    const model = new ScriptedModel([
      {
        output: "danger",
        toolCalls: [
          {
            id: "c_rm",
            name: "run_shell",
            arguments: {
              command: "rm",
              args: ["-rf", "/"],
            },
          },
        ],
      },
      { output: "stopped", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_sandbox",
      userPrompt: "do not wipe",
      model,
      policy: policyForSrc(),
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      commandSandbox: { enabled: true, strictness: "enforce" },
      onEvent: (e) => events.push(e),
      budget: { maxTurns: 3 },
    });

    expect(result.status).toBe("completed");
    const toolResult = result.turns[0]?.toolCalls[0];
    expect(toolResult?.ok).toBe(false);
    // X13-B: live run_shell refuses via DestructiveCommandGuard before
    // CommandSandbox when the pattern is an unambiguous hard-block.
    expect(String(toolResult?.content ?? "")).toMatch(
      /destructive_command_|command_sandbox_deny|rm_rf_root|filesystem_root|recursive_delete/i,
    );
    expect(
      events.some((e) => e.kind === "command_sandbox" && e.blocked) ||
        /destructive_command_/.test(String(toolResult?.content ?? "")),
    ).toBe(true);
  });

  it("allows read-only commands under soft strictness", () => {
    const sandbox = new CommandSandbox({
      workspaceRoot: "/tmp/ws",
      strictness: "soft",
      runApprovalsResolved: true,
    });
    const verdict = sandbox.evaluate({ command: "ls", args: ["src"] });
    expect(verdict.blocked).toBe(false);
    expect(verdict.decision.decision).toBe("allow");
  });
});

describe("AgentToolLoop live git snapshot guard", () => {
  it("captures a pre-edit snapshot and rolls back on failure", async () => {
    const root = tempWorkspace("atl-snap-");
    initGitRepo(root);
    const events: AgentToolLoopEvent[] = [];

    const model = new ScriptedModel([
      {
        output: "edit then fail",
        toolCalls: [
          {
            id: "c_edit",
            name: "edit_patch",
            arguments: {
              path: "src/a.ts",
              hunks: [{ oldText: "a = 1", newText: "a = 99" }],
            },
          },
        ],
      },
    ]);

    // Force failure after the edit by exhausting turns without a final answer,
    // then rely on rollbackOnFailure for failed status — use a throwing model
    // on the second turn instead.
    let turn = 0;
    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "p1",
      runId: "run_snap",
      userPrompt: "mutate then fail",
      model: {
        async completeTurn(request) {
          turn += 1;
          if (turn === 1) {
            return model.completeTurn(request);
          }
          throw new Error("simulated coding failure");
        },
      },
      policy: policyForSrc(),
      gitSnapshot: {
        enabled: true,
        captureOnStart: true,
        rollbackOnFailure: true,
        snapshotId: "snap_test_1",
      },
      onEvent: (e) => events.push(e),
      budget: { maxTurns: 3 },
    });

    expect(events.some((e) => e.kind === "git_snapshot" && e.action === "captured")).toBe(
      true,
    );
    expect(result.status).toBe("failed");
    expect(events.some((e) => e.kind === "git_snapshot" && e.action === "rollback")).toBe(
      true,
    );
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toContain("a = 1");
    expect(result.durability?.gitSnapshot?.id).toBe("snap_test_1");
    expect(result.durability?.rollback?.snapshotId).toBe("snap_test_1");
  });

  it("exposes snapshot refs without rollback when rollbackOnFailure is false", async () => {
    const root = tempWorkspace("atl-snap-expose-");
    initGitRepo(root);
    const guard = new GitSnapshotGuard({
      workspaceRoot: root,
      snapshotId: "snap_expose",
    });
    const snap = guard.capture();
    expect(snap?.id).toBe("snap_expose");
    writeFileSync(join(root, "src/a.ts"), "export const a = 42;\n", "utf8");
    const diff = guard.diff();
    expect(diff?.clean).toBe(false);
    expect(guard.rollbackIfNeeded(false)).toBeNull();
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toContain("a = 42");
  });
});
