/**
 * V28 Track D — failure-pattern miner unit coverage.
 */
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { CodingTrajectoryRecord } from "../services/harness/trajectory-store.js";
import {
  findTrajectoryJsonlFiles,
  formatFailureMinerJson,
  formatFailureMinerMarkdown,
  loadTrajectoriesFromDirectory,
  mineFailurePatterns,
} from "./failure-miner.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  disposers.push(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });
  return dir;
}

function record(
  overrides: Partial<CodingTrajectoryRecord> &
    Pick<CodingTrajectoryRecord, "trajectoryId" | "taskId" | "passed">,
): CodingTrajectoryRecord {
  return {
    timestamp: "2026-12-31T00:00:00.000Z",
    suite: "core",
    runner: "mock",
    model: "fake-model",
    stopReason: "max_turns",
    turns: 5,
    durationMs: 1_000,
    tokens: {
      input: 10,
      output: 5,
      cachedInput: 0,
      subagentTokens: 0,
      effectiveTokens: 10,
    },
    toolCalls: [],
    changedPaths: [],
    failureClass: "incomplete_plan",
    ...overrides,
  };
}

function writeJsonl(
  dir: string,
  rows: CodingTrajectoryRecord[],
  nested = "",
): string {
  const target = nested ? join(dir, nested) : dir;
  mkdirSync(target, { recursive: true });
  const path = join(target, "trajectories.jsonl");
  writeFileSync(
    path,
    `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
    "utf8",
  );
  return path;
}

describe("failure-miner discovery + load", () => {
  it("finds trajectories.jsonl recursively in deterministic order", () => {
    const dir = tempDir("fail-miner-find-");
    writeJsonl(dir, [
      record({
        trajectoryId: "a",
        taskId: "t1",
        passed: false,
      }),
    ], "run-b");
    writeJsonl(dir, [
      record({
        trajectoryId: "b",
        taskId: "t2",
        passed: true,
        stopReason: "completed",
      }),
    ], "run-a");

    const files = findTrajectoryJsonlFiles(dir);
    expect(files).toHaveLength(2);
    expect(files[0]!.localeCompare(files[1]!)).toBeLessThan(0);

    const { records, jsonlFiles } = loadTrajectoriesFromDirectory(dir);
    expect(jsonlFiles).toEqual(files);
    expect(records.map((r) => r.trajectoryId).sort()).toEqual(["a", "b"]);
  });
});

describe("mineFailurePatterns clustering", () => {
  it("clusters by failureClass, stopReason, dead-end signals, and tool patterns", () => {
    const dir = tempDir("fail-miner-cluster-");
    writeJsonl(dir, [
      record({
        trajectoryId: "f1",
        taskId: "task-a",
        passed: false,
        stopReason: "max_turns",
        failureClass: "incomplete_plan",
        deadEndBreakerTriggers: 1,
        deadEndRollbacks: 0,
        toolCalls: [
          {
            turn: 1,
            name: "edit_file",
            argsSummary: "{}",
            ok: false,
            durationMs: 1,
            outputPreview: "x",
          },
          {
            turn: 2,
            name: "run_shell",
            argsSummary: "{}",
            ok: false,
            durationMs: 1,
            outputPreview: "x",
          },
        ],
      }),
      record({
        trajectoryId: "f2",
        taskId: "task-a",
        passed: false,
        timestamp: "2026-12-31T00:01:00.000Z",
        stopReason: "max_turns",
        failureClass: "incomplete_plan",
        deadEndBreakerTriggers: 1,
        deadEndRollbacks: 0,
        toolCalls: [
          {
            turn: 1,
            name: "edit_file",
            argsSummary: "{}",
            ok: false,
            durationMs: 1,
            outputPreview: "x",
          },
          {
            turn: 2,
            name: "run_shell",
            argsSummary: "{}",
            ok: false,
            durationMs: 1,
            outputPreview: "x",
          },
        ],
      }),
      record({
        trajectoryId: "f3",
        taskId: "task-b",
        passed: false,
        timestamp: "2026-12-31T00:02:00.000Z",
        stopReason: "token_budget",
        failureClass: "context_overflow",
        deadEndBreakerTriggers: 0,
        deadEndRollbacks: 1,
        toolCalls: [
          {
            turn: 1,
            name: "read_file",
            argsSummary: "{}",
            ok: false,
            durationMs: 1,
            outputPreview: "x",
          },
        ],
      }),
      record({
        trajectoryId: "p1",
        taskId: "task-c",
        passed: true,
        timestamp: "2026-12-31T00:03:00.000Z",
        stopReason: "completed",
        toolCalls: [
          {
            turn: 1,
            name: "edit_file",
            argsSummary: "{}",
            ok: true,
            durationMs: 1,
            outputPreview: "ok",
          },
        ],
      }),
    ]);

    const report = mineFailurePatterns(dir);

    expect(report.schemaVersion).toBe(1);
    expect(report.totalRecords).toBe(4);
    expect(report.passedCount).toBe(1);
    expect(report.failedCount).toBe(3);
    expect(report.clusters.length).toBe(2);

    // Highest count first: incomplete_plan × max_turns × breaker=1 × rollback=0
    expect(report.clusters[0]?.failureClass).toBe("incomplete_plan");
    expect(report.clusters[0]?.stopReason).toBe("max_turns");
    expect(report.clusters[0]?.deadEndBreakerTriggers).toBe(1);
    expect(report.clusters[0]?.deadEndRollbacks).toBe(0);
    expect(report.clusters[0]?.count).toBe(2);
    expect(report.clusters[0]?.taskIds).toEqual(["task-a"]);
    expect(report.clusters[0]?.topFailingToolPatterns[0]?.pattern).toBe(
      "edit_file>run_shell",
    );
    expect(report.clusters[0]?.topFailingToolPatterns[0]?.count).toBe(2);

    expect(report.clusters[1]?.failureClass).toBe("context_overflow");
    expect(report.clusters[1]?.deadEndRollbacks).toBe(1);

    expect(report.deadEndBreakerRate).toBeCloseTo(2 / 3);
    expect(report.deadEndRollbackRate).toBeCloseTo(1 / 3);

    expect(report.topFailingToolPatterns[0]?.pattern).toBe(
      "edit_file>run_shell",
    );
  });

  it("is deterministic across repeated runs", () => {
    const dir = tempDir("fail-miner-det-");
    writeJsonl(dir, [
      record({
        trajectoryId: "z",
        taskId: "tz",
        passed: false,
        failureClass: "stuck_loop",
        stopReason: "stuck_loop",
        toolCalls: [
          {
            turn: 1,
            name: "bash",
            argsSummary: "{}",
            ok: false,
            durationMs: 1,
            outputPreview: "x",
          },
        ],
      }),
      record({
        trajectoryId: "y",
        taskId: "ty",
        passed: false,
        timestamp: "2026-12-31T00:00:01.000Z",
        failureClass: "edit_mismatch",
        stopReason: "completed",
        toolCalls: [
          {
            turn: 1,
            name: "apply_patch",
            argsSummary: "{}",
            ok: false,
            durationMs: 1,
            outputPreview: "x",
          },
        ],
      }),
    ]);

    const a = mineFailurePatterns(dir);
    const b = mineFailurePatterns(dir);
    expect(a).toEqual(b);
    expect(JSON.parse(formatFailureMinerJson(a))).toEqual(
      JSON.parse(formatFailureMinerJson(b)),
    );
  });

  it("emits a concise Markdown diagnostic summary", () => {
    const dir = tempDir("fail-miner-md-");
    writeJsonl(dir, [
      record({
        trajectoryId: "m1",
        taskId: "tm",
        passed: false,
        deadEndBreakerTriggers: 2,
        deadEndRollbacks: 1,
        toolCalls: [
          {
            turn: 1,
            name: "edit_file",
            argsSummary: "{}",
            ok: false,
            durationMs: 1,
            outputPreview: "x",
          },
        ],
      }),
    ]);

    const report = mineFailurePatterns(dir);
    const md = formatFailureMinerMarkdown(report);
    expect(md).toContain("# Trajectory failure-pattern report");
    expect(md).toContain("incomplete_plan");
    expect(md).toContain("max_turns");
    expect(md).toContain("edit_file");
    expect(md).toContain("Dead-end breaker");
    expect(md).toContain("Milestone planning notes");
    expect(report.markdown).toBe(md);
  });
});
