/**
 * Path C V24 — post-green zero-edit exit-0 bash spin guard + git-native
 * dead-end rollback checkpoint (Path #3).
 */

import { execSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { writeCapabilityContext } from "../harness/tool-policy.js";
import { runAgentToolLoop } from "./loop-engine.js";
import { assertPrefixCacheSafe } from "./model-tiering/prefix-stability.js";
import type {
  AgentLoopMessage,
  AgentModelTurnRequest,
  AgentModelTurnResponse,
  AgentToolLoopModel,
} from "./types.js";
import { buildPostRollbackPivotBrief } from "./verifier/clean-context-diagnostician.js";
import {
  createDeadEndCircuitBreaker,
} from "./watchdog/dead-end-circuit-breaker.js";
import {
  assertOpenAiCompatibleMessagePairing,
  createDeadEndRollbackCheckpoint,
  pruneRevertedTurnsOnRollback,
} from "./watchdog/dead-end-rollback.js";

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

const roots: string[] = [];

function tempWorkspace(prefix = "pos-v24-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  mkdirSync(join(root, ".projectos"), { recursive: true });
  return root;
}

function initGitRepo(root: string): void {
  execSync("git init", { cwd: root, stdio: "ignore" });
  execSync('git config user.email "v24@test.local"', {
    cwd: root,
    stdio: "ignore",
  });
  execSync('git config user.name "V24 Test"', { cwd: root, stdio: "ignore" });
  writeFileSync(join(root, "src.js"), "export const n = 1;\n", "utf8");
  execSync("git add -A && git commit -m init", { cwd: root, stdio: "ignore" });
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    try {
      rmSync(root, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe("V24 / V25 zero-edit exit-0 bash spin guard", () => {
  it("soft-nudges conclude at 3 varied exit-0 bash when verification is green", () => {
    const breaker = createDeadEndCircuitBreaker({
      zeroEditExit0SoftThreshold: 3,
      zeroEditExit0HardThreshold: 5,
    });
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: { path: "a.ts", old_string: "a", new_string: "b" },
      ok: true,
      content: "ok",
    });
    expect(breaker.hasObservedSourceEdit()).toBe(true);
    // Green latch: official tests already passed.
    breaker.observeBashResult({
      toolName: "bash",
      arguments: { command: "node --test test.mjs" },
      ok: true,
      content: "ok\n",
      turn: 1,
    });
    expect(breaker.getLastVerificationPassed()).toBe(true);
    // Reset streak for the post-green probe spin (edit already happened).
    // Re-edit would clear green — instead keep green and spin on probes.
    breaker.observeVerificationPassed();

    const commands = [
      "node -e \"console.log(1)\"",
      "ls -la",
      "cat src/a.ts",
    ];
    // Manually bump via observeBashResult — first observation above counted 1.
    // Clear by observing a non-zero then three exit-0 probes after re-latching.
    breaker.observeBashResult({
      toolName: "bash",
      arguments: { command: "false" },
      ok: false,
      isError: true,
      content: "fail",
      turn: 2,
    });
    // Non-zero resets streak but also isn't a verification command — green stays
    // unless we clear it. Re-latch green explicitly for the post-green case.
    breaker.observeVerificationPassed();

    const pivots = [];
    for (let i = 0; i < 3; i += 1) {
      pivots.push(
        breaker.observeBashResult({
          toolName: "bash",
          arguments: { command: commands[i]! },
          ok: true,
          content: `ok ${i}\n`,
          turn: i + 3,
        }),
      );
    }
    expect(pivots[0]).toBeNull();
    expect(pivots[1]).toBeNull();
    expect(pivots[2]?.kind).toBe("soft_nudge");
    expect(pivots[2]?.userMessage).toMatch(/ZERO source edits/i);
    expect(pivots[2]?.userMessage).toMatch(/conclude/i);
    expect(pivots[2]?.userMessage).not.toMatch(/pivot\/redesign/i);
    expect(breaker.getZeroEditExit0BashStreak()).toBe(3);
  });

  it("soft-nudges pivot/redesign (never conclude) when verification is still failing", () => {
    const breaker = createDeadEndCircuitBreaker({
      zeroEditExit0SoftThreshold: 3,
      zeroEditExit0HardThreshold: 5,
    });
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: { path: "a.ts", old_string: "a", new_string: "b" },
      ok: true,
      content: "ok",
    });
    // Failing official test — green must stay false.
    breaker.observeBashResult({
      toolName: "bash",
      arguments: { command: "npm test" },
      ok: false,
      isError: true,
      content: "FAIL assertion",
      turn: 1,
    });
    expect(breaker.getLastVerificationPassed()).toBe(false);

    const pivots = [];
    for (let i = 0; i < 3; i += 1) {
      pivots.push(
        breaker.observeBashResult({
          toolName: "bash",
          arguments: { command: `cat probe-${i}.txt` },
          ok: true,
          content: `probe ${i}`,
          turn: i + 2,
        }),
      );
    }
    expect(pivots[2]?.kind).toBe("soft_nudge");
    expect(pivots[2]?.userMessage).toMatch(/pivot\/redesign/i);
    expect(pivots[2]?.userMessage).toMatch(/failing assertion/i);
    expect(pivots[2]?.userMessage).not.toMatch(/conclude/i);
    expect(breaker.getLastVerificationPassed()).toBe(false);
  });

  it("hard-blocks at streak ≥5 with varied exit-0 commands", () => {
    const breaker = createDeadEndCircuitBreaker({
      zeroEditExit0SoftThreshold: 3,
      zeroEditExit0HardThreshold: 5,
    });
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: { path: "a.ts", old_string: "a", new_string: "b" },
      ok: true,
    });
    breaker.observeVerificationPassed();

    for (let i = 0; i < 4; i += 1) {
      breaker.observeBashResult({
        toolName: "bash",
        arguments: { command: `node -e "console.log(${i})"` },
        ok: true,
        content: `out ${i}`,
        turn: i + 1,
      });
    }
    expect(breaker.getZeroEditExit0BashStreak()).toBe(4);

    // 5th call is hard-blocked pre-exec (streak+1 >= 5 after soft nudge).
    const blocked = breaker.maybeBlockBash({
      toolName: "bash",
      arguments: { command: "node -e \"console.log('spin')\"" },
    });
    expect(blocked).not.toBeNull();
    expect(blocked!.reason).toBe("zero_edit_exit0_spin");
    expect(blocked!.content).toMatch(/hard-blocked zero-edit exit-0/i);
    expect(blocked!.content).toMatch(/conclude/i);

    const observed = breaker.observeBashResult({
      toolName: "bash",
      arguments: { command: "node -e \"console.log('spin')\"" },
      ok: false,
      isError: true,
      content: blocked!.content,
      turn: 5,
      blocked: true,
    });
    expect(observed?.kind).toBe("hard_block");
  });

  it("hard-block content pivots (never concludes) when verification failed", () => {
    const breaker = createDeadEndCircuitBreaker({
      zeroEditExit0SoftThreshold: 3,
      zeroEditExit0HardThreshold: 5,
    });
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: { path: "a.ts", old_string: "a", new_string: "b" },
      ok: true,
    });
    breaker.observeVerificationFailed();

    for (let i = 0; i < 4; i += 1) {
      breaker.observeBashResult({
        toolName: "bash",
        arguments: { command: `ls ${i}` },
        ok: true,
        content: "ok",
        turn: i + 1,
      });
    }
    const blocked = breaker.maybeBlockBash({
      toolName: "bash",
      arguments: { command: "cat still-spinning" },
    });
    expect(blocked).not.toBeNull();
    expect(blocked!.content).toMatch(/pivot\/redesign/i);
    expect(blocked!.content).not.toMatch(/conclude immediately/i);
  });

  it("resets zero-edit streak on real source edit or non-zero bash", () => {
    const breaker = createDeadEndCircuitBreaker();
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: { path: "a.ts", old_string: "a", new_string: "b" },
      ok: true,
    });
    for (let i = 0; i < 2; i += 1) {
      breaker.observeBashResult({
        toolName: "bash",
        arguments: { command: `echo ${i}` },
        ok: true,
        content: "ok",
        turn: i + 1,
      });
    }
    expect(breaker.getZeroEditExit0BashStreak()).toBe(2);

    // Non-zero exit resets.
    breaker.observeBashResult({
      toolName: "bash",
      arguments: { command: "false" },
      ok: false,
      isError: true,
      content: "failed",
      turn: 3,
    });
    expect(breaker.getZeroEditExit0BashStreak()).toBe(0);

    breaker.observeBashResult({
      toolName: "bash",
      arguments: { command: "echo again" },
      ok: true,
      content: "ok",
      turn: 4,
    });
    expect(breaker.getZeroEditExit0BashStreak()).toBe(1);

    // Real edit resets.
    breaker.observeEditResult({
      toolName: "write_file",
      arguments: { path: "b.ts", contents: "x" },
      ok: true,
    });
    expect(breaker.getZeroEditExit0BashStreak()).toBe(0);
  });

  it("does not count exit-0 bash before any source edit", () => {
    const breaker = createDeadEndCircuitBreaker();
    for (let i = 0; i < 6; i += 1) {
      const pivot = breaker.observeBashResult({
        toolName: "bash",
        arguments: { command: `echo ${i}` },
        ok: true,
        content: "ok",
        turn: i + 1,
      });
      expect(pivot?.kind === "soft_nudge" || pivot?.kind === "hard_block").toBe(
        false,
      );
    }
    expect(breaker.getZeroEditExit0BashStreak()).toBe(0);
  });
});

describe("V27.1 official-test-only lastVerificationPassed", () => {
  it("does NOT latch green for node /tmp/debug.mjs exiting 0", () => {
    const breaker = createDeadEndCircuitBreaker();
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: { path: "a.ts", old_string: "a", new_string: "b" },
      ok: true,
    });
    expect(breaker.getLastVerificationPassed()).toBe(false);

    breaker.observeBashResult({
      toolName: "bash",
      arguments: { command: "node /tmp/debug.mjs" },
      ok: true,
      content: "ok\n",
      turn: 1,
    });
    expect(breaker.getLastVerificationPassed()).toBe(false);

    // Inline eval / tsx scratch scripts also must not latch green.
    breaker.observeBashResult({
      toolName: "bash",
      arguments: { command: "node -e \"console.log('probe')\"" },
      ok: true,
      content: "probe\n",
      turn: 2,
    });
    expect(breaker.getLastVerificationPassed()).toBe(false);

    breaker.observeBashResult({
      toolName: "bash",
      arguments: { command: "tsx /tmp/scratch.ts" },
      ok: true,
      content: "ok\n",
      turn: 3,
    });
    expect(breaker.getLastVerificationPassed()).toBe(false);

    breaker.observeBashResult({
      toolName: "bash",
      arguments: { command: "cat src/a.ts" },
      ok: true,
      content: "export {}\n",
      turn: 4,
    });
    expect(breaker.getLastVerificationPassed()).toBe(false);
  });

  it("never hard-blocks node --test test.ts when lastVerificationPassed is false", () => {
    const breaker = createDeadEndCircuitBreaker({
      zeroEditExit0SoftThreshold: 3,
      zeroEditExit0HardThreshold: 5,
    });
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: { path: "a.ts", old_string: "a", new_string: "b" },
      ok: true,
    });
    expect(breaker.getLastVerificationPassed()).toBe(false);

    // Build zero-edit exit-0 streak with probe commands.
    for (let i = 0; i < 4; i += 1) {
      breaker.observeBashResult({
        toolName: "bash",
        arguments: { command: `node -e "console.log(${i})"` },
        ok: true,
        content: `out ${i}`,
        turn: i + 1,
      });
    }
    expect(breaker.getZeroEditExit0BashStreak()).toBe(4);
    expect(breaker.getLastVerificationPassed()).toBe(false);

    // Probe bash would be hard-blocked…
    const probeBlocked = breaker.maybeBlockBash({
      toolName: "bash",
      arguments: { command: "ls -la" },
    });
    expect(probeBlocked).not.toBeNull();
    expect(probeBlocked!.reason).toBe("zero_edit_exit0_spin");
    expect(probeBlocked!.content).not.toMatch(
      /Verification already passed/i,
    );

    // …but the official repo test must NEVER be hard-blocked while red.
    const official = breaker.maybeBlockBash({
      toolName: "bash",
      arguments: { command: "node --test test.ts" },
    });
    expect(official).toBeNull();
  });

  it("DOES latch green for official node --test test.ts exiting 0", () => {
    const breaker = createDeadEndCircuitBreaker();
    breaker.observeEditResult({
      toolName: "edit_file",
      arguments: { path: "a.ts", old_string: "a", new_string: "b" },
      ok: true,
    });
    expect(breaker.getLastVerificationPassed()).toBe(false);

    breaker.observeBashResult({
      toolName: "bash",
      arguments: { command: "node --test test.ts" },
      ok: true,
      content: "# pass 4\n",
      turn: 1,
    });
    expect(breaker.getLastVerificationPassed()).toBe(true);

    // After green, official tests may still be blocked by zero-edit guard
    // (conclude path) — that is intentional post-green behavior.
    for (let i = 0; i < 4; i += 1) {
      breaker.observeBashResult({
        toolName: "bash",
        arguments: { command: `echo probe-${i}` },
        ok: true,
        content: "ok",
        turn: i + 2,
      });
    }
    const blocked = breaker.maybeBlockBash({
      toolName: "bash",
      arguments: { command: "node --test test.ts" },
    });
    expect(blocked).not.toBeNull();
    expect(blocked!.content).toMatch(/Verification already passed/i);
  });
});

describe("V24 git-native dead-end rollback checkpoint", () => {
  it("clean runs perform 0 rollbacks", () => {
    const root = tempWorkspace();
    initGitRepo(root);
    const cp = createDeadEndRollbackCheckpoint();
    const tree = cp.ensureCleanCheckpoint(root);
    expect(tree).toBeTruthy();
    cp.observeSourceEdit();
    cp.observeVerificationOrBash({ ok: true, content: "pass" });
    cp.refreshGreenCheckpoint(root);
    const action = cp.maybeRollback({
      workspaceRoot: root,
      deadEndBreakerTriggers: 0,
    });
    expect(action).toBeNull();
    expect(cp.getDeadEndRollbacks()).toBe(0);
  });

  it("repeated edit→fail cycles trigger exactly 1 rollback + fresh-start prompt", () => {
    const root = tempWorkspace();
    initGitRepo(root);
    const cp = createDeadEndRollbackCheckpoint({
      editFailCycleThreshold: 3,
      breakerTriggerThreshold: 99,
    });
    const tree = cp.ensureCleanCheckpoint(root);
    expect(tree).toBeTruthy();

    // Simulate 3 distinct edit→fail cycles that layer broken patches.
    for (let i = 0; i < 3; i += 1) {
      writeFileSync(
        join(root, "src.js"),
        `export const n = ${100 + i};\n`,
        "utf8",
      );
      cp.observeSourceEdit();
      cp.observeVerificationOrBash({
        ok: false,
        content: `FAIL assertion cycle ${i}`,
      });
    }
    expect(cp.getEditFailCycles()).toBe(3);
    expect(readFileSync(join(root, "src.js"), "utf8")).toContain("102");

    const action = cp.maybeRollback({
      workspaceRoot: root,
      deadEndBreakerTriggers: 0,
    });
    expect(action).not.toBeNull();
    expect(action!.rolledBack).toBe(true);
    expect(action!.result.restoredPaths).toContain("src.js");
    expect(action!.result.headUnchanged).toBe(true);
    expect(action!.userMessage).toMatch(/Dead-end rollback/i);
    expect(action!.userMessage).toMatch(/DIFFERENT approach/i);
    expect(action!.userMessage).toMatch(/src\.js/);
    expect(readFileSync(join(root, "src.js"), "utf8")).toBe(
      "export const n = 1;\n",
    );
    expect(cp.getDeadEndRollbacks()).toBe(1);

    // Never double-rolls-back.
    writeFileSync(join(root, "src.js"), "export const n = 999;\n", "utf8");
    for (let i = 0; i < 3; i += 1) {
      cp.observeSourceEdit();
      cp.observeVerificationOrBash({ ok: false, content: "FAIL again" });
    }
    const second = cp.maybeRollback({
      workspaceRoot: root,
      deadEndBreakerTriggers: 9,
    });
    expect(second).toBeNull();
    expect(cp.getDeadEndRollbacks()).toBe(1);
    // File left as-is after the single-shot guard.
    expect(readFileSync(join(root, "src.js"), "utf8")).toContain("999");
  });

  it("also triggers on deadEndBreakerTriggers ≥ 2", () => {
    const root = tempWorkspace();
    initGitRepo(root);
    const cp = createDeadEndRollbackCheckpoint({
      breakerTriggerThreshold: 2,
      editFailCycleThreshold: 99,
    });
    cp.ensureCleanCheckpoint(root);
    writeFileSync(join(root, "src.js"), "export const n = 42;\n", "utf8");
    cp.observeSourceEdit();
    const action = cp.maybeRollback({
      workspaceRoot: root,
      deadEndBreakerTriggers: 2,
    });
    expect(action).not.toBeNull();
    expect(readFileSync(join(root, "src.js"), "utf8")).toBe(
      "export const n = 1;\n",
    );
  });

  it("opt-out via enabled:false never rolls back", () => {
    const root = tempWorkspace();
    initGitRepo(root);
    const cp = createDeadEndRollbackCheckpoint({ enabled: false });
    expect(cp.ensureCleanCheckpoint(root)).toBeNull();
    expect(cp.getRollbackBackend()).toBe("disabled");
    expect(cp.getRollbackDisabledReason()).toBe("opted_out");
    writeFileSync(join(root, "src.js"), "broken\n", "utf8");
    for (let i = 0; i < 5; i += 1) {
      cp.observeSourceEdit();
      cp.observeVerificationOrBash({ ok: false, content: "fail" });
    }
    expect(
      cp.maybeRollback({ workspaceRoot: root, deadEndBreakerTriggers: 9 }),
    ).toBeNull();
    expect(readFileSync(join(root, "src.js"), "utf8")).toBe("broken\n");
  });

  it("git backend reports rollbackBackend=git on restore", () => {
    const root = tempWorkspace();
    initGitRepo(root);
    const cp = createDeadEndRollbackCheckpoint({
      breakerTriggerThreshold: 2,
      editFailCycleThreshold: 99,
    });
    cp.ensureCleanCheckpoint(root);
    expect(cp.getRollbackBackend()).toBe("git");
    writeFileSync(join(root, "src.js"), "export const n = 7;\n", "utf8");
    const action = cp.maybeRollback({
      workspaceRoot: root,
      deadEndBreakerTriggers: 2,
    });
    expect(action?.rollbackBackend).toBe("git");
    expect(action?.result.rollbackBackend).toBe("git");
    expect(action?.userMessage).toMatch(/backend=git/);
  });
});

describe("V25 file-snapshot dead-end rollback (non-git)", () => {
  it("snapshot backend restores corrupted files on editFailCycles ≥ 3", () => {
    const root = tempWorkspace("pos-v25-snap-");
    // Intentionally NO git init — must use snapshot fallback.
    writeFileSync(join(root, "src.js"), "export const n = 1;\n", "utf8");
    writeFileSync(join(root, "lib.js"), "export const k = 2;\n", "utf8");

    const cp = createDeadEndRollbackCheckpoint({
      editFailCycleThreshold: 3,
      breakerTriggerThreshold: 99,
      forceBackend: "snapshot",
    });
    const id = cp.ensureCleanCheckpoint(root);
    expect(id).toBeTruthy();
    expect(cp.getRollbackBackend()).toBe("snapshot");
    expect(cp.getRollbackDisabledReason()).toBeUndefined();

    for (let i = 0; i < 3; i += 1) {
      writeFileSync(
        join(root, "src.js"),
        `export const n = ${100 + i};\n`,
        "utf8",
      );
      writeFileSync(join(root, "scratch-new.js"), `scratch ${i}\n`, "utf8");
      cp.observeSourceEdit();
      cp.observeVerificationOrBash({
        ok: false,
        content: `FAIL cycle ${i}`,
      });
    }
    expect(cp.getEditFailCycles()).toBe(3);

    const action = cp.maybeRollback({
      workspaceRoot: root,
      deadEndBreakerTriggers: 0,
    });
    expect(action).not.toBeNull();
    expect(action!.rollbackBackend).toBe("snapshot");
    expect(action!.result.rollbackBackend).toBe("snapshot");
    expect(action!.userMessage).toMatch(/file-snapshot checkpoint|backend=snapshot/);
    expect(readFileSync(join(root, "src.js"), "utf8")).toBe(
      "export const n = 1;\n",
    );
    expect(readFileSync(join(root, "lib.js"), "utf8")).toBe(
      "export const k = 2;\n",
    );
    // Newly created scratch source file removed on snapshot restore.
    expect(() => readFileSync(join(root, "scratch-new.js"), "utf8")).toThrow();
    expect(cp.getDeadEndRollbacks()).toBe(1);

    // Max 1 rollback per run.
    writeFileSync(join(root, "src.js"), "broken again\n", "utf8");
    for (let i = 0; i < 3; i += 1) {
      cp.observeSourceEdit();
      cp.observeVerificationOrBash({ ok: false, content: "fail" });
    }
    expect(
      cp.maybeRollback({ workspaceRoot: root, deadEndBreakerTriggers: 9 }),
    ).toBeNull();
    expect(cp.getDeadEndRollbacks()).toBe(1);
  });

  it("auto-selects snapshot when workspace is not a git repo", () => {
    const root = tempWorkspace("pos-v25-auto-");
    writeFileSync(join(root, "a.ts"), "const x = 1;\n", "utf8");
    const cp = createDeadEndRollbackCheckpoint({
      breakerTriggerThreshold: 2,
    });
    cp.ensureCleanCheckpoint(root);
    expect(cp.getRollbackBackend()).toBe("snapshot");
    writeFileSync(join(root, "a.ts"), "const x = 99;\n", "utf8");
    const action = cp.maybeRollback({
      workspaceRoot: root,
      deadEndBreakerTriggers: 2,
    });
    expect(action?.rollbackBackend).toBe("snapshot");
    expect(readFileSync(join(root, "a.ts"), "utf8")).toBe("const x = 1;\n");
  });
});

describe("V29 true post-rollback history pruning", () => {
  it("pruneRevertedTurnsOnRollback keeps byte-identical prefix and valid pairing", () => {
    const messages: AgentLoopMessage[] = [
      { role: "system", content: "sys-v29" },
      { role: "user", content: "original task" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "a1", name: "edit_file", arguments: { path: "src/lock.ts" } },
        ],
      },
      { role: "tool", toolCallId: "a1", content: "edited" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "b1", name: "bash", arguments: { command: "test" } }],
      },
      {
        role: "tool",
        toolCallId: "b1",
        content: "FAIL deadlock",
        isError: true,
      },
    ];
    expect(assertOpenAiCompatibleMessagePairing(messages).ok).toBe(true);

    const pivot = buildPostRollbackPivotBrief({
      restoredPaths: ["src/lock.ts"],
      failureSignature: "FAIL deadlock",
      backend: "git",
    });
    const pruned = pruneRevertedTurnsOnRollback(messages, pivot);
    expect(pruned).toHaveLength(3);
    expect(pruned[0]?.content).toBe("sys-v29");
    expect(pruned[1]?.content).toBe("original task");
    expect(pruned[2]?.content).toBe(pivot);
    expect(assertOpenAiCompatibleMessagePairing(pruned).ok).toBe(true);
  });

  it("loop integration: after dead-end rollback messages prune to length 3", async () => {
    const root = tempWorkspace("pos-v29-prune-");
    initGitRepo(root);
    // Failing official test so edit→fail cycles latch.
    writeFileSync(
      join(root, "test.mjs"),
      "import assert from 'node:assert';\nassert.equal(1, 2, 'deadlock');\n",
      "utf8",
    );
    execSync('git add -A && git commit -m "add failing test"', {
      cwd: root,
      stdio: "ignore",
    });

    const responses: AgentModelTurnResponse[] = [];
    for (let i = 0; i < 3; i += 1) {
      responses.push({
        output: "",
        finishReason: "tool_calls",
        toolCalls: [
          {
            id: `e${i}`,
            name: "edit_file",
            arguments: {
              path: "src.js",
              old_string:
                i === 0 ? "export const n = 1;" : `export const n = ${i + 1};`,
              new_string: `export const n = ${i + 2};`,
            },
          },
        ],
      });
      responses.push({
        output: "",
        finishReason: "tool_calls",
        toolCalls: [
          {
            id: `b${i}`,
            name: "bash",
            arguments: { command: "node --test test.mjs" },
          },
        ],
      });
    }
    responses.push({ output: "pivoted", finishReason: "stop" });
    const model = new ScriptedModel(responses);

    const firstSystemRef = { content: "" as string };
    const firstUserRef = { content: "" as string };

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "v29",
      runId: "v29_prune",
      userPrompt: "Fix the deadlock — inspect callers before editing",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src.js", ".", "test.mjs"],
        }),
        allowedReadPaths: ["src.js", ".", "test.mjs"],
      },
      permissionRules: [{ effect: "allow", tool: "shell" }],
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      deadEndCircuitBreaker: {
        enabled: true,
        identicalEditThreshold: 99,
        repetitiveBashThreshold: 99,
        zeroEditExit0SoftThreshold: 99,
        zeroEditExit0HardThreshold: 99,
      },
      deadEndRollback: {
        enabled: true,
        editFailCycleThreshold: 3,
        breakerTriggerThreshold: 99,
      },
      // Diagnosis optional — pruning must work with graceful empty diagnosis.
      cleanContextRollbackDiagnosis: {
        enabled: true,
        diagnose: () => ({
          diagnosisText: "",
          used: false,
          skipped: true,
          skipReason: "test_skip",
          durationMs: 0,
        }),
      },
      postEditVerifier: false,
      zeroDiffFinishGate: false,
      contextCompactor: false,
      contextCompaction: false,
      budget: { maxTurns: 20, maxWallClockMs: 60_000 },
    });

    expect(result.deadEndRollbacks ?? 0).toBe(1);
    expect(result.rollbackDiagnosisUsed).toBeUndefined();

    expect(model.requests.length).toBeGreaterThan(1);
    firstSystemRef.content = String(
      model.requests[0]?.messages.find((m) => m.role === "system")?.content,
    );
    firstUserRef.content = String(
      model.requests[0]?.messages.find((m) => m.role === "user")?.content,
    );

    const post = model.requests.find((r) =>
      r.messages.some(
        (m) => m.role === "user" && /Dead-end rollback/i.test(m.content),
      ),
    );
    expect(post).toBeTruthy();
    expect(post!.messages).toHaveLength(3);
    expect(post!.messages[0]?.content).toBe(firstSystemRef.content);
    expect(post!.messages[1]?.content).toBe(firstUserRef.content);
    expect(post!.messages[2]?.content).toMatch(/DIFFERENT approach/i);
    expect(post!.messages[2]?.content).toMatch(
      /Inspect the relevant caller\/coordinator files FRESH/i,
    );
    expect(assertOpenAiCompatibleMessagePairing(post!.messages).ok).toBe(true);
    expect(post!.messages.some((m) => m.role === "tool")).toBe(false);
  }, 90_000);
});

describe("V24 loop integration — zero-edit bash hard-block preserves KV prefix", () => {
  it("hard-blocks varied exit-0 bash after source edit and injects trailing user nudge", async () => {
    const root = tempWorkspace();
    writeFileSync(join(root, "src.js"), "export const n = 1;\n", "utf8");
    writeCapabilityContext({
      mode: "change",
      allowedWritePaths: ["."],
    });

    const responses: AgentModelTurnResponse[] = [
      {
        output: "",
        finishReason: "tool_calls",
        toolCalls: [
          {
            id: "e1",
            name: "edit_file",
            arguments: {
              path: "src.js",
              old_string: "export const n = 1;",
              new_string: "export const n = 2;",
            },
          },
        ],
      },
      // 5 varied exit-0 bash spins (node -e always succeeds).
      ...[0, 1, 2, 3, 4].map((i) => ({
        output: "",
        finishReason: "tool_calls" as const,
        toolCalls: [
          {
            id: `b${i}`,
            name: "bash",
            arguments: {
              command: `node -e "console.log('probe-${i}-' + Date.now())"`,
            },
          },
        ],
      })),
      { output: "done", finishReason: "stop" },
    ];
    const model = new ScriptedModel(responses);

    const result = await runAgentToolLoop({
      workspaceRoot: root,
      projectId: "v24",
      runId: "v24_zero_edit",
      userPrompt: "fix then stop probing",
      model,
      policy: {
        ...writeCapabilityContext({
          mode: "change",
          allowedWritePaths: ["src.js", "."],
        }),
        allowedReadPaths: ["src.js", "."],
      },
      permissionRules: [{ effect: "allow", tool: "shell" }],
      toolProfile: "golden",
      codingDiscipline: false,
      sandboxApprovalResolved: true,
      policyAskResolved: true,
      deadEndCircuitBreaker: {
        enabled: true,
        zeroEditExit0SoftThreshold: 3,
        zeroEditExit0HardThreshold: 5,
      },
      deadEndRollback: false,
      postEditVerifier: false,
      zeroDiffFinishGate: false,
      budget: { maxTurns: 12, maxWallClockMs: 60_000 },
    });

    expect(result.deadEndBreakerTriggers ?? 0).toBeGreaterThanOrEqual(1);
    const blocked = result.turns
      .flatMap((t) => t.toolCalls)
      .filter((c) => c.data?.deadEndBlocked === true);
    expect(blocked.length).toBeGreaterThanOrEqual(1);
    expect(blocked[0]!.content).toMatch(/zero-edit exit-0|hard-blocked/i);

    // Trailing user nudge must not rewrite the system prefix.
    const firstSystem = model.requests[0]?.messages.find(
      (m) => m.role === "system",
    )?.content;
    expect(typeof firstSystem).toBe("string");
    expect(() => assertPrefixCacheSafe(String(firstSystem))).not.toThrow();
    for (let i = 1; i < model.requests.length; i += 1) {
      const sys = model.requests[i]?.messages.find(
        (m) => m.role === "system",
      )?.content;
      expect(sys).toBe(firstSystem);
    }
  }, 60_000);
});
