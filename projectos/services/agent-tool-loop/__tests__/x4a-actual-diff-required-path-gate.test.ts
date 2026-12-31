/**
 * X4-A Fix 2 — Pre-finish required-path gate against actual git diff.
 *
 * In-memory edit counters can drift after rollbacks / bash; finish must be
 * rejected once when a prompt-named source path is missing from the real
 * `git diff --name-only HEAD` + non-ignored untracked set.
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
  formatMissingRequiredPathsReject,
  listActualWorkspaceDiffPaths,
  PRE_FINISH_GATE_MARKER,
} from "../completion-and-checkpoint-guard.js";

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

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x4a-gate-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  return root;
}

function initGit(root: string): void {
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x4a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x4a"], {
    cwd: root,
    encoding: "utf8",
  });
  writeFileSync(join(root, "src/types.ts"), "export type T = 1;\n", "utf8");
  writeFileSync(join(root, "src/cache.ts"), "export const c = 0;\n", "utf8");
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
}

describe("X4-A extractPromptNamedRequiredPaths", () => {
  it("returns prompt-named paths even when they do not exist yet", () => {
    const named = extractPromptNamedRequiredPaths(
      "Implement src/builder.ts and update src/types.ts for DAG invalidation.",
    );
    expect(named).toContain("src/builder.ts");
    expect(named).toContain("src/types.ts");
  });

  it("excludes do-not-modify paths from the required-path set", () => {
    const named = extractPromptNamedRequiredPaths(
      "Fix the import in src/app.js so the app works. Do not modify src/lib.js.",
    );
    expect(named).toContain("src/app.js");
    expect(named).not.toContain("src/lib.js");
  });
});

describe("X4-A listActualWorkspaceDiffPaths", () => {
  it("lists modified + untracked source paths from git only", () => {
    const root = tempRoot();
    initGit(root);
    writeFileSync(join(root, "src/types.ts"), "export type T = 2;\n", "utf8");
    writeFileSync(
      join(root, "src/builder.ts"),
      "export function build() { return 1; }\n",
      "utf8",
    );
    const paths = listActualWorkspaceDiffPaths(root);
    expect(paths).toContain("src/types.ts");
    expect(paths).toContain("src/builder.ts");
    expect(paths).not.toContain("src/cache.ts");
  });
});

describe("X4-A evaluateActualDiffRequiredPathGate", () => {
  it("rejects finish when prompt-named path is missing from actual diff", () => {
    const root = tempRoot();
    initGit(root);
    // Edit an unrelated file so the tree is dirty — but not builder.ts.
    writeFileSync(join(root, "src/cache.ts"), "export const c = 1;\n", "utf8");
    const state = createActualDiffRequiredPathGateState();
    const rejection = evaluateActualDiffRequiredPathGate({
      userPrompt:
        "Fix incremental DAG cache invalidation in src/builder.ts and src/types.ts",
      workspaceRoot: root,
      state,
    });
    expect(rejection).not.toBeNull();
    expect(rejection?.reason).toBe("prompt_named_missing_from_actual_diff");
    expect(rejection?.missing).toContain("src/builder.ts");
    expect(rejection?.missing).toContain("src/types.ts");
    expect(rejection?.message).toContain(PRE_FINISH_GATE_MARKER);
    expect(rejection?.message).toMatch(/src\/builder\.ts/);
    expect(state.rejections).toBe(1);
  });

  it("allows finish once required paths appear in the actual git diff", () => {
    const root = tempRoot();
    initGit(root);
    writeFileSync(join(root, "src/types.ts"), "export type T = 2;\n", "utf8");
    writeFileSync(
      join(root, "src/builder.ts"),
      "export function build() { return 1; }\n",
      "utf8",
    );
    const state = createActualDiffRequiredPathGateState();
    const rejection = evaluateActualDiffRequiredPathGate({
      userPrompt:
        "Update src/builder.ts and src/types.ts for the DAG cache.",
      workspaceRoot: root,
      state,
    });
    expect(rejection).toBeNull();
    expect(state.rejections).toBe(0);
  });

  it("rejects at most once even if the path remains missing", () => {
    const root = tempRoot();
    initGit(root);
    const state = createActualDiffRequiredPathGateState();
    const prompt = "Create src/builder.ts for the incremental DAG cache.";
    const first = evaluateActualDiffRequiredPathGate({
      userPrompt: prompt,
      workspaceRoot: root,
      state,
    });
    expect(first).not.toBeNull();
    const second = evaluateActualDiffRequiredPathGate({
      userPrompt: prompt,
      workspaceRoot: root,
      state,
    });
    expect(second).toBeNull();
    expect(state.rejections).toBe(1);
  });

  it("does not trust phantom in-memory edits — only actual diff", () => {
    const root = tempRoot();
    initGit(root);
    // Simulate: model "edited" builder.ts then rolled back — file matches HEAD.
    // In-memory counters would still list it; actual diff must not.
    const actual = listActualWorkspaceDiffPaths(root);
    expect(actual).not.toContain("src/builder.ts");
    expect(
      formatMissingRequiredPathsReject(["src/builder.ts"]),
    ).toContain(PRE_FINISH_GATE_MARKER);
  });
});
