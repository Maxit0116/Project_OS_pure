/**
 * X14 — Polyglot verification recognition, remaining-budget bash timeout
 * cap, last-green snapshot recovery, richer target extraction, mid-loop
 * coverage-gap nudge, and TS2307 missing-types pivot.
 */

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

import { isTestOrBuildCommand } from "../../harness/bash-test-watchdog.js";
import { looksLikeVerificationCommand } from "../watchdog/dead-end-circuit-breaker.js";
import {
  REMAINING_BUDGET_TIMEOUT_FLOOR_MS,
  REMAINING_BUDGET_TIMEOUT_RESERVE_MS,
  capTimeoutToRemainingBudget,
} from "../remaining-budget-timeout.js";
import {
  POST_GREEN_ADHOC_NUDGE_MARKER,
  createLastGreenRecoveryState,
  evaluatePostGreenAdHocFailureNudge,
  maybeRestoreLastGreenOnTerminal,
  observeDirtiedAfterGreen,
  observeLastGreenVerification,
} from "../last-green-recovery.js";
import {
  MID_LOOP_COVERAGE_MARKER,
  MID_LOOP_COVERAGE_NUDGE_LIMIT,
  createMidLoopCoverageNudgeState,
  evaluateMidLoopCoverageNudge,
} from "../mid-loop-coverage-nudge.js";
import {
  MISSING_TYPES_PIVOT_MARKER,
  createMissingTypesPivotState,
  evaluateMissingTypesPivot,
  extractMissingTypesHits,
} from "../missing-types-pivot.js";
import {
  extractActionVerbTargetSymbols,
  extractRequiredExistingFiles,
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

function tempWorkspace(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "pos-x14-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(root, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, body, "utf8");
  }
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x14@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x14"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
  return root;
}

describe("X14 polyglot isTestOrBuildCommand", () => {
  it.each([
    "make test",
    "make check",
    "make build",
    "make all",
    "javac Main.java",
    "java -cp out Main",
    "mvn test",
    "mvn -q verify",
    "gradle test",
    "./gradlew check",
    "gradlew build",
    "ctest --output-on-failure",
    "pytest -q",
    "cargo test",
    "go test ./...",
  ])("detects %s", (cmd) => {
    expect(isTestOrBuildCommand(cmd)).toBe(true);
  });

  it.each(["git status", "ls -la", "echo hello", "npm install"])(
    "rejects non-test %s",
    (cmd) => {
      expect(isTestOrBuildCommand(cmd)).toBe(false);
    },
  );
});

describe("X14 polyglot looksLikeVerificationCommand", () => {
  it.each([
    "make test",
    "make check",
    "make build",
    "javac src/Main.java",
    "java -cp build Main",
    "mvn test",
    "mvn verify",
    "gradle test",
    "./gradlew check",
    "ctest -j4",
    "pytest",
    "cargo test",
    "go test ./...",
    "npm test",
    "npx vitest run",
  ])("accepts official %s", (cmd) => {
    expect(looksLikeVerificationCommand(cmd)).toBe(true);
  });

  it.each([
    "cat src/a.ts",
    "node -e 'console.log(1)'",
    "node /tmp/probe.mjs",
    "ls -la",
    "echo hello",
  ])("rejects probe %s", (cmd) => {
    expect(looksLikeVerificationCommand(cmd)).toBe(false);
  });
});

describe("X14 capTimeoutToRemainingBudget", () => {
  it("caps requested timeout to remainingBudgetMs - 20_000 with 5s floor", () => {
    expect(capTimeoutToRemainingBudget(60_000, 45_000)).toBe(
      Math.max(
        REMAINING_BUDGET_TIMEOUT_FLOOR_MS,
        Math.min(60_000, 45_000 - REMAINING_BUDGET_TIMEOUT_RESERVE_MS),
      ),
    );
    expect(capTimeoutToRemainingBudget(60_000, 45_000)).toBe(25_000);
  });

  it("never goes below the 5s floor even when remaining is tiny", () => {
    expect(capTimeoutToRemainingBudget(60_000, 22_000)).toBe(5_000);
    expect(capTimeoutToRemainingBudget(60_000, 10_000)).toBe(5_000);
  });

  it("leaves requested timeout unchanged when no remaining budget is known", () => {
    expect(capTimeoutToRemainingBudget(60_000, undefined)).toBe(60_000);
    expect(capTimeoutToRemainingBudget(12_000, null)).toBe(12_000);
  });

  it("respects a shorter requested timeout under a large remaining budget", () => {
    expect(capTimeoutToRemainingBudget(8_000, 120_000)).toBe(8_000);
  });
});

describe("X14 last-green snapshot capture & terminal restore", () => {
  it("records lastGreenSnapshot on official verification exit 0", async () => {
    const root = tempWorkspace({
      "src/a.ts": "export const a = 1;\n",
    });
    const state = createLastGreenRecoveryState({ autoRestore: true });
    let capturedLabel: string | null = null;
    const ok = await observeLastGreenVerification({
      state,
      command: "make test",
      exitCode: 0,
      turn: 5,
      workspaceRoot: root,
      captureSnapshot: async ({ label }) => {
        capturedLabel = label;
        return { id: "green-snap-1", backend: "test" };
      },
    });
    expect(ok).toBe(true);
    expect(state.hasPassedVerification).toBe(true);
    expect(state.lastGreenSnapshot?.id).toBe("green-snap-1");
    expect(capturedLabel).toContain("last-green");
  });

  it("does not snapshot non-official probes even at exit 0", async () => {
    const root = tempWorkspace({ "src/a.ts": "export const a = 1;\n" });
    const state = createLastGreenRecoveryState();
    const ok = await observeLastGreenVerification({
      state,
      command: "cat src/a.ts",
      exitCode: 0,
      turn: 2,
      workspaceRoot: root,
      captureSnapshot: async () => ({ id: "should-not", backend: "test" }),
    });
    expect(ok).toBe(false);
    expect(state.hasPassedVerification).toBe(false);
    expect(state.lastGreenSnapshot).toBeNull();
  });

  it("restores lastGreenSnapshot on abort/max_turns when dirtied after green", async () => {
    const root = tempWorkspace({
      "src/a.ts": "export const a = 1;\n",
    });
    const state = createLastGreenRecoveryState({ autoRestore: true });
    await observeLastGreenVerification({
      state,
      command: "cargo test",
      exitCode: 0,
      turn: 3,
      workspaceRoot: root,
      captureSnapshot: async () => ({ id: "snap-green", backend: "mem" }),
    });

    // Dirty the workspace after green.
    writeFileSync(join(root, "src/a.ts"), "export const a = 999;\n", "utf8");
    observeDirtiedAfterGreen(state);
    expect(state.dirtiedAfterGreen).toBe(true);

    let restoredId: string | null = null;
    const restored = await maybeRestoreLastGreenOnTerminal({
      state,
      stopReason: "max_turns",
      workspaceRoot: root,
      restoreSnapshot: async ({ snapshot }) => {
        restoredId = snapshot.id;
        // Simulate restore.
        writeFileSync(join(root, "src/a.ts"), "export const a = 1;\n", "utf8");
        return true;
      },
    });
    expect(restored).toBe(true);
    expect(restoredId).toBe("snap-green");
    expect(state.terminalRestoresTriggered).toBe(1);
    expect(readFileSync(join(root, "src/a.ts"), "utf8")).toContain("a = 1");
  });

  it("does not restore on completed stopReason", async () => {
    const root = tempWorkspace({ "src/a.ts": "export const a = 1;\n" });
    const state = createLastGreenRecoveryState({ autoRestore: true });
    await observeLastGreenVerification({
      state,
      command: "go test ./...",
      exitCode: 0,
      turn: 1,
      workspaceRoot: root,
      captureSnapshot: async () => ({ id: "snap", backend: "mem" }),
    });
    observeDirtiedAfterGreen(state);
    const restored = await maybeRestoreLastGreenOnTerminal({
      state,
      stopReason: "completed",
      workspaceRoot: root,
      restoreSnapshot: async () => true,
    });
    expect(restored).toBe(false);
  });
});

describe("X14 post-green ad-hoc failure nudge", () => {
  it("injects a 1-line wrap-up nudge after official green + ad-hoc failure", async () => {
    const root = tempWorkspace({ "src/a.ts": "export const a = 1;\n" });
    const state = createLastGreenRecoveryState();
    await observeLastGreenVerification({
      state,
      command: "npm test",
      exitCode: 0,
      turn: 4,
      workspaceRoot: root,
    });

    const nudge = evaluatePostGreenAdHocFailureNudge({
      state,
      command: "node /tmp/stress.mjs",
      failedOrTimedOut: true,
    });
    expect(nudge).not.toBeNull();
    expect(nudge).toContain(POST_GREEN_ADHOC_NUDGE_MARKER);
    expect(nudge).toMatch(/Official verification already passed/i);
    expect(state.adhocNudgesTriggered).toBe(1);
  });

  it("does not nudge on official verification failures", async () => {
    const root = tempWorkspace({ "src/a.ts": "export const a = 1;\n" });
    const state = createLastGreenRecoveryState();
    await observeLastGreenVerification({
      state,
      command: "npm test",
      exitCode: 0,
      turn: 2,
      workspaceRoot: root,
    });
    const nudge = evaluatePostGreenAdHocFailureNudge({
      state,
      command: "npm test",
      failedOrTimedOut: true,
    });
    expect(nudge).toBeNull();
  });

  it("caps ad-hoc nudges at 2", async () => {
    const root = tempWorkspace({ "src/a.ts": "export const a = 1;\n" });
    const state = createLastGreenRecoveryState();
    await observeLastGreenVerification({
      state,
      command: "pytest",
      exitCode: 0,
      turn: 1,
      workspaceRoot: root,
    });
    expect(
      evaluatePostGreenAdHocFailureNudge({
        state,
        command: "cat src/a.ts",
        failedOrTimedOut: true,
      }),
    ).not.toBeNull();
    expect(
      evaluatePostGreenAdHocFailureNudge({
        state,
        command: "ls",
        failedOrTimedOut: true,
      }),
    ).not.toBeNull();
    expect(
      evaluatePostGreenAdHocFailureNudge({
        state,
        command: "echo x",
        failedOrTimedOut: true,
      }),
    ).toBeNull();
  });
});

describe("X14 richer target-symbol extraction (slash + and)", () => {
  it("extracts slash-separated types/contracts", () => {
    const symbols = extractActionVerbTargetSymbols(
      "Fix types/contracts so the API surface is consistent.",
    );
    expect(symbols).toEqual(expect.arrayContaining(["types", "contracts"]));
  });

  it("extracts 'lock and pool' conjunction", () => {
    const symbols = extractActionVerbTargetSymbols(
      "Fix lock and pool so concurrent access is safe.",
    );
    expect(symbols).toEqual(expect.arrayContaining(["lock", "pool"]));
  });

  it("maps slash/and symbols onto existing workspace files", () => {
    const root = tempWorkspace({
      "src/types.ts": "export type T = 1;\n",
      "src/contracts.ts": "export type C = 1;\n",
      "src/lock.ts": "export const lock = 1;\n",
      "src/pool.ts": "export const pool = 1;\n",
    });
    const fromSlash = extractRequiredExistingFiles(
      "Fix types/contracts in the shared API layer.",
      root,
    );
    expect(fromSlash).toEqual(
      expect.arrayContaining(["src/types.ts", "src/contracts.ts"]),
    );

    const fromAnd = extractRequiredExistingFiles(
      "Fix lock and pool for concurrency.",
      root,
    );
    expect(fromAnd).toEqual(
      expect.arrayContaining(["src/lock.ts", "src/pool.ts"]),
    );
  });

  it("does not split 'and' inside words like 'standard'", () => {
    const symbols = extractActionVerbTargetSymbols(
      "Fix standard behavior in the cache module.",
    );
    expect(symbols).not.toContain("st");
    expect(symbols).not.toContain("ard");
  });
});

describe("X14 mid-loop coverage-gap nudge (cap 2)", () => {
  it("fires when pressure signals and required files are untouched", () => {
    const root = tempWorkspace({
      "src/lock.ts": "export const lock = 1;\n",
      "src/pool.ts": "export const pool = 1;\n",
      "src/index.ts": "export {};\n",
    });
    const state = createMidLoopCoverageNudgeState();
    const gap = evaluateMidLoopCoverageNudge({
      userPrompt: "Fix lock and pool so concurrency holds.",
      workspaceRoot: root,
      state,
      editedFiles: ["src/index.ts"],
      pressureSignal: true,
      recentFailingOutput:
        "AssertionError: Expected 2 but received 1\nExpected: 2\nReceived: 1",
      isCodingTask: true,
    });
    expect(gap).not.toBeNull();
    expect(gap?.message).toContain(MID_LOOP_COVERAGE_MARKER);
    expect(gap?.missing).toEqual(
      expect.arrayContaining(["src/lock.ts", "src/pool.ts"]),
    );
    expect(gap?.assertionSummary).toBeTruthy();
    expect(state.nudgesTriggered).toBe(1);
  });

  it("returns null without pressure or when fully covered", () => {
    const root = tempWorkspace({
      "src/lock.ts": "export const lock = 1;\n",
      "src/pool.ts": "export const pool = 1;\n",
    });
    const state = createMidLoopCoverageNudgeState();
    expect(
      evaluateMidLoopCoverageNudge({
        userPrompt: "Fix lock and pool.",
        workspaceRoot: root,
        state,
        editedFiles: [],
        pressureSignal: false,
        isCodingTask: true,
      }),
    ).toBeNull();

    writeFileSync(join(root, "src/lock.ts"), "export const lock = 2;\n", "utf8");
    writeFileSync(join(root, "src/pool.ts"), "export const pool = 2;\n", "utf8");
    expect(
      evaluateMidLoopCoverageNudge({
        userPrompt: "Fix lock and pool.",
        workspaceRoot: root,
        state,
        editedFiles: ["src/lock.ts", "src/pool.ts"],
        pressureSignal: true,
        isCodingTask: true,
      }),
    ).toBeNull();
  });

  it("caps mid-loop coverage nudges at 2", () => {
    const root = tempWorkspace({
      "src/lock.ts": "export const lock = 1;\n",
      "src/pool.ts": "export const pool = 1;\n",
    });
    const state = createMidLoopCoverageNudgeState();
    for (let i = 0; i < MID_LOOP_COVERAGE_NUDGE_LIMIT; i += 1) {
      const gap = evaluateMidLoopCoverageNudge({
        userPrompt: "Fix lock and pool.",
        workspaceRoot: root,
        state,
        editedFiles: [],
        pressureSignal: true,
        isCodingTask: true,
      });
      expect(gap).not.toBeNull();
    }
    expect(
      evaluateMidLoopCoverageNudge({
        userPrompt: "Fix lock and pool.",
        workspaceRoot: root,
        state,
        editedFiles: [],
        pressureSignal: true,
        isCodingTask: true,
      }),
    ).toBeNull();
    expect(state.nudgesTriggered).toBe(MID_LOOP_COVERAGE_NUDGE_LIMIT);
  });
});

describe("X14 TS2307 / TS2552 missing-types pivot", () => {
  it("extracts TS2307 Cannot find module hits", () => {
    const hits = extractMissingTypesHits(
      "src/a.ts:1:24 - error TS2307: Cannot find module 'node:fs' or its corresponding type declarations.",
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]?.code).toBe("TS2307");
    expect(hits[0]?.target).toBe("node:fs");
  });

  it("extracts TS2552 Did you mean hits", () => {
    const hits = extractMissingTypesHits(
      "src/b.ts:2:10 - error TS2552: Cannot find name 'Buffer'. Did you mean 'buffer'?",
    );
    expect(hits).toHaveLength(1);
    expect(hits[0]?.code).toBe("TS2552");
    expect(hits[0]?.target).toBe("Buffer");
  });

  it("injects a concise pivot hint and caps repeats", () => {
    const state = createMissingTypesPivotState();
    const first = evaluateMissingTypesPivot({
      state,
      diagnosticText:
        "error TS2307: Cannot find module 'node:fs' or its corresponding type declarations.",
    });
    expect(first).not.toBeNull();
    expect(first?.message).toContain(MISSING_TYPES_PIVOT_MARKER);
    expect(first?.message).toMatch(/lacks type declarations/i);
    expect(first?.message).toMatch(/Do NOT import unavailable Node built-ins/i);
    expect(first?.message).toMatch(/node:fs/);
    expect(first?.message).toMatch(/pure language\/runtime-native/i);

    // Same module again → null (already hinted).
    expect(
      evaluateMissingTypesPivot({
        state,
        diagnosticText:
          "error TS2307: Cannot find module 'node:fs' or its corresponding type declarations.",
      }),
    ).toBeNull();

    // Different target still allowed within cap.
    const second = evaluateMissingTypesPivot({
      state,
      diagnosticText:
        "error TS2552: Cannot find name 'process'. Did you mean 'Process'?",
    });
    expect(second).not.toBeNull();
    expect(second?.hit.code).toBe("TS2552");

    // Cap exhausted.
    expect(
      evaluateMissingTypesPivot({
        state,
        diagnosticText:
          "error TS2307: Cannot find module 'node:path' or its corresponding type declarations.",
      }),
    ).toBeNull();
  });
});
