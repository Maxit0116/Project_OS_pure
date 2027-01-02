/**
 * X4-A Fix 4 — Clean-context mid-run diagnostic pivot.
 *
 * After 4 consecutive failing bash test/check turns (or late-run still-red
 * with no new passing checkpoint), inject ONE compact pivot (≤250 tokens),
 * capped at 2 per run.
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
  MID_RUN_PIVOT_FAIL_STREAK,
  MID_RUN_PIVOT_MAX_CHARS,
  MID_RUN_PIVOT_MAX_PER_RUN,
  MID_RUN_PIVOT_TURN_FLOOR,
  buildMidRunDiagnosticPivotMessage,
  createMidRunDiagnosticPivotState,
  extractSharpestFailingAssertion,
  looksLikeTestOrCheckCommand,
  observeMidRunBashVerification,
  resetMidRunPivotStreakOnSourceEdit,
  shouldInjectMidRunDiagnosticPivot,
} from "../mid-run-diagnostic-pivot.js";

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
  const root = mkdtempSync(join(tmpdir(), "pos-x4a-pivot-"));
  roots.push(root);
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src/lock.ts"), "export const lock = 1;\n", "utf8");
  writeFileSync(join(root, "src/pool.ts"), "export const pool = 1;\n", "utf8");
  writeFileSync(join(root, "src/wal.ts"), "export const wal = 1;\n", "utf8");
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "x4a@test"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["config", "user.name", "x4a"], {
    cwd: root,
    encoding: "utf8",
  });
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
  return root;
}

describe("X4-A looksLikeTestOrCheckCommand", () => {
  it("accepts official runners and typecheck, rejects probes", () => {
    expect(looksLikeTestOrCheckCommand("npm test")).toBe(true);
    expect(looksLikeTestOrCheckCommand("npx vitest run")).toBe(true);
    expect(looksLikeTestOrCheckCommand("node --test test/a.test.js")).toBe(
      true,
    );
    expect(looksLikeTestOrCheckCommand("npx tsc --noEmit")).toBe(true);
    expect(looksLikeTestOrCheckCommand("npm run typecheck")).toBe(true);
    expect(looksLikeTestOrCheckCommand("cat src/lock.ts")).toBe(false);
    expect(looksLikeTestOrCheckCommand("node -e '1'")).toBe(false);
  });
});

describe("X4-A mid-run pivot streak & cap", () => {
  it("fires after 4 consecutive failing verification bash turns", () => {
    const state = createMidRunDiagnosticPivotState();
    for (let i = 1; i <= MID_RUN_PIVOT_FAIL_STREAK - 1; i += 1) {
      observeMidRunBashVerification({
        state,
        command: "npm test",
        ok: false,
        turn: i,
        output: `AssertionError: expected ${i} to equal 0`,
      });
      expect(
        shouldInjectMidRunDiagnosticPivot({ state, turn: i }),
      ).toBe(false);
    }
    observeMidRunBashVerification({
      state,
      command: "npm test",
      ok: false,
      turn: MID_RUN_PIVOT_FAIL_STREAK,
      output: "AssertionError: expected deadlock to clear",
    });
    expect(
      shouldInjectMidRunDiagnosticPivot({
        state,
        turn: MID_RUN_PIVOT_FAIL_STREAK,
      }),
    ).toBe(true);
  });

  it("resets streak on source edit and on passing verification", () => {
    const state = createMidRunDiagnosticPivotState();
    for (let i = 0; i < 3; i += 1) {
      observeMidRunBashVerification({
        state,
        command: "npm test",
        ok: false,
        turn: i + 1,
        output: "FAIL",
      });
    }
    expect(state.consecutiveFailingVerificationTurns).toBe(3);
    resetMidRunPivotStreakOnSourceEdit(state);
    expect(state.consecutiveFailingVerificationTurns).toBe(0);

    observeMidRunBashVerification({
      state,
      command: "npm test",
      ok: false,
      turn: 5,
      output: "FAIL again",
    });
    observeMidRunBashVerification({
      state,
      command: "npm test",
      ok: true,
      turn: 6,
      output: "ok",
    });
    expect(state.consecutiveFailingVerificationTurns).toBe(0);
    expect(state.lastPassingVerificationTurn).toBe(6);
  });

  it("fires late-run when still red past turn floor with no new green", () => {
    const state = createMidRunDiagnosticPivotState();
    observeMidRunBashVerification({
      state,
      command: "npm test",
      ok: false,
      turn: MID_RUN_PIVOT_TURN_FLOOR,
      output: "AssertionError: WAL recover missed frame",
    });
    expect(
      shouldInjectMidRunDiagnosticPivot({
        state,
        turn: MID_RUN_PIVOT_TURN_FLOOR,
      }),
    ).toBe(true);
  });

  it("caps at 2 pivots per run", () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src/lock.ts"), "export const lock = 2;\n", "utf8");
    const state = createMidRunDiagnosticPivotState();

    for (let n = 0; n < MID_RUN_PIVOT_MAX_PER_RUN; n += 1) {
      state.consecutiveFailingVerificationTurns = MID_RUN_PIVOT_FAIL_STREAK;
      state.lastFailingOutput = "AssertionError: still failing";
      expect(
        shouldInjectMidRunDiagnosticPivot({ state, turn: 10 + n }),
      ).toBe(true);
      const msg = buildMidRunDiagnosticPivotMessage({
        state,
        workspaceRoot: root,
      });
      expect(msg).toContain("[MID_RUN_DIAGNOSTIC_PIVOT]");
      expect(msg.length).toBeLessThanOrEqual(MID_RUN_PIVOT_MAX_CHARS);
      expect(msg).toMatch(/git diff --stat/i);
      expect(msg).toMatch(/Sharpest failing assertion/i);
      expect(msg).toMatch(/Untouched src\/ siblings/i);
    }

    state.consecutiveFailingVerificationTurns = MID_RUN_PIVOT_FAIL_STREAK;
    state.lastFailingOutput = "AssertionError: again";
    expect(
      shouldInjectMidRunDiagnosticPivot({ state, turn: 30 }),
    ).toBe(false);
    expect(state.pivotsInjected).toBe(MID_RUN_PIVOT_MAX_PER_RUN);
  });
});

describe("X4-A extractSharpestFailingAssertion", () => {
  it("pulls the sharpest assertion line from noisy output", () => {
    const out = [
      " RUN  v1.0",
      " ✓ ok",
      "AssertionError: expected true to equal false",
      "    at Object.<anonymous>",
    ].join("\n");
    expect(extractSharpestFailingAssertion(out)).toMatch(/AssertionError/);
  });
});
