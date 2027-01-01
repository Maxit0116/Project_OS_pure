/**
 * X10-A — Post-Green Stop Guard & Regression Auto-Restore.
 *
 * Covers: latch only when official verify exits 0 AND requirement coverage
 * is satisfied; zero false positives while required files remain untouched;
 * steering warning + optional restore after post-green regression/hang.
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
  POST_GREEN_STOP_MARKER,
  POST_GREEN_STOP_WARNING,
  createPostGreenStopGuardState,
  evaluatePostGreenStopGuard,
  formatPostGreenStopWarning,
  isRequirementCoverageSatisfied,
  maybeRestoreLastGreenSnapshot,
  observeOfficialVerificationGreen,
  observePostGreenEdit,
  observePostGreenRegression,
} from "../post-green-stop-guard.js";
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

function tempWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x10a-pg-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/parser.ts"), "export const parser = 1;\n", "utf8");
  writeFileSync(join(root, "src/index.ts"), "export * from './parser.js';\n", "utf8");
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

const FIX_PROMPT =
  "Fix the NDJSON chunk parser in src/parser.ts and update src/index.ts exports so official tests pass.";

describe("X10-A isRequirementCoverageSatisfied", () => {
  it("is false while a required existing file is untouched", () => {
    const root = tempWorkspace();
    expect(
      isRequirementCoverageSatisfied({
        userPrompt: FIX_PROMPT,
        workspaceRoot: root,
        editedFiles: ["src/parser.ts"],
      }),
    ).toBe(false);
  });

  it("is true once every required existing file was modified", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/parser.ts"), "export const parser = 2;\n", "utf8");
    writeFileSync(join(root, "src/index.ts"), "export const index = 2;\n", "utf8");
    expect(
      isRequirementCoverageSatisfied({
        userPrompt: FIX_PROMPT,
        workspaceRoot: root,
        editedFiles: ["src/parser.ts", "src/index.ts"],
      }),
    ).toBe(true);
  });

  it("is vacuously true when the prompt has no required deliverables", () => {
    const root = tempWorkspace();
    expect(
      isRequirementCoverageSatisfied({
        userPrompt: "Summarize the repository architecture.",
        workspaceRoot: root,
        editedFiles: [],
      }),
    ).toBe(true);
  });
});

describe("X10-A observeOfficialVerificationGreen", () => {
  it("does NOT latch when coverage is incomplete (zero false positives)", async () => {
    const root = tempWorkspace();
    const state = createPostGreenStopGuardState();
    const latched = await observeOfficialVerificationGreen({
      state,
      command: "npx vitest run",
      exitCode: 0,
      turn: 14,
      coverageSatisfied: false,
      workspaceRoot: root,
    });
    expect(latched).toBe(false);
    expect(state.latchedGreen).toBe(false);

    // Edits + regression must not warn when never latched.
    observePostGreenEdit(state);
    observePostGreenRegression({ state });
    expect(evaluatePostGreenStopGuard({ state })).toBeNull();
  });

  it("latches when exitCode===0 AND coverage is satisfied", async () => {
    const root = tempWorkspace();
    const state = createPostGreenStopGuardState();
    let captured = false;
    const latched = await observeOfficialVerificationGreen({
      state,
      command: "npm test",
      exitCode: 0,
      turn: 14,
      coverageSatisfied: true,
      workspaceRoot: root,
      captureSnapshot: async () => {
        captured = true;
        return { id: "snap-green", backend: "test" };
      },
    });
    expect(latched).toBe(true);
    expect(state.latchedGreen).toBe(true);
    expect(state.latchedAtTurn).toBe(14);
    expect(captured).toBe(true);
    expect(state.lastGreenSnapshot?.id).toBe("snap-green");
  });

  it("ignores non-official probe commands even with exit 0", async () => {
    const root = tempWorkspace();
    const state = createPostGreenStopGuardState();
    const latched = await observeOfficialVerificationGreen({
      state,
      command: "cat src/parser.ts",
      exitCode: 0,
      turn: 3,
      coverageSatisfied: true,
      workspaceRoot: root,
    });
    expect(latched).toBe(false);
    expect(state.latchedGreen).toBe(false);
  });
});

describe("X10-A evaluatePostGreenStopGuard", () => {
  it("warns on post-green edit + regression and supports restore", async () => {
    const root = tempWorkspace();
    const state = createPostGreenStopGuardState({ autoRestore: true });
    await observeOfficialVerificationGreen({
      state,
      command: "npx vitest run",
      exitCode: 0,
      turn: 14,
      coverageSatisfied: true,
      workspaceRoot: root,
      captureSnapshot: async () => ({ id: "green-1", backend: "test" }),
    });

    observePostGreenEdit(state);
    observePostGreenRegression({ state });

    const verdict = evaluatePostGreenStopGuard({ state });
    expect(verdict).not.toBeNull();
    expect(verdict?.message).toContain(POST_GREEN_STOP_MARKER);
    expect(verdict?.message).toContain(POST_GREEN_STOP_WARNING);
    expect(verdict?.shouldRestore).toBe(true);

    let restoredId: string | null = null;
    const restored = await maybeRestoreLastGreenSnapshot({
      state,
      workspaceRoot: root,
      restoreSnapshot: async ({ snapshot }) => {
        restoredId = snapshot.id;
        return true;
      },
    });
    expect(restored).toBe(true);
    expect(restoredId).toBe("green-1");
    expect(state.restoresTriggered).toBe(1);
  });

  it("warns on post-green hang without requiring a counted edit", async () => {
    const root = tempWorkspace();
    const state = createPostGreenStopGuardState();
    await observeOfficialVerificationGreen({
      state,
      command: "node --test",
      exitCode: 0,
      turn: 10,
      coverageSatisfied: true,
      workspaceRoot: root,
    });
    observePostGreenRegression({ state, hang: true });
    const verdict = evaluatePostGreenStopGuard({ state });
    expect(verdict?.message).toContain(POST_GREEN_STOP_MARKER);
  });

  it("does not warn on post-green edits alone (no regression yet)", async () => {
    const root = tempWorkspace();
    const state = createPostGreenStopGuardState();
    await observeOfficialVerificationGreen({
      state,
      command: "npm test",
      exitCode: 0,
      turn: 5,
      coverageSatisfied: true,
      workspaceRoot: root,
    });
    observePostGreenEdit(state);
    expect(evaluatePostGreenStopGuard({ state })).toBeNull();
  });

  it("formats a crisp warning string", () => {
    expect(formatPostGreenStopWarning()).toContain(POST_GREEN_STOP_WARNING);
    expect(
      formatPostGreenStopWarning({ restoreAvailable: true }),
    ).toMatch(/last-green checkpoint/i);
  });
});

describe("X10-A post-green stop guard loop integration", () => {
  it("allows unfinished requirement edits (no false positive latch)", async () => {
    const root = tempWorkspace();

    class ScriptedModel implements AgentToolLoopModel {
      private index = 0;
      readonly requests: AgentModelTurnRequest[] = [];
      async completeTurn(
        request: AgentModelTurnRequest,
      ): Promise<AgentModelTurnResponse> {
        this.requests.push(request);
        const responses: AgentModelTurnResponse[] = [
          {
            output: "edit parser only",
            toolCalls: [
              {
                id: "e1",
                name: "edit_file",
                arguments: {
                  path: "src/parser.ts",
                  old_string: "export const parser = 1;",
                  new_string: "export const parser = 2;",
                },
              },
            ],
          },
          {
            output: "tests green but index untouched",
            toolCalls: [
              {
                id: "b1",
                name: "bash",
                arguments: { command: "npx vitest run" },
              },
            ],
          },
          {
            // Force bash to look like exit 0 via a no-op that we mock through
            // a real exit-0 command (true) — looksLikeVerificationCommand needs
            // vitest/npm test, so use a stub: echo + we rely on unit path for
            // latch denial. Here we just confirm finish isn't blocked by
            // post-green while coverage incomplete.
            output: "still working on index",
            finishReason: "stop",
          },
        ];
        return responses[Math.min(this.index++, responses.length - 1)]!;
      }
    }

    const model = new ScriptedModel();
    const result = await runAgentToolLoop({
      toolProfile: "golden",
      workspaceRoot: root,
      projectId: "proj_x10a_pg",
      runId: "run_x10a_pg_nofalse",
      userPrompt: FIX_PROMPT,
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src"],
        }),
        allowedReadPaths: ["src", "."],
      },
      permissionRules: [{ effect: "allow", tool: "shell" }],
      budget: { maxTurns: 6 },
      // Disable auto-restore noise; still exercise the guard path.
      postGreenStopGuard: { enabled: true, autoRestore: false },
    });

    // Requirement coverage gate should still nudge (index untouched) —
    // post-green must NOT have fired a warning because latch never armed.
    expect(result.postGreenStopWarnings ?? 0).toBe(0);
    const userTexts = (result.messages ?? [])
      .filter((m) => m.role === "user")
      .map((m) => (typeof m.content === "string" ? m.content : ""));
    expect(userTexts.some((t) => t.includes(POST_GREEN_STOP_MARKER))).toBe(
      false,
    );
  });
});
