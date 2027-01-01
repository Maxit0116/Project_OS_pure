/**
 * X6-A — A→B→A edit oscillation + untouched required-path tunnel vision.
 *
 * Reproduces the X5 canary failure mode: flip-flopping `src/lock.ts` while
 * leaving required `src/pool.ts` untouched.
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
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { runAgentToolLoop } from "../loop-engine.js";
import {
  OSCILLATION_DETECTED_MARKER,
  TUNNEL_VISION_MARKER,
  TUNNEL_VISION_MIN_CONSECUTIVE_EDITS,
  buildOscillationDirective,
  createEditOscillationState,
  listUntouchedRequiredPaths,
  observeEditOscillationTests,
  observeSuccessfulEditHash,
} from "../edit-oscillation-breaker.js";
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
  const root = mkdtempSync(join(tmpdir(), "pos-x6a-osc-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/lock.ts"), "export const lock = 'A';\n", "utf8");
  writeFileSync(join(root, "src/pool.ts"), "export const pool = 1;\n", "utf8");
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x6a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x6a"], {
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

describe("X6-A edit oscillation unit helpers", () => {
  it("detects A→B→A hash cycle and names untouched required paths", () => {
    const root = tempWorkspace();
    const state = createEditOscillationState();
    observeEditOscillationTests({ state, ok: false });
    const prompt =
      "Fix the deadlock in src/lock.ts and src/pool.ts (do not modify package.json)";

    const first = observeSuccessfulEditHash({
      state,
      edit: {
        path: "src/lock.ts",
        beforeSha256: "aaa",
        afterSha256: "bbb",
      },
      userPrompt: prompt,
      workspaceRoot: root,
    });
    expect(first).toBeNull();

    const second = observeSuccessfulEditHash({
      state,
      edit: {
        path: "src/lock.ts",
        beforeSha256: "bbb",
        afterSha256: "aaa",
      },
      userPrompt: prompt,
      workspaceRoot: root,
      symbolGraphSiblings: ["src/pool.ts"],
    });
    expect(second).not.toBeNull();
    expect(second!.kind).toBe("oscillation");
    expect(second!.message).toContain(OSCILLATION_DETECTED_MARKER);
    expect(second!.message).toContain("src/pool.ts");
    expect(state.oscillationBlocks).toBe(1);

    const untouched = listUntouchedRequiredPaths({
      userPrompt: prompt,
      workspaceRoot: root,
    });
    expect(untouched).toContain("src/pool.ts");
  });

  it("surfaces tunnel vision after 4+ single-file edits with failing tests", () => {
    const root = tempWorkspace();
    const state = createEditOscillationState();
    observeEditOscillationTests({ state, ok: false });
    const prompt = "Edit src/lock.ts and src/pool.ts";

    let last = null as ReturnType<typeof observeSuccessfulEditHash>;
    for (let i = 0; i < TUNNEL_VISION_MIN_CONSECUTIVE_EDITS; i += 1) {
      last = observeSuccessfulEditHash({
        state,
        edit: {
          path: "src/lock.ts",
          beforeSha256: `h${i}`,
          afterSha256: `h${i + 1}`,
        },
        userPrompt: prompt,
        workspaceRoot: root,
      });
    }
    expect(last).not.toBeNull();
    expect(last!.kind).toBe("tunnel_vision");
    expect(last!.message).toContain(TUNNEL_VISION_MARKER);
    expect(last!.message).toContain("src/pool.ts");
    expect(state.tunnelVisionNudges).toBe(1);
  });

  it("buildOscillationDirective forbids flip-flops and lists siblings", () => {
    const msg = buildOscillationDirective({
      path: "src/lock.ts",
      untouchedRequiredPaths: ["src/pool.ts"],
      symbolGraphSiblings: ["src/pool.ts", "src/wal.ts"],
    });
    expect(msg).toContain(OSCILLATION_DETECTED_MARKER);
    expect(msg).toContain("src/pool.ts");
    expect(msg).toContain("src/wal.ts");
    expect(msg.toLowerCase()).toContain("flip-flop");
  });
});

describe("X6-A live loop oscillation wiring", () => {
  it("injects [OSCILLATION_DETECTED] after A→B→A edits on src/lock.ts", async () => {
    const root = tempWorkspace();
    const model = new ScriptedModel([
      {
        output: "edit-A-to-B",
        toolCalls: [
          {
            id: "e1",
            name: "edit_file",
            arguments: {
              path: "src/lock.ts",
              old_string: "export const lock = 'A';",
              new_string: "export const lock = 'B';",
            },
          },
        ],
      },
      {
        output: "fail-tests",
        toolCalls: [
          {
            id: "t1",
            name: "bash",
            arguments: { command: "npm test" },
          },
        ],
      },
      {
        output: "edit-B-to-A",
        toolCalls: [
          {
            id: "e2",
            name: "edit_file",
            arguments: {
              path: "src/lock.ts",
              old_string: "export const lock = 'B';",
              new_string: "export const lock = 'A';",
            },
          },
        ],
      },
      { output: "done", finishReason: "stop" },
    ]);

    // Stub bash so "npm test" fails without needing package.json scripts.
    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x6a_osc",
      userPrompt:
        "Fix deadlock across src/lock.ts and src/pool.ts without touching package.json",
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
      capabilityBridge: false,
      editOscillationBreaker: true,
      budget: { maxTurns: 8 },
    });

    expect(result.oscillationBlocks ?? 0).toBeGreaterThanOrEqual(1);
    const injected = model.requests.some((req) =>
      req.messages.some(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          m.content.includes(OSCILLATION_DETECTED_MARKER) &&
          m.content.includes("src/pool.ts"),
      ),
    );
    expect(injected).toBe(true);
  });
});
