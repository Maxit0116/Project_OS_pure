import {
  existsSync,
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
import { runAgentToolLoop } from "../loop-engine.js";
import { listIsolatedWorktrees } from "../sandbox/worktree-manager.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopEvent,
  AgentToolLoopModel,
  AgentToolLoopOptions,
} from "../types.js";
import {
  detectFileOverlapConflicts,
  partitionChildBudget,
  resolveDelegationConfig,
  SubagentWorktreeCoordinator,
} from "./index.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function runGit(cwd: string, args: string[]): void {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || "git failed");
  }
}

function initRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "atl-dlg-"));
  roots.push(root);
  runGit(root, ["init"]);
  runGit(root, ["config", "user.email", "test@example.com"]);
  runGit(root, ["config", "user.name", "Test"]);
  mkdirSync(join(root, "src/module-a"), { recursive: true });
  mkdirSync(join(root, "src/module-b"), { recursive: true });
  writeFileSync(join(root, "src/module-a/index.ts"), "export const a = 1;\n", "utf8");
  writeFileSync(join(root, "src/module-b/index.ts"), "export const b = 1;\n", "utf8");
  writeFileSync(join(root, "src/shared.ts"), "export const shared = 0;\n", "utf8");
  writeFileSync(join(root, "README.md"), "readme\n", "utf8");
  runGit(root, ["add", "."]);
  runGit(root, ["commit", "-m", "init"]);
  return root;
}

function policyForSrc() {
  return {
    ...writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["src"],
    }),
    allowedReadPaths: ["src", "README.md"],
  };
}

class ScriptedModel implements AgentToolLoopModel {
  private index = 0;
  readonly requests: AgentModelTurnRequest[] = [];

  constructor(private readonly responses: AgentModelTurnResponse[]) {}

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

/** Routes child models by matching a marker embedded in the user prompt. */
class RoutingModel implements AgentToolLoopModel {
  constructor(
    private readonly parent: AgentToolLoopModel,
    private readonly children: Map<string, AgentToolLoopModel>,
  ) {}

  async completeTurn(
    request: AgentModelTurnRequest,
  ): Promise<AgentModelTurnResponse> {
    for (const [marker, model] of this.children) {
      if (request.userPrompt.includes(marker)) {
        return model.completeTurn(request);
      }
    }
    return this.parent.completeTurn(request);
  }
}

describe("V5-3 sub-agent delegation", () => {
  it("resolves delegation config defaults", () => {
    expect(resolveDelegationConfig(undefined).enabled).toBe(false);
    expect(resolveDelegationConfig(true)).toMatchObject({
      enabled: true,
      maxParallel: 3,
      maxDepth: 1,
      depth: 0,
    });
    expect(
      resolveDelegationConfig({ maxParallel: 2, maxDepth: 2, depth: 1 }),
    ).toMatchObject({
      enabled: true,
      maxParallel: 2,
      maxDepth: 2,
      depth: 1,
    });
  });

  it("detects overlapping changed files across sibling patches", () => {
    const overlap = detectFileOverlapConflicts([
      { id: "a", changedFiles: ["src/a.ts", "src/shared.ts"] },
      { id: "b", changedFiles: ["src/b.ts", "src/shared.ts"] },
    ]);
    expect(overlap.conflictFiles).toEqual(["src/shared.ts"]);
    expect(overlap.conflictingTaskIds).toEqual(["a", "b"]);
  });

  it("delegates a read-only research sub-agent and returns a summary", async () => {
    const root = initRepo();
    const events: AgentToolLoopEvent[] = [];

    const researchChild = new ScriptedModel([
      {
        output: "reading",
        toolCalls: [
          {
            id: "r1",
            name: "read_file",
            arguments: { path: "src/module-a/index.ts" },
          },
        ],
        usage: { inputTokens: 10, outputTokens: 4 },
      },
      {
        output: "module-a exports const a = 1",
        finishReason: "stop",
        usage: { inputTokens: 12, outputTokens: 8 },
      },
    ]);

    const parent = new ScriptedModel([
      {
        output: "delegate research",
        toolCalls: [
          {
            id: "d1",
            name: "delegate_subtask",
            arguments: {
              id: "research-a",
              mode: "research",
              prompt: "RESEARCH_MARKER: summarize module-a",
            },
          },
        ],
      },
      { output: "parent done", finishReason: "stop" },
    ]);

    const model = new RoutingModel(
      parent,
      new Map([["RESEARCH_MARKER", researchChild]]),
    );

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_research",
      runId: "run_research",
      userPrompt: "Research module-a",
      model,
      policy: policyForSrc(),
      budget: { maxTurns: 6, maxToolCalls: 20 },
      delegation: {
        resolveChildModel: (task) =>
          task.prompt.includes("RESEARCH_MARKER") ? researchChild : undefined,
      },
      onEvent: (event) => events.push(event),
    });

    expect(result.status).toBe("completed");
    const toolResult = result.turns[0]?.toolCalls.find(
      (call) => call.toolName === "delegate_subtask",
    );
    expect(toolResult?.ok).toBe(true);
    const payload = JSON.parse(toolResult!.content) as {
      ok: boolean;
      results: Array<{ mode: string; status: string; summary: string; applied?: boolean }>;
    };
    expect(payload.ok).toBe(true);
    expect(payload.results).toHaveLength(1);
    expect(payload.results[0]?.mode).toBe("research");
    expect(payload.results[0]?.status).toBe("completed");
    expect(payload.results[0]?.summary).toContain("module-a");
    expect(payload.results[0]?.applied).toBe(false);

    // Parent workspace unchanged.
    expect(readFileSync(join(root, "src/module-a/index.ts"), "utf8")).toBe(
      "export const a = 1;\n",
    );

    const started = events.filter(
      (e) => e.kind === "subagent_delegation" && e.action === "started",
    );
    expect(started.length).toBeGreaterThanOrEqual(1);
  });

  it("runs parallel coding sub-agents in isolated worktrees and merges non-overlapping edits", async () => {
    const root = initRepo();

    const childA = new ScriptedModel([
      {
        output: "edit a",
        toolCalls: [
          {
            id: "a1",
            name: "edit_patch",
            arguments: {
              path: "src/module-a/index.ts",
              hunks: [{ oldText: "export const a = 1;", newText: "export const a = 42;" }],
            },
          },
        ],
      },
      { output: "module-a updated to 42", finishReason: "stop" },
    ]);
    const childB = new ScriptedModel([
      {
        output: "edit b",
        toolCalls: [
          {
            id: "b1",
            name: "edit_patch",
            arguments: {
              path: "src/module-b/index.ts",
              hunks: [{ oldText: "export const b = 1;", newText: "export const b = 99;" }],
            },
          },
        ],
      },
      { output: "module-b updated to 99", finishReason: "stop" },
    ]);

    const parent = new ScriptedModel([
      {
        output: "fan out",
        toolCalls: [
          {
            id: "d1",
            name: "delegate_subtask",
            arguments: {
              subtasks: [
                {
                  id: "code-a",
                  mode: "coding",
                  prompt: "CHILD_A: bump module-a",
                  ownedPaths: ["src/module-a"],
                },
                {
                  id: "code-b",
                  mode: "coding",
                  prompt: "CHILD_B: bump module-b",
                  ownedPaths: ["src/module-b"],
                },
              ],
            },
          },
        ],
      },
      { output: "merged", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_parallel",
      runId: "run_parallel",
      userPrompt: "Parallel edits",
      model: parent,
      policy: policyForSrc(),
      budget: { maxTurns: 8, maxToolCalls: 30, maxWallClockMs: 60_000 },
      delegation: {
        maxParallel: 3,
        resolveChildModel: (task) => {
          if (task.id === "code-a") return childA;
          if (task.id === "code-b") return childB;
          return undefined;
        },
      },
    });

    expect(result.status).toBe("completed");
    const toolResult = result.turns[0]?.toolCalls.find(
      (call) => call.toolName === "delegate_subtask",
    );
    expect(toolResult?.ok).toBe(true);
    const payload = JSON.parse(toolResult!.content) as {
      ok: boolean;
      results: Array<{
        id: string;
        status: string;
        applied?: boolean;
        changedFiles: string[];
      }>;
    };
    expect(payload.ok).toBe(true);
    expect(payload.results.every((r) => r.status === "completed")).toBe(true);
    expect(payload.results.every((r) => r.applied === true)).toBe(true);

    expect(readFileSync(join(root, "src/module-a/index.ts"), "utf8")).toBe(
      "export const a = 42;\n",
    );
    expect(readFileSync(join(root, "src/module-b/index.ts"), "utf8")).toBe(
      "export const b = 99;\n",
    );

    // Worktrees torn down.
    const active = listIsolatedWorktrees(root).filter((w) => w.status === "active");
    expect(active).toHaveLength(0);
  });

  it("detects same-file conflicts across coding children and leaves the parent untouched", async () => {
    const root = initRepo();
    const beforeA = readFileSync(join(root, "src/shared.ts"), "utf8");

    // Two children intentionally given overlapping ownedPaths prefixes that both
    // cover shared.ts — ownership fence rejects before spawn.
    const parentOverlapFence = new ScriptedModel([
      {
        output: "conflict batch",
        toolCalls: [
          {
            id: "d1",
            name: "delegate_subtask",
            arguments: {
              subtasks: [
                {
                  id: "c1",
                  mode: "coding",
                  prompt: "edit shared one",
                  ownedPaths: ["src/shared.ts"],
                },
                {
                  id: "c2",
                  mode: "coding",
                  prompt: "edit shared two",
                  ownedPaths: ["src"],
                },
              ],
            },
          },
        ],
      },
      { output: "aborted", finishReason: "stop" },
    ]);

    const overlapResult = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_overlap",
      runId: "run_overlap_fence",
      userPrompt: "Conflict",
      model: parentOverlapFence,
      policy: policyForSrc(),
      budget: { maxTurns: 4 },
      delegation: true,
    });

    const overlapTool = overlapResult.turns[0]?.toolCalls.find(
      (call) => call.toolName === "delegate_subtask",
    );
    expect(overlapTool?.ok).toBe(false);
    const overlapPayload = JSON.parse(overlapTool!.content) as {
      ok: boolean;
      results: Array<{ status: string }>;
    };
    expect(overlapPayload.ok).toBe(false);
    expect(
      overlapPayload.results.some((r) => r.status === "ownership_conflict"),
    ).toBe(true);
    expect(readFileSync(join(root, "src/shared.ts"), "utf8")).toBe(beforeA);

    // File-level overlap after both children edit the same owned file via
    // identical ownedPaths is rejected at fence time; simulate post-hoc overlap
    // detection unit already covered. Here: two children with the SAME exact
    // owned path also conflict at fence check.
    const parentSamePath = new ScriptedModel([
      {
        output: "same path",
        toolCalls: [
          {
            id: "d2",
            name: "delegate_subtask",
            arguments: {
              subtasks: [
                {
                  id: "s1",
                  mode: "coding",
                  prompt: "CHILD_S1",
                  ownedPaths: ["src/shared.ts"],
                },
                {
                  id: "s2",
                  mode: "coding",
                  prompt: "CHILD_S2",
                  ownedPaths: ["src/shared.ts"],
                },
              ],
            },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const sameResult = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_same",
      runId: "run_same_path",
      userPrompt: "Same path conflict",
      model: parentSamePath,
      policy: policyForSrc(),
      budget: { maxTurns: 4 },
      delegation: true,
    });
    const sameTool = sameResult.turns[0]?.toolCalls.find(
      (call) => call.toolName === "delegate_subtask",
    );
    expect(sameTool?.ok).toBe(false);
    expect(readFileSync(join(root, "src/shared.ts"), "utf8")).toBe(beforeA);
    expect(listIsolatedWorktrees(root).filter((w) => w.status === "active")).toHaveLength(
      0,
    );
  });

  it("enforces max-depth so children cannot recursively delegate", async () => {
    const root = initRepo();

    const nestedChild = new ScriptedModel([
      {
        output: "try nest",
        toolCalls: [
          {
            id: "n1",
            name: "delegate_subtask",
            arguments: {
              id: "nested",
              mode: "research",
              prompt: "should not run",
            },
          },
        ],
      },
      { output: "child done", finishReason: "stop" },
    ]);

    // Child at depth 1 with maxDepth 1: delegate_subtask should not even be registered.
    // Verify via coordinator.canDelegate and via a parent that spawns a research child
    // whose tools list excludes delegate_subtask.
    const parent = new ScriptedModel([
      {
        output: "delegate",
        toolCalls: [
          {
            id: "d1",
            name: "delegate_subtask",
            arguments: {
              id: "depth-child",
              mode: "research",
              prompt: "DEPTH_CHILD: explore",
              ownedPaths: ["src"],
            },
          },
        ],
      },
      { output: "parent done", finishReason: "stop" },
    ]);

    let childSawDelegateTool = false;
    const probingChild: AgentToolLoopModel = {
      async completeTurn(request) {
        childSawDelegateTool = request.tools.some(
          (tool) => tool.function.name === "delegate_subtask",
        );
        return nestedChild.completeTurn(request);
      },
    };

    await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_depth",
      runId: "run_depth",
      userPrompt: "Depth guard",
      model: parent,
      policy: policyForSrc(),
      budget: { maxTurns: 6 },
      delegation: {
        maxDepth: 1,
        resolveChildModel: () => probingChild,
      },
    });

    expect(childSawDelegateTool).toBe(false);

    // Explicit depth_exceeded when coordinator is constructed already at maxDepth.
    const coordinator = new SubagentWorktreeCoordinator({
      parent: {
        workspaceRoot: root,
        projectId: "p",
        runId: "r",
        model: nestedChild,
        policy: policyForSrc(),
      },
      config: {
        enabled: true,
        maxParallel: 3,
        maxDepth: 1,
        depth: 1,
      },
      runChild: async () => {
        throw new Error("should not run");
      },
    });
    expect(coordinator.canDelegate()).toBe(false);
    const batch = await coordinator.delegate([
      { id: "x", mode: "research", prompt: "nope" },
    ]);
    expect(batch.results[0]?.status).toBe("depth_exceeded");
  });

  it("inherits partitioned budget caps into child runs", async () => {
    const root = initRepo();
    const observedBudgets: Array<AgentToolLoopOptions["budget"]> = [];

    const child = new ScriptedModel([
      { output: "child ok", finishReason: "stop" },
    ]);

    const parent = new ScriptedModel([
      {
        output: "delegate",
        toolCalls: [
          {
            id: "d1",
            name: "delegate_subtask",
            arguments: {
              subtasks: [
                {
                  id: "b1",
                  mode: "research",
                  prompt: "BUDGET_ONE",
                },
                {
                  id: "b2",
                  mode: "research",
                  prompt: "BUDGET_TWO",
                },
              ],
            },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_budget",
      runId: "run_budget",
      userPrompt: "Budget partition",
      model: parent,
      policy: policyForSrc(),
      budget: { maxTurns: 8, maxToolCalls: 20, maxWallClockMs: 40_000, maxTokens: 1000 },
      delegation: {
        resolveChildModel: () => child,
        runChild: async (options) => {
          observedBudgets.push(options.budget);
          return runAgentToolLoop(options);
        },
      },
    });

    expect(observedBudgets).toHaveLength(2);
    const expected = partitionChildBudget(
      { maxTurns: 8, maxToolCalls: 20, maxWallClockMs: 40_000, maxTokens: 1000 },
      2,
    );
    for (const budget of observedBudgets) {
      expect(budget?.maxTurns).toBe(expected.maxTurns);
      expect(budget?.maxToolCalls).toBe(expected.maxToolCalls);
      expect(budget?.maxWallClockMs).toBe(expected.maxWallClockMs);
      expect(budget?.maxTokens).toBe(expected.maxTokens);
    }
  });

  it("cleans up worktrees when a coding child fails", async () => {
    const root = initRepo();
    const failingChild = new ScriptedModel([
      {
        output: "about to fail",
        toolCalls: [
          {
            id: "f1",
            name: "edit_patch",
            arguments: {
              path: "src/module-a/index.ts",
              hunks: [{ oldText: "no-match", newText: "x" }],
            },
          },
        ],
      },
      // edit fails; child still stops
      { output: "could not edit", finishReason: "stop" },
    ]);

    // Force failure via thrown runner after worktree exists: use a child that
    // aborts mid-run with an injected runChild wrapper.
    let sawWorktree = false;
    const parent = new ScriptedModel([
      {
        output: "delegate fail",
        toolCalls: [
          {
            id: "d1",
            name: "delegate_subtask",
            arguments: {
              id: "fail-child",
              mode: "coding",
              prompt: "FAIL_CHILD: boom",
              ownedPaths: ["src/module-a"],
            },
          },
        ],
      },
      { output: "parent recovered", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      toolProfile: "full",
      workspaceRoot: root,
      projectId: "proj_fail",
      runId: "run_fail_cleanup",
      userPrompt: "Fail cleanup",
      model: parent,
      policy: policyForSrc(),
      budget: { maxTurns: 6 },
      delegation: {
        resolveChildModel: () => failingChild,
        runChild: async (options) => {
          sawWorktree = existsSync(options.workspaceRoot);
          // Simulate hard child failure after worktree creation.
          throw new Error("simulated child crash");
        },
      },
    });

    expect(sawWorktree).toBe(true);
    const toolResult = result.turns[0]?.toolCalls.find(
      (call) => call.toolName === "delegate_subtask",
    );
    expect(toolResult?.ok).toBe(false);
    const payload = JSON.parse(toolResult!.content) as {
      results: Array<{ status: string; error?: string }>;
    };
    expect(payload.results[0]?.status).toBe("failed");
    expect(payload.results[0]?.error).toMatch(/simulated child crash/u);

    // Parent file untouched + no active worktrees left.
    expect(readFileSync(join(root, "src/module-a/index.ts"), "utf8")).toBe(
      "export const a = 1;\n",
    );
    expect(
      listIsolatedWorktrees(root).filter((w) => w.status === "active"),
    ).toHaveLength(0);
  });
});
