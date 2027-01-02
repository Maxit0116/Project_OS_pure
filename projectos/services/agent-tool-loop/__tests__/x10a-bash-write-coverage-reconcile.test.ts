/**
 * X10-A — Git-Diff Bash-Write Requirement Coverage Tracking.
 *
 * Ensures files mutated via `bash` (not edit_file) are reconciled into the
 * requirement-coverage tracker via git porcelain / diff --name-only, so
 * missing required files (e.g. src/index.ts) still trip the completion gate.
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
  REQUIREMENT_COVERAGE_MARKER,
  createRequirementCoverageGateState,
  evaluateRequirementCoverageGate,
  listBashWriteReconciledPaths,
  reconcileEditedFilesFromGit,
} from "../requirement-coverage-gate.js";
import type {
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "../types.js";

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

function tempEsmWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x10a-bash-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(
    join(root, "src/a.ts"),
    "export const a = 1;\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/b.ts"),
    "export const b = 1;\n",
    "utf8",
  );
  writeFileSync(
    join(root, "src/index.ts"),
    "export { a } from './a.js';\nexport { b } from './b.js';\n",
    "utf8",
  );
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x10a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x10a"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
  return root;
}

const CIRCULAR_PROMPT =
  "Fix the circular ESM exports. Update src/a.ts and src/b.ts via whatever " +
  "means necessary, and also fix src/index.ts so the public exports resolve.";

describe("X10-A listBashWriteReconciledPaths", () => {
  it("lists files rewritten outside edit_file via git diff", () => {
    const root = tempEsmWorkspace();
    // Simulate a bash heredoc / sed rewrite of a.ts only.
    writeFileSync(join(root, "src/a.ts"), "export const a = 99;\n", "utf8");
    const paths = listBashWriteReconciledPaths(root);
    expect(paths).toContain("src/a.ts");
    expect(paths).not.toContain("src/index.ts");
  });

  it("returns empty safely outside a git repo", () => {
    const root = mkdtempSync(join(tmpdir(), "pos-x10a-nongit-"));
    roots.push(root);
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
    expect(listBashWriteReconciledPaths(root)).toEqual([]);
  });
});

describe("X10-A reconcileEditedFilesFromGit", () => {
  it("merges bash-written paths into the in-memory editedFiles set", () => {
    const root = tempEsmWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 2;\n", "utf8");
    writeFileSync(join(root, "src/b.ts"), "export const b = 2;\n", "utf8");

    const edited = new Set<string>();
    const discovered = reconcileEditedFilesFromGit({
      workspaceRoot: root,
      editedFiles: edited,
      extraPaths: ["src/a.ts"], // from bash mutatedFiles payload
    });
    expect(edited.has("src/a.ts")).toBe(true);
    expect(edited.has("src/b.ts")).toBe(true);
    expect(discovered).toEqual(
      expect.arrayContaining(["src/a.ts", "src/b.ts"]),
    );
    // index.ts still untouched — coverage must still catch it.
    expect(edited.has("src/index.ts")).toBe(false);
  });
});

describe("X10-A evaluateRequirementCoverageGate with bash writes", () => {
  it("still gates when bash rewrote a/b but left required index.ts untouched", () => {
    const root = tempEsmWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 3;\n", "utf8");
    writeFileSync(join(root, "src/b.ts"), "export const b = 3;\n", "utf8");

    // In-memory tracker empty — as if edit_file never ran (bash-only writes).
    const state = createRequirementCoverageGateState();
    const gap = evaluateRequirementCoverageGate({
      userPrompt: CIRCULAR_PROMPT,
      workspaceRoot: root,
      state,
      editedFiles: [],
    });
    expect(gap).not.toBeNull();
    expect(gap?.missing).toContain("src/index.ts");
    // a.ts / b.ts should be recognized as modified via git reconciliation.
    expect(gap?.modified).toEqual(
      expect.arrayContaining(["src/a.ts", "src/b.ts"]),
    );
    expect(gap?.message).toContain(REQUIREMENT_COVERAGE_MARKER);
  });

  it("returns null once bash-reconciled paths cover every required file", () => {
    const root = tempEsmWorkspace();
    writeFileSync(join(root, "src/a.ts"), "export const a = 4;\n", "utf8");
    writeFileSync(join(root, "src/b.ts"), "export const b = 4;\n", "utf8");
    writeFileSync(
      join(root, "src/index.ts"),
      "export { a } from './a.js';\nexport { b } from './b.js';\nexport {};\n",
      "utf8",
    );
    const state = createRequirementCoverageGateState();
    const gap = evaluateRequirementCoverageGate({
      userPrompt: CIRCULAR_PROMPT,
      workspaceRoot: root,
      state,
      editedFiles: [],
    });
    expect(gap).toBeNull();
  });
});

describe("X10-A bash-write coverage loop integration", () => {
  it("blocks completion when bash mutated siblings but not required index.ts", async () => {
    const root = tempEsmWorkspace();

    class ScriptedModel implements AgentToolLoopModel {
      private index = 0;
      async completeTurn(
        _request: AgentModelTurnRequest,
      ): Promise<AgentModelTurnResponse> {
        const responses: AgentModelTurnResponse[] = [
          {
            output: "rewrite a/b via bash",
            toolCalls: [
              {
                id: "b1",
                name: "bash",
                arguments: {
                  command:
                    "printf 'export const a = 7;\\n' > src/a.ts && " +
                    "printf 'export const b = 7;\\n' > src/b.ts",
                },
              },
            ],
          },
          {
            output: "done — forgot index.ts",
            finishReason: "stop",
          },
          {
            output: "still done",
            finishReason: "stop",
          },
          {
            output: "force stop",
            finishReason: "stop",
          },
        ];
        return responses[Math.min(this.index++, responses.length - 1)]!;
      }
    }

    const result = await runAgentToolLoop({
      toolProfile: "golden",
      workspaceRoot: root,
      projectId: "proj_x10a_bash",
      runId: "run_x10a_bash_cov",
      userPrompt: CIRCULAR_PROMPT,
      model: new ScriptedModel(),
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src", "."],
        }),
        allowedReadPaths: ["src", "."],
      },
      permissionRules: [{ effect: "allow", tool: "shell" }],
      budget: { maxTurns: 6 },
    });

    expect(result.requirementCoverageNudges ?? 0).toBeGreaterThanOrEqual(1);
    expect(
      result.events.some((e) => e.kind === "requirement_coverage_gate"),
    ).toBe(true);
    const nudge = (result.messages ?? []).find(
      (m) =>
        m.role === "user" &&
        typeof m.content === "string" &&
        m.content.includes(REQUIREMENT_COVERAGE_MARKER),
    );
    expect(nudge).toBeTruthy();
    expect(String(nudge?.content)).toMatch(/src\/index\.ts/);
  });
});
