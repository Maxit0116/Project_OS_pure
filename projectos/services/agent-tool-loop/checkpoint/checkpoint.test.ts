import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CheckpointRetryAbortedError,
  CheckpointRetryExhaustedError,
  CheckpointStore,
  classifyProviderError,
  computeBackoffDelayMs,
  nativeResume,
  parseRetryAfterMs,
  shouldSkipSideEffect,
  withTransientRetry,
} from "./index.js";
import type {
  CheckpointStepRecord,
  CheckpointTokenUsage,
  NativeResumeContext,
} from "./types.js";
import type { TaskPlan } from "../planning/types.js";
import type { CompactedSessionSummary } from "../compaction/types.js";

function tempWorkspace(): string {
  return mkdtempSync(join(tmpdir(), "ag07-checkpoint-"));
}

function usage(partial?: Partial<CheckpointTokenUsage>): CheckpointTokenUsage {
  return {
    inputTokens: partial?.inputTokens ?? 0,
    outputTokens: partial?.outputTokens ?? 0,
    toolCalls: partial?.toolCalls ?? 0,
  };
}

function samplePlan(step: number): TaskPlan {
  return {
    id: "plan_ag07",
    goal: "Durable resume feature",
    constraints: ["do not touch watchdog/"],
    version: 1,
    createdAt: "2026-12-30T00:00:00.000Z",
    updatedAt: `2026-12-30T00:0${step}:00.000Z`,
    subtasks: [
      {
        id: "s1",
        title: "Persist journal",
        dependsOn: [],
        acceptanceCriteria: ["JSONL durable"],
        status: step >= 1 ? "completed" : "pending",
        attempts: 1,
        notes: [],
      },
      {
        id: "s2",
        title: "Resume cleanly",
        dependsOn: ["s1"],
        acceptanceCriteria: ["no duplicate side effects"],
        status: step >= 3 ? "in_progress" : "pending",
        attempts: 0,
        notes: [],
      },
    ],
  };
}

function sampleCompaction(): CompactedSessionSummary {
  return {
    goal: "Durable resume feature",
    constraints: [],
    modifiedFiles: ["src/a.ts"],
    keyDecisions: ["checkpoint after each mutating tool"],
    latestErrors: [],
    artifactPointers: [],
    compactedTurnRange: { from: 1, to: 2 },
    compactedAt: "2026-12-30T00:02:00.000Z",
    tokenEstimateBefore: 9000,
    tokenEstimateAfter: 1200,
    generation: 1,
  };
}

function seedStep(
  store: CheckpointStore,
  step: number,
  sideEffectIds: string[],
  workspaceRoot: string,
): CheckpointStepRecord {
  const record = {
    step,
    messages: [
      { role: "system" as const, content: "system" },
      { role: "user" as const, content: "implement AG-07" },
      {
        role: "assistant" as const,
        content: `completed step ${step}`,
        toolCalls: sideEffectIds.map((id, index) => ({
          id: `call_${step}_${index}`,
          name: "edit_file_patch",
          arguments: { path: `src/step${step}.ts`, sideEffectId: id },
        })),
      },
      ...sideEffectIds.map((id, index) => ({
        role: "tool" as const,
        toolCallId: `call_${step}_${index}`,
        content: `applied ${id}`,
      })),
    ],
    toolCalls: sideEffectIds.map((id, index) => ({
      id: `call_${step}_${index}`,
      name: "edit_file_patch",
      arguments: { path: `src/step${step}.ts`, sideEffectId: id },
    })),
    toolResults: sideEffectIds.map((id, index) => ({
      callId: `call_${step}_${index}`,
      toolName: "edit_file_patch",
      ok: true,
      content: `applied ${id}`,
      durationMs: 5,
    })),
    taskPlan: samplePlan(step),
    compactionSummary: step >= 2 ? sampleCompaction() : null,
    tokenUsage: usage({
      inputTokens: step * 100,
      outputTokens: step * 40,
      toolCalls: sideEffectIds.length,
    }),
    gitAnchor: {
      headSha: `abc${step}`,
      dirtyFiles: [`src/step${step}.ts`],
    },
    completedSideEffectIds: sideEffectIds,
    meta: { finishReason: "tool_calls" },
  };

  store.appendVerifiedStep(record, {
    workspaceRoot,
    status: "running",
  });
  return { ...record, verifiedAt: store.loadLatestSnapshot()!.state.verifiedAt };
}

describe("CheckpointStore durable journal + snapshot", () => {
  it("persists steps under .projectos/runs/<runId>/ and reloads snapshot", () => {
    const workspaceRoot = tempWorkspace();
    const store = new CheckpointStore({
      runId: "run_persist",
      workspaceRoot,
      projectId: "proj_1",
      now: () => "2026-12-30T12:00:00.000Z",
    });

    expect(store.stateDirectory).toBe(
      join(workspaceRoot, ".projectos", "runs", "run_persist"),
    );

    seedStep(store, 1, ["fx_1"], workspaceRoot);
    const snapshot = store.loadLatestSnapshot();
    expect(snapshot?.lastVerifiedStep).toBe(1);
    expect(snapshot?.projectId).toBe("proj_1");
    expect(snapshot?.state.taskPlan?.id).toBe("plan_ag07");
    expect(snapshot?.completedSideEffectIds).toEqual(["fx_1"]);

    const journal = store.loadJournal();
    expect(journal.steps).toHaveLength(1);
    expect(journal.recoveredCorruptTrailingLine).toBe(false);
  });

  it("recovers from a corrupt trailing JSONL line after a partial crash write", () => {
    const workspaceRoot = tempWorkspace();
    const store = new CheckpointStore({
      runId: "run_corrupt",
      workspaceRoot,
      now: () => "2026-12-30T12:00:00.000Z",
    });

    seedStep(store, 1, ["fx_a"], workspaceRoot);
    seedStep(store, 2, ["fx_b"], workspaceRoot);

    // Simulate abrupt crash mid-append: truncated JSON without closing brace/newline.
    appendFileSync(
      store.journalPath(),
      '{"step":3,"verifiedAt":"2026-12-30T12:00:03.000Z","messages":[{"role":"assistant","content":"partial',
      "utf8",
    );

    const journal = store.loadJournal();
    expect(journal.recoveredCorruptTrailingLine).toBe(true);
    expect(journal.steps.map((s) => s.step)).toEqual([1, 2]);
    expect(journal.discardedTrailingFragment).toContain('"step":3');

    const verified = store.loadVerifiedCheckpoint();
    expect(verified.step?.step).toBe(2);
    expect(verified.snapshot?.lastVerifiedStep).toBe(2);
  });

  it("trusts atomic snapshot when journal trailing verified line is lost", () => {
    const workspaceRoot = tempWorkspace();
    const store = new CheckpointStore({
      runId: "run_snap_ahead",
      workspaceRoot,
      now: () => "2026-12-30T12:00:00.000Z",
    });

    seedStep(store, 1, ["fx_1"], workspaceRoot);
    const snap = seedStep(store, 2, ["fx_2"], workspaceRoot);

    // Truncate journal back to step 1 only (snapshot still at 2).
    const line1 = `${JSON.stringify({
      step: 1,
      verifiedAt: "2026-12-30T12:00:00.000Z",
      messages: [{ role: "user", content: "x" }],
      tokenUsage: usage(),
      completedSideEffectIds: ["fx_1"],
    })}\n`;
    writeFileSync(store.journalPath(), line1, "utf8");

    const verified = store.loadVerifiedCheckpoint();
    expect(verified.snapshot?.lastVerifiedStep).toBe(2);
    expect(verified.step?.step).toBe(2);
    expect(verified.step?.completedSideEffectIds).toEqual(
      snap.completedSideEffectIds,
    );
  });
});

describe("nativeResume crash recovery", () => {
  it("resumes from step 4 after crash at step 3 with zero duplicate side effects", async () => {
    const workspaceRoot = tempWorkspace();
    const runId = "run_crash_mid";
    const sideEffectLog: string[] = [];

    const store = new CheckpointStore({
      runId,
      workspaceRoot,
      projectId: "proj_crash",
      now: () => "2026-12-30T13:00:00.000Z",
    });

    // Steps 1–3 completed and durable before crash.
    seedStep(store, 1, ["mut_step1"], workspaceRoot);
    seedStep(store, 2, ["mut_step2"], workspaceRoot);
    seedStep(store, 3, ["mut_step3_a", "mut_step3_b"], workspaceRoot);
    sideEffectLog.push("mut_step1", "mut_step2", "mut_step3_a", "mut_step3_b");

    // Abrupt crash: partial step-4 journal write, no snapshot update for step 4.
    appendFileSync(
      store.journalPath(),
      '{"step":4,"verifiedAt":"partial-crash","messages":[',
      "utf8",
    );

    // Simulate process restart: new store instance reading the same disk.
    const reloaded = new CheckpointStore({
      runId,
      workspaceRoot,
      projectId: "proj_crash",
    });
    const journal = reloaded.loadJournal();
    expect(journal.recoveredCorruptTrailingLine).toBe(true);
    expect(journal.steps.map((s) => s.step)).toEqual([1, 2, 3]);

    const plannedSideEffects = [
      "mut_step1",
      "mut_step2",
      "mut_step3_a",
      "mut_step3_b",
      "mut_step4",
      "mut_step5",
    ];

    const result = await nativeResume(runId, {
      store: reloaded,
      workspaceRoot,
      continueFrom: async (ctx: NativeResumeContext) => {
        expect(ctx.resumeAfterStep).toBe(3);
        expect(ctx.nextStep).toBe(4);
        expect(ctx.messages.find((m) => m.role === "assistant" && m.content === "completed step 3")).toBeTruthy();
        expect(ctx.messages.at(-1)).toMatchObject({
          role: "tool",
          content: "applied mut_step3_b",
        });
        expect(ctx.taskPlan?.id).toBe("plan_ag07");
        expect(ctx.compactionSummary?.generation).toBe(1);
        expect(ctx.tokenUsage.inputTokens).toBe(300);
        expect(ctx.gitAnchor?.headSha).toBe("abc3");
        expect([...ctx.completedSideEffectIds].sort()).toEqual(
          ["mut_step1", "mut_step2", "mut_step3_a", "mut_step3_b"].sort(),
        );

        let step = ctx.nextStep;
        for (const id of plannedSideEffects) {
          if (shouldSkipSideEffect(ctx.completedSideEffectIds, id)) {
            continue;
          }
          sideEffectLog.push(id);
          ctx.store.appendVerifiedStep(
            {
              step,
              messages: [
                ...ctx.messages,
                {
                  role: "assistant",
                  content: `completed step ${step}`,
                },
              ],
              taskPlan: samplePlan(step),
              compactionSummary: sampleCompaction(),
              tokenUsage: usage({
                inputTokens: step * 100,
                outputTokens: step * 40,
                toolCalls: 1,
              }),
              gitAnchor: { headSha: `abc${step}`, dirtyFiles: [`src/step${step}.ts`] },
              completedSideEffectIds: [id],
            },
            { workspaceRoot, status: "running" },
          );
          step += 1;
        }

        return {
          status: "completed" as const,
          stopReason: "done",
          lastVerifiedStep: step - 1,
          executedSideEffectIds: plannedSideEffects.filter(
            (id) => !ctx.completedSideEffectIds.has(id),
          ),
        };
      },
    });

    expect(result.resumedFromStep).toBe(3);
    expect(result.nextStep).toBe(4);
    expect(result.status).toBe("completed");
    expect(result.executedSideEffectIds).toEqual(["mut_step4", "mut_step5"]);
    expect(result.duplicateSideEffectsAvoided).toBe(4);

    // Zero duplicates across the whole run.
    expect(sideEffectLog).toEqual([
      "mut_step1",
      "mut_step2",
      "mut_step3_a",
      "mut_step3_b",
      "mut_step4",
      "mut_step5",
    ]);
    expect(new Set(sideEffectLog).size).toBe(sideEffectLog.length);

    const finalSnap = reloaded.loadLatestSnapshot();
    expect(finalSnap?.status).toBe("completed");
    expect(finalSnap?.lastVerifiedStep).toBe(5);
    expect(finalSnap?.stopReason).toBe("done");
  });

  it("supports rollbackToStep and skips later side effects", async () => {
    const workspaceRoot = tempWorkspace();
    const store = new CheckpointStore({
      runId: "run_rollback",
      workspaceRoot,
    });
    seedStep(store, 1, ["a"], workspaceRoot);
    seedStep(store, 2, ["b"], workspaceRoot);
    seedStep(store, 3, ["c"], workspaceRoot);

    const result = await nativeResume("run_rollback", {
      store,
      rollbackToStep: 2,
      continueFrom: async (ctx) => {
        expect(ctx.resumeAfterStep).toBe(2);
        expect([...ctx.completedSideEffectIds].sort()).toEqual(["a", "b"]);
        return {
          status: "completed" as const,
          stopReason: "rolled_back_resume",
          lastVerifiedStep: 2,
          executedSideEffectIds: ["c2"],
        };
      },
    });

    expect(result.resumedFromStep).toBe(2);
    expect(result.executedSideEffectIds).toEqual(["c2"]);
    expect(result.completedSideEffectIds).toEqual(["a", "b", "c2"]);
  });

  it("throws when continueFrom re-executes a completed side effect id", async () => {
    const workspaceRoot = tempWorkspace();
    const store = new CheckpointStore({
      runId: "run_dup_guard",
      workspaceRoot,
    });
    seedStep(store, 1, ["a"], workspaceRoot);
    seedStep(store, 2, ["b"], workspaceRoot);

    await expect(
      nativeResume("run_dup_guard", {
        store,
        rollbackToStep: 1,
        continueFrom: async () => ({
          status: "completed",
          lastVerifiedStep: 1,
          executedSideEffectIds: ["a"],
        }),
      }),
    ).rejects.toThrow(/Duplicate mutating side effect/);
  });
});

describe("withTransientRetry backoff", () => {
  it("recovers from 429/503 bursts with bounded exponential backoff + jitter", async () => {
    const delays: number[] = [];
    const statuses = [429, 503, 429, 503, 200];
    let call = 0;

    const result = await withTransientRetry({
      policy: {
        maxAttempts: 6,
        baseDelayMs: 100,
        maxDelayMs: 800,
        maxRetryAfterMs: 60_000,
        jitterRatio: 1,
      },
      random: () => 0.5,
      sleep: async (ms) => {
        delays.push(ms);
      },
      operation: async () => {
        const status = statuses[call] ?? 200;
        call += 1;
        if (status !== 200) {
          const err = Object.assign(new Error(`HTTP ${status}`), {
            status,
            ...(status === 429 ? { retryAfter: "0" } : {}),
          });
          throw err;
        }
        return "ok";
      },
    });

    expect(result.value).toBe("ok");
    expect(result.attempts).toBe(5);
    expect(result.faults.map((f) => f.kind)).toEqual([
      "rate_limit",
      "server_error",
      "rate_limit",
      "server_error",
    ]);
    // First 429 honors Retry-After: 0 → 0ms; subsequent 503/429 use backoff.
    expect(delays[0]).toBe(0);
    for (const delay of delays.slice(1)) {
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(800);
    }
    // attempt 2 (503): raw=200, full jitter @0.5 → 100
    // attempt 4 (503): raw=800, full jitter @0.5 → 400
    expect(delays).toEqual([0, 100, 0, 400]);
  });

  it("respects Retry-After header over exponential schedule", async () => {
    const delays: number[] = [];
    let calls = 0;
    await withTransientRetry({
      policy: {
        maxAttempts: 3,
        baseDelayMs: 10,
        maxDelayMs: 10_000,
        maxRetryAfterMs: 5_000,
        jitterRatio: 0,
      },
      sleep: async (ms) => {
        delays.push(ms);
      },
      operation: async () => {
        calls += 1;
        if (calls === 1) {
          throw Object.assign(new Error("rate limited"), {
            status: 429,
            headers: { "Retry-After": "2" },
          });
        }
        return true;
      },
    });
    expect(delays).toEqual([2000]);
  });

  it("classifies network errors as retryable and aborts on signal", async () => {
    expect(classifyProviderError(new Error("ECONNRESET")).kind).toBe("network");
    expect(classifyProviderError(Object.assign(new Error("down"), { status: 503 })).kind).toBe(
      "server_error",
    );
    expect(classifyProviderError(Object.assign(new Error("nope"), { status: 400 })).kind).toBe(
      "non_retryable",
    );

    const controller = new AbortController();
    controller.abort();
    await expect(
      withTransientRetry({
        signal: controller.signal,
        sleep: async () => undefined,
        operation: async () => "x",
      }),
    ).rejects.toBeInstanceOf(CheckpointRetryAbortedError);
  });

  it("supports provider-fallback after exhaustion", async () => {
    let primaryCalls = 0;
    const result = await withTransientRetry({
      policy: {
        maxAttempts: 2,
        baseDelayMs: 1,
        maxDelayMs: 10,
        maxRetryAfterMs: 10,
        jitterRatio: 0,
      },
      sleep: async () => undefined,
      operation: async () => {
        primaryCalls += 1;
        throw Object.assign(new Error("503"), { status: 503 });
      },
      providerFallback: {
        onProviderFault: async () => async () => "fallback-ok",
      },
    });
    expect(result.value).toBe("fallback-ok");
    expect(result.usedProviderFallback).toBe(true);
    expect(primaryCalls).toBe(2);
  });

  it("throws CheckpointRetryExhaustedError when retries are spent", async () => {
    await expect(
      withTransientRetry({
        policy: {
          maxAttempts: 2,
          baseDelayMs: 1,
          maxDelayMs: 5,
          maxRetryAfterMs: 5,
          jitterRatio: 0,
        },
        sleep: async () => undefined,
        operation: async () => {
          throw Object.assign(new Error("503"), { status: 503 });
        },
      }),
    ).rejects.toBeInstanceOf(CheckpointRetryExhaustedError);
  });

  it("computeBackoffDelayMs stays within exponential caps", () => {
    const policy = {
      maxAttempts: 8,
      baseDelayMs: 100,
      maxDelayMs: 1_000,
      maxRetryAfterMs: 60_000,
      jitterRatio: 0,
    };
    expect(
      computeBackoffDelayMs({
        attempt: 1,
        policy,
        fault: { kind: "server_error", status: 503, message: "x" },
      }),
    ).toBe(100);
    expect(
      computeBackoffDelayMs({
        attempt: 5,
        policy,
        fault: { kind: "server_error", status: 503, message: "x" },
      }),
    ).toBe(1000); // 100*16=1600 capped
    expect(parseRetryAfterMs("1", 500)).toBe(500);
    expect(parseRetryAfterMs("not-a-date", 1000)).toBeNull();
  });
});

describe("abort during resume", () => {
  it("returns aborted when signal is already aborted", async () => {
    const workspaceRoot = tempWorkspace();
    const store = new CheckpointStore({ runId: "run_abort", workspaceRoot });
    seedStep(store, 1, ["x"], workspaceRoot);
    const controller = new AbortController();
    controller.abort();

    const result = await nativeResume("run_abort", {
      store,
      signal: controller.signal,
      continueFrom: async () => {
        throw new Error("should not run");
      },
    });
    expect(result.status).toBe("aborted");
    expect(result.error).toMatch(/Aborted/);
  });
});
