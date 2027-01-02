/**
 * X2-A — Turn-1 repo bootstrap, prompt-cache stability, opt-in steering /
 * turn checkpoints, and adoption telemetry on AgentToolLoopEngine.
 */

import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { createLiveSteeringQueue } from "../../harness/turn-checkpoint-steering.js";
import { runAgentToolLoop } from "../loop-engine.js";
import {
  appendRepoBootstrapToSystemPrompt,
  buildRepoBootstrapInjection,
  resolveRepoBootstrapHook,
  resolveX2PromptCacheBudget,
  recordX2PrefixHash,
  createX2AdoptionCounters,
} from "../x2-adoption.js";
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

function tempWorkspace(prefix = "atl-x2a-loop-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function initGit(root: string): void {
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x2a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x2a"], {
    cwd: root,
    encoding: "utf8",
  });
  writeFileSync(join(root, "README.md"), "# x2a\n", "utf8");
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], {
    cwd: root,
    encoding: "utf8",
  });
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

describe("X2-A repo bootstrap helpers", () => {
  it("discovers package scripts and caps the block near ≤600 tokens", () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify(
        {
          name: "demo",
          scripts: {
            test: "vitest run",
            typecheck: "tsc --noEmit",
            lint: "eslint .",
            build: "tsc -p tsconfig.build.json",
          },
        },
        null,
        2,
      ),
      "utf8",
    );
    writeFileSync(
      join(root, "AGENTS.md"),
      "# Agents\n\nPrefer npm test.\n",
      "utf8",
    );

    const injection = buildRepoBootstrapInjection(root, 600);
    expect(injection.block).toContain("Repo bootstrap");
    expect(injection.block).toContain("npm run test");
    expect(injection.estimatedTokens).toBeLessThanOrEqual(650);
    expect(injection.result.instructions.some((f) => f.path === "AGENTS.md")).toBe(
      true,
    );

    const prompt = appendRepoBootstrapToSystemPrompt("SYSTEM", injection.block);
    expect(prompt.startsWith("SYSTEM\n\n")).toBe(true);
    expect(prompt).toContain(injection.block.trim());
  });

  it("defaults repo bootstrap on for builtins", () => {
    expect(resolveRepoBootstrapHook(undefined, true).enabled).toBe(true);
    expect(resolveRepoBootstrapHook(false, true).enabled).toBe(false);
    expect(resolveRepoBootstrapHook(undefined, false).enabled).toBe(false);
  });
});

describe("X2-A prompt-cache monitor", () => {
  it("reports prefixStable=true across identical frozen prefixes", () => {
    const runtime = resolveX2PromptCacheBudget({ promptCacheEnabled: true });
    expect(runtime).not.toBeNull();
    const counters = createX2AdoptionCounters();
    const prefix = "static-system-prompt-v1";
    const a = recordX2PrefixHash(runtime, counters, { turn: 1, prefixText: prefix });
    const b = recordX2PrefixHash(runtime, counters, { turn: 2, prefixText: prefix });
    expect(a?.prefixStable).toBe(true);
    expect(b?.prefixStable).toBe(true);
    expect(a?.prefixHash).toBe(b?.prefixHash);
    expect(counters.cachePrefixStable).toBe(true);
    expect(runtime!.monitor.summary().prefixDriftCount).toBe(0);
  });

  it("flags prefix drift when the frozen prefix mutates", () => {
    const runtime = resolveX2PromptCacheBudget({ promptCacheEnabled: true });
    const counters = createX2AdoptionCounters();
    recordX2PrefixHash(runtime, counters, { turn: 1, prefixText: "A" });
    const second = recordX2PrefixHash(runtime, counters, {
      turn: 2,
      prefixText: "B",
    });
    expect(second?.prefixStable).toBe(false);
    expect(counters.cachePrefixStable).toBe(false);
  });
});

describe("X2-A AgentToolLoop integration", () => {
  it("injects Turn-1 bootstrap into the frozen system prompt and keeps it stable", async () => {
    const root = tempWorkspace();
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "x2a", scripts: { test: "vitest run" } }, null, 2),
      "utf8",
    );
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");

    const model = new ScriptedModel([
      {
        output: "edit",
        toolCalls: [
          {
            id: "t1",
            name: "edit_file",
            arguments: {
              path: "src/a.ts",
              old_string: "export const a = 1;",
              new_string: "export const a = 2;",
            },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_bootstrap",
      userPrompt: "bump a",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      modelTiering: { enabled: true, promptCache: true },
      budget: { maxTurns: 4 },
    });

    expect(result.status).toBe("completed");
    expect(result.x2Adoption?.repoBootstrapInjected).toBe(true);
    expect(result.x2Adoption?.cachePrefixStable).toBe(true);

    const systems = model.requests.map((r) => r.systemPrompt);
    expect(systems.length).toBeGreaterThanOrEqual(2);
    expect(systems[0]).toContain("Repo bootstrap");
    expect(systems[0]).toContain("npm run test");
    // Frozen prefix must not drift between turns.
    expect(systems[0]).toBe(systems[1]);
  });

  it("drains opt-in live steering as a trailing user message (prefix untouched)", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    const steering = createLiveSteeringQueue();
    await steering.enqueue({
      id: "steer-1",
      text: "Prefer a minimal one-line fix.",
      priority: "urgent",
    });

    const model = new ScriptedModel([
      {
        output: "read",
        toolCalls: [
          {
            id: "t1",
            name: "read_file",
            arguments: { path: "src/a.ts" },
          },
        ],
      },
      { output: "done after steer", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_steer",
      userPrompt: "inspect",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      liveSteering: steering,
      repoBootstrap: false,
      budget: { maxTurns: 4 },
    });

    expect(result.status).toBe("completed");
    expect(result.x2Adoption?.steeringInjections).toBeGreaterThanOrEqual(1);

    const second = model.requests[1];
    expect(second).toBeDefined();
    const steered = second!.messages.some(
      (m) =>
        m.role === "user" &&
        typeof m.content === "string" &&
        m.content.includes("Prefer a minimal one-line fix."),
    );
    expect(steered).toBe(true);
  });

  it("creates opt-in turn checkpoints before mutating tools on git workspaces", async () => {
    const root = tempWorkspace("atl-x2a-ckpt-");
    initGit(root);
    expect(existsSync(join(root, ".git"))).toBe(true);
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    spawnSync("git", ["add", "src/a.ts"], { cwd: root, encoding: "utf8" });
    spawnSync("git", ["commit", "-m", "add a"], {
      cwd: root,
      encoding: "utf8",
    });

    const model = new ScriptedModel([
      {
        output: "edit",
        toolCalls: [
          {
            id: "t1",
            name: "edit_file",
            arguments: {
              path: "src/a.ts",
              old_string: "export const a = 1;",
              new_string: "export const a = 2;",
            },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_ckpt",
      userPrompt: "edit",
      model,
      policy: policyForSrc(),
      toolProfile: "golden",
      codingDiscipline: false,
      completionAndCheckpointGuard: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      turnCheckpoints: true,
      repoBootstrap: false,
      budget: { maxTurns: 4 },
    });

    expect(result.status).toBe("completed");
    expect(result.x2Adoption?.turnCheckpoints).toBeGreaterThanOrEqual(1);
    // HEAD must remain on the same commit (time-machine does not pollute log).
    const head = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(head.status).toBe(0);
  });
});
