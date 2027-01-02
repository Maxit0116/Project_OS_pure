/**
 * X9-A — Deterministic Pre-Completion Requirement Coverage Gate.
 *
 * Covers: action-verb symbol → existing file mapping (DAG / builder wiring),
 * zero-overhead when already covered, and the 1–2 nudge loop cap for the
 * same missing set. Includes a focused loop integration for the X8
 * incomplete_plan failure mode.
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
import type { AgentToolLoopModel } from "../types.js";
import {
  REQUIREMENT_COVERAGE_MARKER,
  REQUIREMENT_COVERAGE_NUDGE_LIMIT,
  createRequirementCoverageGateState,
  evaluateRequirementCoverageGate,
  extractActionVerbTargetSymbols,
  extractExistingNamedPaths,
  extractRequiredExistingFiles,
  formatRequirementCoverageGapMessage,
  resolveSymbolsToExistingFiles,
} from "../requirement-coverage-gate.js";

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

function tempDagWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x9a-cov-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  for (const name of [
    "builder.ts",
    "cache.ts",
    "hash.ts",
    "invalidate.ts",
    "graph.ts",
    "types.ts",
    "index.ts",
  ]) {
    writeFileSync(
      join(root, "src", name),
      `export const ${name.replace(/\.ts$/, "")} = 1;\n`,
      "utf8",
    );
  }
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x9a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x9a"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
  return root;
}

const DAG_PROMPT =
  "The incremental build DAG hashes only local content (ignoring dependency hashes), " +
  "invalidate() dirties only the changed node so diamond dependents stay stale, and " +
  "cache.evict is a no-op leaving old artifacts after rebuild. Fix hash/invalidate/cache " +
  "(and builder wiring) so content-addressed memoization, transitive dirty propagation, " +
  "and stale-artifact eviction all hold. Grading is behavioral only.";

describe("X9-A extractActionVerbTargetSymbols", () => {
  it("extracts slash-separated symbols + parenthetical builder wiring", () => {
    const symbols = extractActionVerbTargetSymbols(DAG_PROMPT);
    expect(symbols).toEqual(
      expect.arrayContaining(["hash", "invalidate", "cache", "builder"]),
    );
  });

  it("returns empty when no action verbs are present", () => {
    expect(
      extractActionVerbTargetSymbols(
        "The DAG uses hash, invalidate, cache, and builder modules.",
      ),
    ).toEqual([]);
  });
});

describe("X9-A extractRequiredExistingFiles", () => {
  it("maps Fix hash/invalidate/cache (and builder wiring) onto existing src files", () => {
    const root = tempDagWorkspace();
    const required = extractRequiredExistingFiles(DAG_PROMPT, root);
    expect(required).toEqual(
      expect.arrayContaining([
        "src/builder.ts",
        "src/cache.ts",
        "src/hash.ts",
        "src/invalidate.ts",
      ]),
    );
    // Explicit path extractor alone would miss builder.ts — this is the X8 gap.
    expect(extractExistingNamedPaths(DAG_PROMPT, root)).not.toContain(
      "src/builder.ts",
    );
  });

  it("includes explicitly named existing paths when present", () => {
    const root = tempDagWorkspace();
    const required = extractRequiredExistingFiles(
      "Please update src/types.ts and fix the builder wiring.",
      root,
    );
    expect(required).toContain("src/types.ts");
    expect(required).toContain("src/builder.ts");
  });

  it("does not invent files that do not exist", () => {
    const root = tempDagWorkspace();
    const required = extractRequiredExistingFiles(
      "Fix hash/invalidate/cache (and orchestrator wiring).",
      root,
    );
    expect(required).toContain("src/hash.ts");
    expect(required.some((p) => p.includes("orchestrator"))).toBe(false);
  });
});

describe("X9-A resolveSymbolsToExistingFiles", () => {
  it("resolves stems uniquely under src/", () => {
    const root = tempDagWorkspace();
    expect(resolveSymbolsToExistingFiles(["builder", "cache"], root)).toEqual([
      "src/builder.ts",
      "src/cache.ts",
    ]);
  });
});

describe("X9-A evaluateRequirementCoverageGate", () => {
  it("rejects finish when builder.ts (from action-verb wiring) is untouched", () => {
    const root = tempDagWorkspace();
    // Touch hash/invalidate/cache — leave builder.ts clean (X8 failure mode).
    writeFileSync(join(root, "src/hash.ts"), "export const hash = 2;\n", "utf8");
    writeFileSync(
      join(root, "src/invalidate.ts"),
      "export const invalidate = 2;\n",
      "utf8",
    );
    writeFileSync(
      join(root, "src/cache.ts"),
      "export const cache = 2;\n",
      "utf8",
    );

    const state = createRequirementCoverageGateState();
    const gap = evaluateRequirementCoverageGate({
      userPrompt: DAG_PROMPT,
      workspaceRoot: root,
      state,
      editedFiles: ["src/hash.ts", "src/invalidate.ts", "src/cache.ts"],
    });
    expect(gap).not.toBeNull();
    expect(gap?.missing).toContain("src/builder.ts");
    expect(gap?.message).toContain(REQUIREMENT_COVERAGE_MARKER);
    expect(gap?.message).toMatch(/src\/builder\.ts/);
    expect(gap?.message).toMatch(/confirm why/i);
    expect(state.nudgesTriggered).toBe(1);
  });

  it("has ZERO overhead when all required files were already touched", () => {
    const root = tempDagWorkspace();
    for (const name of ["hash", "invalidate", "cache", "builder"]) {
      writeFileSync(
        join(root, `src/${name}.ts`),
        `export const ${name} = 2;\n`,
        "utf8",
      );
    }
    const state = createRequirementCoverageGateState();
    const gap = evaluateRequirementCoverageGate({
      userPrompt: DAG_PROMPT,
      workspaceRoot: root,
      state,
      editedFiles: [
        "src/hash.ts",
        "src/invalidate.ts",
        "src/cache.ts",
        "src/builder.ts",
      ],
    });
    expect(gap).toBeNull();
    expect(state.nudgesTriggered).toBe(0);
  });

  it("caps nudges for the same missing set (never infinite)", () => {
    const root = tempDagWorkspace();
    writeFileSync(join(root, "src/hash.ts"), "export const hash = 2;\n", "utf8");
    const state = createRequirementCoverageGateState();
    const prompt = DAG_PROMPT;

    const first = evaluateRequirementCoverageGate({
      userPrompt: prompt,
      workspaceRoot: root,
      state,
      editedFiles: ["src/hash.ts"],
    });
    expect(first).not.toBeNull();

    const second = evaluateRequirementCoverageGate({
      userPrompt: prompt,
      workspaceRoot: root,
      state,
      editedFiles: ["src/hash.ts"],
    });
    // Cap is 2 — second nudge still allowed.
    expect(second).not.toBeNull();
    expect(state.nudgesTriggered).toBe(REQUIREMENT_COVERAGE_NUDGE_LIMIT);

    const third = evaluateRequirementCoverageGate({
      userPrompt: prompt,
      workspaceRoot: root,
      state,
      editedFiles: ["src/hash.ts"],
    });
    expect(third).toBeNull();
    expect(state.nudgesTriggered).toBe(REQUIREMENT_COVERAGE_NUDGE_LIMIT);
  });

  it("returns null for non-coding tasks and empty deliverable prompts", () => {
    const root = tempDagWorkspace();
    const state = createRequirementCoverageGateState();
    expect(
      evaluateRequirementCoverageGate({
        userPrompt: DAG_PROMPT,
        workspaceRoot: root,
        state,
        isCodingTask: false,
      }),
    ).toBeNull();
    expect(
      evaluateRequirementCoverageGate({
        userPrompt: "Summarize the repository architecture briefly.",
        workspaceRoot: root,
        state,
      }),
    ).toBeNull();
  });

  it("has zero overhead on read-only inspect prompts that name existing files", () => {
    const root = tempDagWorkspace();
    const state = createRequirementCoverageGateState();
    const gap = evaluateRequirementCoverageGate({
      userPrompt: "Inspect src/builder.ts and summarize.",
      workspaceRoot: root,
      state,
    });
    expect(gap).toBeNull();
    expect(state.nudgesTriggered).toBe(0);
    expect(
      extractRequiredExistingFiles(
        "Inspect src/builder.ts and summarize.",
        root,
      ),
    ).toEqual([]);
  });

  it("formatRequirementCoverageGapMessage lists untouched files", () => {
    const msg = formatRequirementCoverageGapMessage([
      "src/builder.ts",
      "src/cache.ts",
    ]);
    expect(msg).toContain(REQUIREMENT_COVERAGE_MARKER);
    expect(msg).toContain("`src/builder.ts`");
    expect(msg).toContain("`src/cache.ts`");
  });
});

describe("X9-A requirement coverage loop integration", () => {
  it("blocks premature completed when builder.ts never modified", async () => {
    const root = tempDagWorkspace();
    let turn = 0;
    let sawCoverageNudge = false;
    const model: AgentToolLoopModel = {
      async completeTurn(req) {
        turn += 1;
        const lastUser = [...req.messages]
          .reverse()
          .find((m) => m.role === "user");
        if (
          typeof lastUser?.content === "string" &&
          lastUser.content.includes(REQUIREMENT_COVERAGE_MARKER)
        ) {
          sawCoverageNudge = true;
        }
        if (turn === 1) {
          // Edit hash/cache/invalidate but NOT builder — mirrors X8 incomplete_plan.
          return {
            output: "",
            toolCalls: [
              {
                id: "e1",
                name: "edit_file",
                arguments: {
                  path: "src/hash.ts",
                  old_string: "export const hash = 1;",
                  new_string: "export const hash = 2;",
                },
              },
              {
                id: "e2",
                name: "edit_file",
                arguments: {
                  path: "src/invalidate.ts",
                  old_string: "export const invalidate = 1;",
                  new_string: "export const invalidate = 2;",
                },
              },
              {
                id: "e3",
                name: "edit_file",
                arguments: {
                  path: "src/cache.ts",
                  old_string: "export const cache = 1;",
                  new_string: "export const cache = 2;",
                },
              },
            ],
          };
        }
        if (turn === 2) {
          // Attempt to finish with tests "green" without touching builder.ts.
          return {
            output: "All tests pass. Done.",
            finishReason: "stop",
          };
        }
        // After the coverage nudge, actually fix builder.ts then finish.
        if (turn === 3) {
          return {
            output: "",
            toolCalls: [
              {
                id: "e4",
                name: "edit_file",
                arguments: {
                  path: "src/builder.ts",
                  old_string: "export const builder = 1;",
                  new_string: "export const builder = 2;",
                },
              },
            ],
          };
        }
        return {
          output: "Builder wiring fixed. Done.",
          finishReason: "stop",
        };
      },
    };

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x9a_coverage",
      nodeId: "node",
      userPrompt: DAG_PROMPT,
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src", "."],
        }),
        allowedReadPaths: ["src", "."],
      },
      permissionRules: [{ effect: "allow", tool: "*" }],
      toolProfile: "golden",
      postEditVerifier: false,
      contextCompactor: false,
      contextCompaction: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      codingDiscipline: false,
      zeroDiffFinishGate: false,
      completionAndCheckpointGuard: false,
      budget: { maxTurns: 6 },
      sandboxApprovalResolved: true,
      policyAskResolved: true,
    });

    expect(sawCoverageNudge).toBe(true);
    expect(result.requirementCoverageNudges ?? 0).toBeGreaterThanOrEqual(1);
    expect(
      result.events.some((e) => e.kind === "requirement_coverage_gate"),
    ).toBe(true);
    expect(result.status).toBe("completed");
    // Final tree must include builder.ts once the model complies.
    const builder = spawnSync(
      "git",
      ["diff", "--name-only", "HEAD", "--", "src/builder.ts"],
      { cwd: root, encoding: "utf8" },
    );
    expect(builder.stdout.trim()).toContain("src/builder.ts");
  });

  it("does not fire on a clean task where all required files were touched", async () => {
    const root = tempDagWorkspace();
    let turn = 0;
    const model: AgentToolLoopModel = {
      async completeTurn() {
        turn += 1;
        if (turn === 1) {
          return {
            output: "",
            toolCalls: [
              {
                id: "e1",
                name: "edit_file",
                arguments: {
                  path: "src/hash.ts",
                  old_string: "export const hash = 1;",
                  new_string: "export const hash = 2;",
                },
              },
              {
                id: "e2",
                name: "edit_file",
                arguments: {
                  path: "src/invalidate.ts",
                  old_string: "export const invalidate = 1;",
                  new_string: "export const invalidate = 2;",
                },
              },
              {
                id: "e3",
                name: "edit_file",
                arguments: {
                  path: "src/cache.ts",
                  old_string: "export const cache = 1;",
                  new_string: "export const cache = 2;",
                },
              },
              {
                id: "e4",
                name: "edit_file",
                arguments: {
                  path: "src/builder.ts",
                  old_string: "export const builder = 1;",
                  new_string: "export const builder = 2;",
                },
              },
            ],
          };
        }
        return {
          output: "All required files updated.",
          finishReason: "stop",
        };
      },
    };

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "proj",
      runId: "run_x9a_coverage_clean",
      nodeId: "node",
      userPrompt: DAG_PROMPT,
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src", "."],
        }),
        allowedReadPaths: ["src", "."],
      },
      permissionRules: [{ effect: "allow", tool: "*" }],
      toolProfile: "golden",
      postEditVerifier: false,
      contextCompactor: false,
      contextCompaction: false,
      deadEndCircuitBreaker: false,
      deadEndRollback: false,
      codingDiscipline: false,
      zeroDiffFinishGate: false,
      completionAndCheckpointGuard: false,
      budget: { maxTurns: 4 },
      sandboxApprovalResolved: true,
      policyAskResolved: true,
    });

    expect(result.requirementCoverageNudges ?? 0).toBe(0);
    expect(
      result.events.some((e) => e.kind === "requirement_coverage_gate"),
    ).toBe(false);
    expect(result.status).toBe("completed");
  });
});
