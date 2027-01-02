/**
 * X5-A Fix 4 — Actual-diff pre-finish required-path gate reliability.
 *
 * Ensure prompt-named required paths are checked against real
 * `git diff --name-only HEAD` before `completed`, excluding protectedPaths,
 * and that rejections count toward preFinishGateTriggers telemetry.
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

import {
  createActualDiffRequiredPathGateState,
  evaluateActualDiffRequiredPathGate,
  extractPromptNamedRequiredPaths,
  PRE_FINISH_GATE_MARKER,
} from "../completion-and-checkpoint-guard.js";
import { writeCapabilityContext } from "../../harness/tool-policy.js";
import { runAgentToolLoop } from "../index.js";
import type { AgentToolLoopModel } from "../types.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

function tempGitWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x5a-prefinish-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/pool.ts"), "export const pool = 0;\n", "utf8");
  writeFileSync(join(root, "src/other.ts"), "export const other = 1;\n", "utf8");
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "lock" }, null, 2) + "\n",
    "utf8",
  );
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x5a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x5a"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
  return root;
}

describe("X5-A extractPromptNamedRequiredPaths + protectedPaths", () => {
  it("excludes explicit protectedPaths overrides from required set", () => {
    const named = extractPromptNamedRequiredPaths(
      "Fix the deadlock in src/pool.ts. Do not modify package.json.",
      ["package.json"],
    );
    expect(named).toContain("src/pool.ts");
    expect(named).not.toContain("package.json");
  });
});

describe("X5-A evaluateActualDiffRequiredPathGate", () => {
  it("rejects finish when required src/pool.ts is untouched", () => {
    const root = tempGitWorkspace();
    // Touch an unrelated file so the tree is dirty but pool.ts is not.
    writeFileSync(join(root, "src/other.ts"), "export const other = 2;\n", "utf8");
    const state = createActualDiffRequiredPathGateState();
    const rejection = evaluateActualDiffRequiredPathGate({
      userPrompt:
        "Fix async lock deadlock in src/pool.ts. Do not modify package.json.",
      workspaceRoot: root,
      state,
      protectedPaths: ["package.json"],
    });
    expect(rejection).not.toBeNull();
    expect(rejection?.missing).toContain("src/pool.ts");
    expect(rejection?.message).toContain(PRE_FINISH_GATE_MARKER);
    expect(state.rejections).toBe(1);
  });

  it("allows finish once src/pool.ts appears in the actual diff", () => {
    const root = tempGitWorkspace();
    writeFileSync(
      join(root, "src/pool.ts"),
      "export const pool = 1;\n",
      "utf8",
    );
    const state = createActualDiffRequiredPathGateState();
    const rejection = evaluateActualDiffRequiredPathGate({
      userPrompt: "Fix async lock deadlock in src/pool.ts.",
      workspaceRoot: root,
      state,
    });
    expect(rejection).toBeNull();
  });
});

describe("X5-A loop preFinishGateTriggers includes actual-diff rejections", () => {
  it("counts an actual-diff rejection in result.preFinishGateTriggers", async () => {
    const root = tempGitWorkspace();
    let turn = 0;
    const model: AgentToolLoopModel = {
      async completeTurn() {
        turn += 1;
        if (turn === 1) {
          // First turn: edit an unrelated file so completion isn't zero-diff.
          return {
            output: "",
            toolCalls: [
              {
                id: "c1",
                name: "edit_file",
                arguments: {
                  path: "src/other.ts",
                  old_string: "export const other = 1;",
                  new_string: "export const other = 2;",
                },
              },
            ],
          };
        }
        // Second turn: attempt to finish without touching src/pool.ts.
        return {
          output: "Done — deadlock fixed.",
          finishReason: "stop",
        };
      },
    };

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x5a_prefinish",
      nodeId: "node",
      userPrompt:
        "Fix the async lock deadlock in src/pool.ts so verification passes. Do not modify package.json.",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src", "."],
        }),
        allowedReadPaths: ["src", ".", "package.json"],
      },
      permissionRules: [{ effect: "allow", tool: "*" }],
      protectedPaths: ["package.json"],
      toolProfile: "golden",
      // Keep verifier/compactor noise out of this focused gate test.
      postEditVerifier: false,
      contextCompactor: false,
      contextCompaction: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      codingDiscipline: false,
      zeroDiffFinishGate: false,
      budget: { maxTurns: 4 },
      sandboxApprovalResolved: true,
      policyAskResolved: true,
    });

    expect(result.preFinishGateTriggers ?? 0).toBeGreaterThanOrEqual(1);
    // After the gate rejection the model gets another turn; with maxTurns=4
    // the run may complete or continue — the trigger count is the contract.
    expect(
      result.events.some(
        (e) =>
          e.kind === "tool_result" ||
          (e.kind === "budget" && e.reason === "completed"),
      ) || result.status === "completed" || result.status === "budget_exhausted",
    ).toBe(true);
  });
});
