/**
 * V30 Track A — Completion & Checkpoint Guard unit tests.
 */

import { execSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  ATTEMPT_LEDGER_MAX_LINES,
  CompletionAndCheckpointGuard,
  DIRTY_SINCE_LAST_TEST_REJECT,
  FLAT_REGRESS_CYCLE_THRESHOLD,
  POST_ROLLBACK_EDIT_NUDGE,
  POST_ROLLBACK_ZERO_EDIT_TURNS,
  PRE_FINISH_GATE_MAX_REJECTIONS,
  TIME_TO_FIRST_EDIT_NUDGE,
  TIME_TO_FIRST_EDIT_NUDGE_COOLDOWN_TURNS,
  TIME_TO_FIRST_EDIT_TOOL_CALL_THRESHOLD,
  TIME_TO_FIRST_EDIT_TURN_THRESHOLD,
  ZERO_EDIT_FINISH_REJECT,
  buildAttemptAndDiffLedger,
  createCompletionAndCheckpointGuard,
  extractPromptNamedExistingPaths,
  formatUntouchedPromptFilesWarning,
  isStrictlyBetterScore,
  listModifiedSourceFiles,
  parseTestRunnerScore,
  resolveCompletionAndCheckpointGuard,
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

function tempRoot(prefix = "pos-v30-guard-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

function initGitRepo(root: string): void {
  execSync("git init", { cwd: root, stdio: "ignore" });
  execSync("git config user.email 'v30@test.local'", {
    cwd: root,
    stdio: "ignore",
  });
  execSync("git config user.name 'v30'", { cwd: root, stdio: "ignore" });
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "types.ts"), "export type T = 1;\n", "utf8");
  writeFileSync(join(root, "src", "builder.ts"), "export const b = 1;\n", "utf8");
  writeFileSync(join(root, "src", "app.ts"), "export const a = 0;\n", "utf8");
  execSync("git add -A && git commit -m init", { cwd: root, stdio: "ignore" });
}

describe("parseTestRunnerScore", () => {
  it("parses vitest / jest / node --test / mocha / tsc summaries", () => {
    expect(
      parseTestRunnerScore("Tests  2 failed | 8 passed (10)"),
    ).toEqual({ failed: 2, passed: 8 });
    expect(
      parseTestRunnerScore("Tests:       2 failed, 8 passed, 10 total"),
    ).toEqual({ failed: 2, passed: 8 });
    expect(
      parseTestRunnerScore("# tests 10\n# pass 8\n# fail 2\n"),
    ).toEqual({ passed: 8, failed: 2 });
    expect(
      parseTestRunnerScore("ℹ tests 1\nℹ pass 0\nℹ fail 1\n"),
    ).toEqual({ passed: 0, failed: 1 });
    expect(parseTestRunnerScore("8 passing\n2 failing")).toEqual({
      passed: 8,
      failed: 2,
    });
    expect(
      parseTestRunnerScore("src/a.ts(1,1): error TS2322: Type mismatch\nerror TS2304: x"),
    ).toEqual({ passed: 0, failed: 2 });
    expect(parseTestRunnerScore("random noise")).toBeNull();
  });
});

describe("isStrictlyBetterScore", () => {
  it("prefers more passes, then fewer fails", () => {
    expect(isStrictlyBetterScore({ passed: 1, failed: 5 }, null)).toBe(true);
    expect(
      isStrictlyBetterScore(
        { passed: 3, failed: 4 },
        { passed: 2, failed: 1 },
      ),
    ).toBe(true);
    expect(
      isStrictlyBetterScore(
        { passed: 2, failed: 1 },
        { passed: 2, failed: 3 },
      ),
    ).toBe(true);
    expect(
      isStrictlyBetterScore(
        { passed: 2, failed: 3 },
        { passed: 2, failed: 1 },
      ),
    ).toBe(false);
    expect(
      isStrictlyBetterScore(
        { passed: 2, failed: 1 },
        { passed: 2, failed: 1 },
      ),
    ).toBe(false);
  });
});

describe("best-checkpoint snapshot / restore vs empty-HEAD wipe", () => {
  it("captures bestCheckpoint on improving score with source diff and restores it", () => {
    const root = tempRoot();
    initGitRepo(root);
    const guard = createCompletionAndCheckpointGuard();

    writeFileSync(
      join(root, "src", "app.ts"),
      "export const a = 1; // partial fix\n",
      "utf8",
    );
    guard.observeSourceEdit(["src/app.ts"]);
    const first = guard.observeTestOutput({
      output: "Tests  3 failed | 2 passed (5)",
      workspaceRoot: root,
      turn: 2,
    });
    // First parsed score is a baseline capture, not an improving cycle.
    expect(first.improved).toBe(false);
    expect(first.capturedBestCheckpoint).toBe(true);
    expect(guard.hasBestCheckpointWithEdits()).toBe(true);
    expect(listModifiedSourceFiles(root)).toContain("src/app.ts");

    // Regress: worse edits.
    writeFileSync(
      join(root, "src", "app.ts"),
      "export const a = 999; // broken worse\n",
      "utf8",
    );
    guard.observeSourceEdit(["src/app.ts"]);
    guard.observeTestOutput({
      output: "Tests  5 failed | 0 passed (5)",
      workspaceRoot: root,
      turn: 3,
    });

    // Flat cycles to unlock rollback gate.
    for (let i = 0; i < FLAT_REGRESS_CYCLE_THRESHOLD; i += 1) {
      guard.observeSourceEdit(["src/app.ts"]);
      guard.observeTestOutput({
        output: "Tests  5 failed | 0 passed (5)",
        workspaceRoot: root,
        turn: 4 + i,
      });
    }
    expect(guard.shouldAllowDeadEndRollback()).toBe(true);

    const restored = guard.restoreBestCheckpoint(root);
    expect(restored).not.toBeNull();
    expect(restored!.checkpoint.score).toEqual({ passed: 2, failed: 3 });
    expect(readFileSync(join(root, "src", "app.ts"), "utf8")).toContain(
      "partial fix",
    );
    expect(readFileSync(join(root, "src", "app.ts"), "utf8")).not.toContain(
      "999",
    );
    expect(guard.getTelemetry().bestCheckpointRestores).toBe(1);
    expect(restored!.ledger).toMatch(/Attempt & Diff Ledger/);
    expect(restored!.ledger).toMatch(/Make a targeted code edit/);
    expect(restored!.ledger.split("\n").length).toBeLessThanOrEqual(
      ATTEMPT_LEDGER_MAX_LINES,
    );
  });

  it("does not treat empty-HEAD as bestCheckpoint when no scored edits exist", () => {
    const root = tempRoot();
    initGitRepo(root);
    const guard = createCompletionAndCheckpointGuard();
    expect(guard.hasBestCheckpointWithEdits()).toBe(false);
    expect(guard.restoreBestCheckpoint(root)).toBeNull();
    expect(guard.getTelemetry().bestCheckpointRestores).toBe(0);
  });

  it("snapshot backend restores when workspace is not a git repo", () => {
    const root = tempRoot("pos-v30-snap-");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "a.ts"), "export const n = 1;\n", "utf8");
    const guard = createCompletionAndCheckpointGuard();
    // Non-git: listModifiedSourceFiles is empty — rely on observed edit paths.
    guard.observeSourceEdit(["src/a.ts"]);
    // Force capture via observe with a synthetic score; porcelain empty so
    // edited paths fall back to observed set.
    const captured = guard.observeTestOutput({
      output: "# tests 2\n# pass 1\n# fail 1\n",
      workspaceRoot: root,
      turn: 1,
    });
    // Without git porcelain, edited fallback uses observeSourceEdit paths.
    expect(captured.capturedBestCheckpoint).toBe(true);
    writeFileSync(join(root, "src", "a.ts"), "export const n = 99;\n", "utf8");
    const restored = guard.restoreBestCheckpoint(root);
    expect(restored).not.toBeNull();
    expect(readFileSync(join(root, "src", "a.ts"), "utf8")).toContain(
      "n = 1",
    );
  });
});

describe("no-rollback while improving", () => {
  it("blocks rollback while failure count improves; allows after ≥3 flat cycles", () => {
    const root = tempRoot();
    initGitRepo(root);
    const guard = createCompletionAndCheckpointGuard();

    writeFileSync(join(root, "src", "app.ts"), "export const a = 1;\n", "utf8");
    guard.observeSourceEdit(["src/app.ts"]);
    guard.observeTestOutput({
      output: "Tests  4 failed | 1 passed (5)",
      workspaceRoot: root,
      turn: 1,
    });
    expect(guard.shouldAllowDeadEndRollback()).toBe(false);

    writeFileSync(join(root, "src", "app.ts"), "export const a = 2;\n", "utf8");
    guard.observeSourceEdit(["src/app.ts"]);
    guard.observeTestOutput({
      output: "Tests  2 failed | 3 passed (5)",
      workspaceRoot: root,
      turn: 2,
    });
    expect(guard.shouldAllowDeadEndRollback()).toBe(false);
    expect(guard.getConsecutiveFlatOrRegressed()).toBe(0);

    for (let i = 0; i < 2; i += 1) {
      guard.observeSourceEdit(["src/app.ts"]);
      guard.observeTestOutput({
        output: "Tests  2 failed | 3 passed (5)",
        workspaceRoot: root,
        turn: 3 + i,
      });
      expect(guard.shouldAllowDeadEndRollback()).toBe(false);
    }

    guard.observeSourceEdit(["src/app.ts"]);
    guard.observeTestOutput({
      output: "Tests  2 failed | 3 passed (5)",
      workspaceRoot: root,
      turn: 5,
    });
    expect(guard.getConsecutiveFlatOrRegressed()).toBe(
      FLAT_REGRESS_CYCLE_THRESHOLD,
    );
    expect(guard.shouldAllowDeadEndRollback()).toBe(true);
  });

  it("allows rollback after 3 consecutive non-improving baseline cycles", () => {
    const root = tempRoot();
    initGitRepo(root);
    const guard = createCompletionAndCheckpointGuard();
    writeFileSync(join(root, "src", "app.ts"), "export const a = 1;\n", "utf8");

    for (let i = 0; i < FLAT_REGRESS_CYCLE_THRESHOLD; i += 1) {
      guard.observeSourceEdit(["src/app.ts"]);
      guard.observeTestOutput({
        output: "# tests 1\n# pass 0\n# fail 1\n",
        workspaceRoot: root,
        turn: 1 + i,
      });
      if (i + 1 < FLAT_REGRESS_CYCLE_THRESHOLD) {
        expect(guard.shouldAllowDeadEndRollback()).toBe(false);
      }
    }
    expect(guard.getConsecutiveFlatOrRegressed()).toBe(
      FLAT_REGRESS_CYCLE_THRESHOLD,
    );
    expect(guard.shouldAllowDeadEndRollback()).toBe(true);
  });

  it("defers (allows) legacy rollback when no scores were ever parsed", () => {
    const guard = createCompletionAndCheckpointGuard();
    guard.observeSourceEdit(["src/x.ts"]);
    guard.observeTestOutput({
      output: "not a test runner line",
      workspaceRoot: tempRoot(),
      turn: 1,
    });
    expect(guard.shouldAllowDeadEndRollback()).toBe(true);
  });
});

describe("compact attempt ledger preservation on prune", () => {
  it("buildAttemptAndDiffLedger stays ≤12 lines with mandate", () => {
    const ledger = buildAttemptAndDiffLedger({
      editedPaths: ["src/a.ts", "src/b.ts", "src/c.ts"],
      bestScore: { passed: 4, failed: 1 },
      lastFailingAssertion: "AssertionError: expected 1 to equal 2",
      restoredFromBestCheckpoint: true,
    });
    const lines = ledger.split("\n");
    expect(lines.length).toBeLessThanOrEqual(ATTEMPT_LEDGER_MAX_LINES);
    expect(ledger).toMatch(/Files previously edited: src\/a\.ts/);
    expect(ledger).toMatch(/Best passing score restored: 4 passed \/ 1 failed/);
    expect(ledger).toMatch(/Last failing assertion: AssertionError/);
    expect(ledger).toMatch(
      /Make a targeted code edit in your next turn rather than re-reading the whole repo/,
    );
  });

  it("buildLedgerForPrune preserves structured ledger after restore", () => {
    const root = tempRoot();
    initGitRepo(root);
    const guard = createCompletionAndCheckpointGuard();
    writeFileSync(join(root, "src", "app.ts"), "export const a = 3;\n", "utf8");
    guard.observeSourceEdit(["src/app.ts"]);
    guard.observeTestOutput({
      output: "Tests  1 failed | 4 passed (5)\nAssertionError: boom",
      workspaceRoot: root,
      turn: 1,
    });
    guard.restoreBestCheckpoint(root);
    const ledger = guard.buildLedgerForPrune(true);
    expect(ledger.split("\n").length).toBeLessThanOrEqual(
      ATTEMPT_LEDGER_MAX_LINES,
    );
    expect(ledger).toMatch(/src\/app\.ts/);
  });
});

describe("time-to-first-edit guard trigger & cap", () => {
  it("nudges at turn≥8 with 0 source mutations, then respects cooldown", () => {
    const root = tempRoot();
    initGitRepo(root);
    const guard = createCompletionAndCheckpointGuard();

    expect(
      guard.maybeTimeToFirstEditNudge({
        turn: TIME_TO_FIRST_EDIT_TURN_THRESHOLD - 1,
        toolCalls: 0,
        workspaceRoot: root,
      }),
    ).toBeNull();

    const first = guard.maybeTimeToFirstEditNudge({
      turn: TIME_TO_FIRST_EDIT_TURN_THRESHOLD,
      toolCalls: 0,
      workspaceRoot: root,
    });
    expect(first?.kind).toBe("time_to_first_edit");
    expect(first?.message).toBe(TIME_TO_FIRST_EDIT_NUDGE);
    expect(guard.getTelemetry().zeroEditGuardTriggers).toBe(1);

    expect(
      guard.maybeTimeToFirstEditNudge({
        turn: TIME_TO_FIRST_EDIT_TURN_THRESHOLD + 1,
        toolCalls: 4,
        workspaceRoot: root,
      }),
    ).toBeNull();

    const second = guard.maybeTimeToFirstEditNudge({
      turn:
        TIME_TO_FIRST_EDIT_TURN_THRESHOLD +
        TIME_TO_FIRST_EDIT_NUDGE_COOLDOWN_TURNS,
      toolCalls: TIME_TO_FIRST_EDIT_TOOL_CALL_THRESHOLD,
      workspaceRoot: root,
    });
    expect(second?.kind).toBe("time_to_first_edit");
    expect(guard.getTelemetry().zeroEditGuardTriggers).toBe(2);
  });

  it("also triggers on toolCalls≥16 before turn 8", () => {
    const root = tempRoot();
    initGitRepo(root);
    const guard = createCompletionAndCheckpointGuard();
    const nudge = guard.maybeTimeToFirstEditNudge({
      turn: 3,
      toolCalls: TIME_TO_FIRST_EDIT_TOOL_CALL_THRESHOLD,
      workspaceRoot: root,
    });
    expect(nudge?.kind).toBe("time_to_first_edit");
  });

  it("suppresses explore nudge once source files are modified", () => {
    const root = tempRoot();
    initGitRepo(root);
    writeFileSync(join(root, "src", "app.ts"), "export const a = 7;\n", "utf8");
    const guard = createCompletionAndCheckpointGuard();
    guard.observeSourceEdit(["src/app.ts"]);
    expect(
      guard.maybeTimeToFirstEditNudge({
        turn: 20,
        toolCalls: 40,
        workspaceRoot: root,
      }),
    ).toBeNull();
  });

  it("injects post-rollback edit nudge after 2 zero-edit turns", () => {
    const root = tempRoot();
    initGitRepo(root);
    const guard = createCompletionAndCheckpointGuard();
    writeFileSync(join(root, "src", "app.ts"), "export const a = 1;\n", "utf8");
    guard.observeSourceEdit(["src/app.ts"]);
    guard.observeTestOutput({
      output: "Tests  1 failed | 1 passed (2)",
      workspaceRoot: root,
      turn: 1,
    });
    expect(guard.restoreBestCheckpoint(root)).not.toBeNull();

    // After restore, turnsSinceRollback starts at 0; nudge only after
    // ≥ POST_ROLLBACK_ZERO_EDIT_TURNS observeTurnAfterRollback calls.
    for (let i = 0; i < POST_ROLLBACK_ZERO_EDIT_TURNS - 1; i += 1) {
      guard.observeTurnAfterRollback();
      expect(
        guard.maybeTimeToFirstEditNudge({
          turn: 2 + i,
          toolCalls: 4 + i,
          workspaceRoot: root,
        }),
      ).toBeNull();
    }
    guard.observeTurnAfterRollback();
    const nudge = guard.maybeTimeToFirstEditNudge({
      turn: 10,
      toolCalls: 8,
      workspaceRoot: root,
    });
    expect(nudge?.kind).toBe("post_rollback_edit");
    expect(nudge?.message).toBe(POST_ROLLBACK_EDIT_NUDGE);
    expect(guard.getTelemetry().zeroEditGuardTriggers).toBeGreaterThanOrEqual(
      1,
    );

    // Single-shot — no second post-rollback nudge.
    guard.observeTurnAfterRollback();
    expect(
      guard.maybeTimeToFirstEditNudge({
        turn: 11,
        toolCalls: 9,
        workspaceRoot: root,
      })?.kind,
    ).not.toBe("post_rollback_edit");
  });
});

describe("pre-finish gates & max-2 rejection cap", () => {
  it("rejects zero-edit finish once", () => {
    const root = tempRoot();
    initGitRepo(root);
    const guard = createCompletionAndCheckpointGuard();
    const rejection = guard.evaluatePreFinishGate({
      userPrompt: "Fix the bug in the service",
      workspaceRoot: root,
    });
    expect(rejection?.reason).toBe("zero_edit");
    expect(rejection?.message).toBe(ZERO_EDIT_FINISH_REJECT);
    expect(guard.getTelemetry().preFinishGateTriggers).toBe(1);
    expect(guard.getTelemetry().zeroEditGuardTriggers).toBe(1);
  });

  it("rejects when prompt-named existing files are untouched", () => {
    const root = tempRoot();
    initGitRepo(root);
    writeFileSync(join(root, "src", "app.ts"), "export const a = 2;\n", "utf8");
    const guard = createCompletionAndCheckpointGuard();
    guard.observeSourceEdit(["src/app.ts"]);

    const named = extractPromptNamedExistingPaths(
      "Please update src/types.ts and src/builder.ts for the DAG cache.",
      root,
    );
    expect(named).toEqual(["src/builder.ts", "src/types.ts"]);

    const rejection = guard.evaluatePreFinishGate({
      userPrompt:
        "Refactor the barrel — update src/types.ts and src/builder.ts",
      workspaceRoot: root,
    });
    expect(rejection?.reason).toBe("prompt_named_untouched");
    expect(rejection?.message).toMatch(/src\/types\.ts/);
    expect(formatUntouchedPromptFilesWarning(["src/types.ts"])).toMatch(
      /unmodified/,
    );
  });

  it("rejects dirty-since-last-test after a prior passing run", () => {
    const root = tempRoot();
    initGitRepo(root);
    const guard = createCompletionAndCheckpointGuard();
    writeFileSync(join(root, "src", "app.ts"), "export const a = 1;\n", "utf8");
    guard.observeSourceEdit(["src/app.ts"]);
    guard.observeTestOutput({
      output: "Tests  0 failed | 5 passed (5)",
      workspaceRoot: root,
      turn: 1,
    });
    writeFileSync(join(root, "src", "app.ts"), "export const a = 2;\n", "utf8");
    guard.observeSourceEdit(["src/app.ts"]);

    const rejection = guard.evaluatePreFinishGate({
      userPrompt: "Fix src/app.ts off-by-one",
      workspaceRoot: root,
    });
    expect(rejection?.reason).toBe("dirty_since_last_test");
    expect(rejection?.message).toBe(DIRTY_SINCE_LAST_TEST_REJECT);
  });

  it("hard-caps pre-finish rejections at 2 so it cannot loop forever", () => {
    const root = tempRoot();
    initGitRepo(root);
    const guard = createCompletionAndCheckpointGuard({
      preFinishMaxRejections: PRE_FINISH_GATE_MAX_REJECTIONS,
    });

    const r1 = guard.evaluatePreFinishGate({
      userPrompt: "do something",
      workspaceRoot: root,
    });
    expect(r1?.reason).toBe("zero_edit");
    const r2 = guard.evaluatePreFinishGate({
      userPrompt: "do something",
      workspaceRoot: root,
    });
    expect(r2?.reason).toBe("zero_edit");
    expect(guard.getTelemetry().preFinishGateTriggers).toBe(2);

    const r3 = guard.evaluatePreFinishGate({
      userPrompt: "do something",
      workspaceRoot: root,
    });
    expect(r3).toBeNull();
    expect(guard.getTelemetry().preFinishGateTriggers).toBe(2);
  });
});

describe("resolveCompletionAndCheckpointGuard", () => {
  it("defaults on with builtins and respects explicit opt-out", () => {
    expect(resolveCompletionAndCheckpointGuard({})).toBeInstanceOf(
      CompletionAndCheckpointGuard,
    );
    expect(
      resolveCompletionAndCheckpointGuard({
        completionAndCheckpointGuard: false,
      }),
    ).toBeNull();
    expect(
      resolveCompletionAndCheckpointGuard({ includeBuiltins: false }),
    ).toBeNull();
  });
});

describe("extractPromptNamedExistingPaths", () => {
  it("only returns paths that exist on disk", () => {
    const root = tempRoot();
    initGitRepo(root);
    const found = extractPromptNamedExistingPaths(
      "Touch src/types.ts and also src/missing-file.ts please",
      root,
    );
    expect(found).toEqual(["src/types.ts"]);
    expect(existsSync(join(root, "src", "types.ts"))).toBe(true);
  });
});
