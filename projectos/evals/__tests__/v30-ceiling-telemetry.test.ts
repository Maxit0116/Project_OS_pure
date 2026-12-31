/**
 * V30 Track C — Deterministic offline regression suite for ceiling telemetry.
 *
 * Covers:
 * 1. Extraction from structured loop stats AND tool-output markers
 * 2. Markdown / JSON report rendering with and without V30 fields (V28/V29 compat)
 * 3. Failure-miner flags for zeroEditRuns, testHangKills, bashMutationEdits
 *    on synthetic trajectories modeling V29's 5 failure modes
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

import type { AgentToolLoopEvent, AgentToolLoopResult } from "../../services/agent-tool-loop/index.js";
import type { CodingTrajectoryRecord } from "../../services/harness/trajectory-store.js";
import {
  compareAbReports,
  renderAbCompareMarkdown,
  v30CeilingTotalsOf,
} from "../ab-compare.js";
import {
  extractV30SignalsFromTrajectory,
  formatFailureMinerJson,
  formatFailureMinerMarkdown,
  mineFailurePatterns,
} from "../failure-miner.js";
import { emptyTaxonomyCounts } from "../grader.js";
import { buildReport, renderMarkdownReport } from "../report.js";
import {
  emptyV30CeilingTelemetry,
  formatV30CeilingTelemetryLine,
  hasV30CeilingTelemetry,
  mergeV30CeilingTelemetry,
  telemetryFromToolLoopResult,
  V30_TOOL_OUTPUT_MARKERS,
  v30CeilingTelemetryFromEvents,
  v30CeilingTelemetryFromLoopStats,
} from "../telemetry.js";
import type {
  EvalReport,
  EvalTaskDefinition,
  EvalTaskReport,
} from "../types.js";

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

function toolResult(
  content: string,
  overrides?: Partial<Extract<AgentToolLoopEvent, { kind: "tool_result" }>>,
): AgentToolLoopEvent {
  return {
    kind: "tool_result",
    turn: 1,
    callId: "c1",
    toolName: "bash",
    ok: true,
    durationMs: 10,
    content,
    timestamp: "2026-12-31T00:00:00.000Z",
    ...overrides,
  };
}

function stubTask(
  overrides: Partial<EvalTaskReport> & Pick<EvalTaskReport, "taskId" | "passed">,
): EvalTaskReport {
  return {
    name: overrides.taskId,
    prompt: "fix",
    category: "bugfix",
    failureTaxonomy: overrides.passed ? null : "incomplete_plan",
    reasons: overrides.passed ? [] : ["fail"],
    turns: 3,
    durationMs: 1_000,
    changedPaths: [],
    ...overrides,
  };
}

function taskDef(id: string): EvalTaskDefinition {
  return {
    id,
    name: id,
    category: "bugfix",
    prompt: "fix",
    grading: {},
  };
}

function trajectoryRecord(
  overrides: Partial<CodingTrajectoryRecord> &
    Pick<CodingTrajectoryRecord, "trajectoryId" | "taskId" | "passed">,
): CodingTrajectoryRecord {
  return {
    timestamp: "2026-12-31T00:00:00.000Z",
    suite: "tier3-engineering",
    runner: "deepseek",
    model: "deepseek-chat",
    stopReason: "max_turns",
    turns: 8,
    durationMs: 30_000,
    tokens: {
      input: 100,
      output: 40,
      cachedInput: 0,
      subagentTokens: 0,
      effectiveTokens: 100,
    },
    toolCalls: [],
    changedPaths: [],
    failureClass: "incomplete_plan",
    ...overrides,
  };
}

function writeJsonl(dir: string, rows: CodingTrajectoryRecord[]): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "trajectories.jsonl");
  writeFileSync(
    path,
    `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
    "utf8",
  );
  return path;
}

describe("V30 ceiling telemetry extraction", () => {
  it("defaults to zeros when absent", () => {
    expect(emptyV30CeilingTelemetry()).toEqual({
      bestCheckpointRestores: 0,
      zeroEditGuardTriggers: 0,
      preFinishGateTriggers: 0,
      testHangKills: 0,
      bashMutationEdits: 0,
    });
    expect(v30CeilingTelemetryFromLoopStats({})).toEqual({});
    expect(v30CeilingTelemetryFromEvents([])).toEqual(
      emptyV30CeilingTelemetry(),
    );
    expect(hasV30CeilingTelemetry(undefined)).toBe(false);
    expect(hasV30CeilingTelemetry({})).toBe(false);
  });

  it("extracts counters from structured loop stats (Track A/B fields)", () => {
    const structured = v30CeilingTelemetryFromLoopStats({
      bestCheckpointRestores: 2,
      zeroEditGuardTriggers: 1,
      preFinishGateTriggers: 3,
      testHangKills: 4,
      bashMutationEdits: 5,
    });
    expect(structured).toEqual({
      bestCheckpointRestores: 2,
      zeroEditGuardTriggers: 1,
      preFinishGateTriggers: 3,
      testHangKills: 4,
      bashMutationEdits: 5,
    });
  });

  it("extracts counters from tool-output markers", () => {
    const events: AgentToolLoopEvent[] = [
      toolResult(
        `${V30_TOOL_OUTPUT_MARKERS.testHang} after 45s vitest hung`,
      ),
      toolResult(
        `${V30_TOOL_OUTPUT_MARKERS.bashMutation} sed -i src/a.ts`,
        { callId: "c2", turn: 2 },
      ),
      toolResult(
        `${V30_TOOL_OUTPUT_MARKERS.repeatedFailure} edit_file:src/a.ts`,
        { callId: "c3", turn: 3 },
      ),
      toolResult(
        `${V30_TOOL_OUTPUT_MARKERS.bestCheckpoint} restored step=4\n` +
          `${V30_TOOL_OUTPUT_MARKERS.preFinishGate} dirty since last test`,
        { callId: "c4", turn: 4 },
      ),
    ];
    const fromMarkers = v30CeilingTelemetryFromEvents(events);
    expect(fromMarkers.testHangKills).toBe(1);
    expect(fromMarkers.bashMutationEdits).toBe(1);
    expect(fromMarkers.zeroEditGuardTriggers).toBe(1);
    expect(fromMarkers.bestCheckpointRestores).toBe(1);
    expect(fromMarkers.preFinishGateTriggers).toBe(1);
  });

  it("prefers structured loop stats over markers when both are present", () => {
    const merged = mergeV30CeilingTelemetry(
      { testHangKills: 0, bashMutationEdits: 2 },
      {
        ...emptyV30CeilingTelemetry(),
        testHangKills: 9,
        bashMutationEdits: 9,
        zeroEditGuardTriggers: 3,
      },
    );
    expect(merged.testHangKills).toBe(0); // structured 0 wins
    expect(merged.bashMutationEdits).toBe(2);
    expect(merged.zeroEditGuardTriggers).toBe(3); // marker fills gap
  });

  it("telemetryFromToolLoopResult merges structured + marker sources", () => {
    const tel = telemetryFromToolLoopResult({
      usage: { inputTokens: 10, outputTokens: 2, toolCalls: 3 },
      bestCheckpointRestores: 1,
      events: [
        toolResult(
          `${V30_TOOL_OUTPUT_MARKERS.testHang} hung\n` +
            `${V30_TOOL_OUTPUT_MARKERS.bashMutation} touched src/x.ts\n` +
            `${V30_TOOL_OUTPUT_MARKERS.repeatedFailure} fingerprint`,
        ),
      ],
    } as unknown as AgentToolLoopResult);

    expect(tel.bestCheckpointRestores).toBe(1);
    expect(tel.testHangKills).toBe(1);
    expect(tel.bashMutationEdits).toBe(1);
    expect(tel.zeroEditGuardTriggers).toBe(1);
    expect(tel.preFinishGateTriggers).toBe(0);
  });
});

describe("V30 report rendering (backward compatible)", () => {
  it("omits V30 totals for V28/V29-style reports without ceiling fields", () => {
    const task = stubTask({
      taskId: "legacy-task",
      passed: true,
      telemetry: {
        inputTokens: 20,
        outputTokens: 5,
        toolCalls: 2,
        // V29-only fields — no V30
        rollbackDiagnosisUsed: true,
        crossFileDiagnosticsSurfaced: 1,
      },
    });
    const report = buildReport({
      runnerId: "deepseek",
      tasks: [taskDef(task.taskId)],
      grades: [task],
    });
    expect(report.telemetryTotals?.rollbackDiagnosisUsed).toBe(1);
    expect(report.telemetryTotals?.bestCheckpointRestores).toBeUndefined();
    expect(report.telemetryTotals?.testHangKills).toBeUndefined();
    expect(report.telemetryTotals?.bashMutationEdits).toBeUndefined();

    const md = renderMarkdownReport(report);
    expect(md).toContain("Path C V29 diagnostics");
    expect(md).not.toContain("Path C V30 ceiling");
    expect(md).not.toContain("bestCheckpointRestores=");
  });

  it("aggregates and renders V30 ceiling line when fields are present", () => {
    const tasks = [
      stubTask({
        taskId: "t1",
        passed: false,
        telemetry: {
          inputTokens: 10,
          outputTokens: 2,
          bestCheckpointRestores: 1,
          zeroEditGuardTriggers: 2,
          preFinishGateTriggers: 0,
          testHangKills: 1,
          bashMutationEdits: 3,
        },
      }),
      stubTask({
        taskId: "t2",
        passed: true,
        failureTaxonomy: null,
        reasons: [],
        telemetry: {
          inputTokens: 8,
          outputTokens: 1,
          preFinishGateTriggers: 1,
          testHangKills: 0,
          bashMutationEdits: 1,
        },
      }),
    ];
    const report = buildReport({
      runnerId: "deepseek",
      tasks: tasks.map((t) => taskDef(t.taskId)),
      grades: tasks,
    });

    expect(report.telemetryTotals?.bestCheckpointRestores).toBe(1);
    expect(report.telemetryTotals?.zeroEditGuardTriggers).toBe(2);
    expect(report.telemetryTotals?.preFinishGateTriggers).toBe(1);
    expect(report.telemetryTotals?.testHangKills).toBe(1);
    expect(report.telemetryTotals?.bashMutationEdits).toBe(4);

    const md = renderMarkdownReport(report);
    expect(md).toContain("Path C V30 ceiling");
    expect(md).toContain("bestCheckpointRestores=1");
    expect(md).toContain("zeroEditGuardTriggers=2");
    expect(md).toContain("preFinishGateTriggers=1");
    expect(md).toContain("testHangKills=1");
    expect(md).toContain("bashMutationEdits=4");
    expect(md).toContain("V30 ceiling"); // per-task line

    const json = JSON.parse(JSON.stringify(report)) as EvalReport;
    expect(json.telemetryTotals?.bashMutationEdits).toBe(4);
  });

  it("A/B compare defaults V30 counters to 0 for legacy reports and renders summary", () => {
    const baseline: EvalReport = {
      schemaVersion: 2,
      generatedAt: "2026-12-31T00:00:00.000Z",
      runnerId: "deepseek-baseline",
      total: 1,
      passed: 0,
      failed: 1,
      passAt1: 0,
      passAtK: 0,
      passAtKValue: 1,
      totalTurns: 5,
      totalDurationMs: 1_000,
      avgTurns: 5,
      avgDurationMs: 1_000,
      failureTaxonomyCounts: emptyTaxonomyCounts(),
      tasks: [stubTask({ taskId: "shared", passed: false })],
      // no telemetryTotals → V28-style
    };
    const candidate: EvalReport = {
      ...baseline,
      runnerId: "deepseek",
      passed: 1,
      failed: 0,
      passAt1: 1,
      passAtK: 1,
      tasks: [
        stubTask({
          taskId: "shared",
          passed: true,
          failureTaxonomy: null,
          reasons: [],
          telemetry: {
            inputTokens: 10,
            outputTokens: 2,
            testHangKills: 2,
            bashMutationEdits: 1,
            bestCheckpointRestores: 1,
          },
        }),
      ],
      telemetryTotals: {
        inputTokens: 10,
        outputTokens: 2,
        totalCostUsd: 0,
        tasksWithTelemetry: 1,
        promptCacheHitTokens: 0,
        cacheHitRate: 0,
        verifierMetrics: {
          checksRun: 0,
          failuresCaught: 0,
          repairsSucceeded: 0,
          tscSkippedCount: 0,
          triggered: 0,
          repaired: 0,
          tscSkipped: 0,
        },
        testHangKills: 2,
        bashMutationEdits: 1,
        bestCheckpointRestores: 1,
        zeroEditGuardTriggers: 0,
        preFinishGateTriggers: 0,
      },
    };

    expect(v30CeilingTotalsOf(baseline)).toEqual(emptyV30CeilingTelemetry());
    expect(v30CeilingTotalsOf(candidate).testHangKills).toBe(2);

    const ab = compareAbReports(baseline, candidate);
    expect(ab.headline.v30Ceiling.baseline.testHangKills).toBe(0);
    expect(ab.headline.v30Ceiling.candidate.testHangKills).toBe(2);
    expect(ab.headline.v30Ceiling.candidate.bashMutationEdits).toBe(1);

    const md = renderAbCompareMarkdown(ab);
    expect(md).toContain("V30 ceiling telemetry");
    expect(md).toContain("Baseline V30 ceiling");
    expect(md).toContain("Candidate V30 ceiling");
    expect(md).toContain("testHangKills=2");
    expect(md).toContain(
      formatV30CeilingTelemetryLine(emptyV30CeilingTelemetry(), {
        label: "Baseline V30 ceiling",
      }),
    );
  });
});

describe("V30 failure-miner signals (V29 five failure modes)", () => {
  it("flags zeroEditRuns, testHangKills, and bashMutationEdits", () => {
    const dir = tempDir("v30-fail-miner-");

    // 1. Destructive rollback-to-HEAD amnesia (large-repo-priority-starvation-fix)
    // 2. Bash-bypassed edits (tier3-streaming-json-framer-backpressure)
    // 3. Zero-edit analysis paralysis (large-repo-tenant-isolation-leak)
    // 4. Premature finish / dirty-since-last-test (tier3-circular-dep-barrel-refactor)
    // 5. Hanging async tests (tier3-async-lock-deadlock-fix)
    writeJsonl(dir, [
      trajectoryRecord({
        trajectoryId: "mode1-amnesia",
        taskId: "large-repo-priority-starvation-fix",
        passed: false,
        failureClass: "incomplete_plan",
        stopReason: "max_turns",
        changedPaths: [], // wiped by destructive rollback
        toolCalls: [
          {
            turn: 1,
            name: "bash",
            argsSummary: "{}",
            ok: false,
            durationMs: 20,
            outputPreview: `${V30_TOOL_OUTPUT_MARKERS.bestCheckpoint} restored`,
          },
        ],
      }),
      trajectoryRecord({
        trajectoryId: "mode2-bash-bypass",
        taskId: "tier3-streaming-json-framer-backpressure",
        passed: false,
        timestamp: "2026-12-31T00:01:00.000Z",
        failureClass: "edit_mismatch",
        stopReason: "completed",
        changedPaths: ["src/framer.ts"],
        toolCalls: [
          {
            turn: 1,
            name: "bash",
            argsSummary: '{"command":"sed -i ..."}',
            ok: true,
            durationMs: 15,
            outputPreview: `${V30_TOOL_OUTPUT_MARKERS.bashMutation} src/framer.ts`,
          },
        ],
      }),
      trajectoryRecord({
        trajectoryId: "mode3-zero-edit",
        taskId: "large-repo-tenant-isolation-leak",
        passed: false,
        timestamp: "2026-12-31T00:02:00.000Z",
        failureClass: "incomplete_plan",
        stopReason: "max_turns",
        changedPaths: [],
        toolCalls: [
          {
            turn: 1,
            name: "read_file",
            argsSummary: "{}",
            ok: true,
            durationMs: 5,
            outputPreview: "ok",
          },
          {
            turn: 2,
            name: "bash",
            argsSummary: "{}",
            ok: true,
            durationMs: 5,
            outputPreview: `${V30_TOOL_OUTPUT_MARKERS.repeatedFailure} analyze-only`,
          },
        ],
      }),
      trajectoryRecord({
        trajectoryId: "mode4-premature",
        taskId: "tier3-circular-dep-barrel-refactor",
        passed: false,
        timestamp: "2026-12-31T00:03:00.000Z",
        failureClass: "incomplete_plan",
        stopReason: "completed",
        changedPaths: ["src/index.ts"], // missing prompt-named files
        toolCalls: [
          {
            turn: 1,
            name: "edit_file",
            argsSummary: "{}",
            ok: true,
            durationMs: 8,
            outputPreview: `${V30_TOOL_OUTPUT_MARKERS.preFinishGate} missing files`,
          },
        ],
      }),
      trajectoryRecord({
        trajectoryId: "mode5-hang",
        taskId: "tier3-async-lock-deadlock-fix",
        passed: false,
        timestamp: "2026-12-31T00:04:00.000Z",
        failureClass: "timeout_or_hang",
        stopReason: "wall_clock",
        changedPaths: ["src/lock.ts"],
        toolCalls: [
          {
            turn: 1,
            name: "bash",
            argsSummary: '{"command":"npx vitest"}',
            ok: false,
            durationMs: 180_000,
            outputPreview: `${V30_TOOL_OUTPUT_MARKERS.testHang} vitest hung >45s`,
          },
        ],
      }),
      // Passing control with edits — must not inflate zeroEditRuns
      trajectoryRecord({
        trajectoryId: "pass-control",
        taskId: "tier3-incremental-dag-cache-invalidation",
        passed: true,
        timestamp: "2026-12-31T00:05:00.000Z",
        stopReason: "completed",
        changedPaths: ["src/cache.ts", "src/invalidate.ts"],
        toolCalls: [
          {
            turn: 1,
            name: "edit_file",
            argsSummary: "{}",
            ok: true,
            durationMs: 10,
            outputPreview: "ok",
          },
        ],
      }),
    ]);

    const report = mineFailurePatterns(dir);

    expect(report.totalRecords).toBe(6);
    expect(report.failedCount).toBe(5);
    expect(report.passedCount).toBe(1);

    // zero-edit: mode1 (empty after amnesia) + mode3 (analysis paralysis)
    expect(report.v30.zeroEditRuns).toBe(2);
    expect(report.v30.zeroEditTaskIds).toEqual([
      "large-repo-priority-starvation-fix",
      "large-repo-tenant-isolation-leak",
    ]);

    expect(report.v30.testHangKills).toBe(1);
    expect(report.v30.failedWithTestHangKills).toBe(1);
    expect(report.v30.bashMutationEdits).toBe(1);
    expect(report.v30.failedWithBashMutationEdits).toBe(1);

    const md = formatFailureMinerMarkdown(report);
    expect(md).toContain("V30 ceiling signals");
    expect(md).toContain("testHangKills=1");
    expect(md).toContain("bashMutationEdits=1");
    expect(md).toContain("zeroEditRuns=2");
    expect(md).toContain("large-repo-tenant-isolation-leak");

    const json = JSON.parse(formatFailureMinerJson(report)) as {
      v30: { testHangKills: number; bashMutationEdits: number; zeroEditRuns: number };
    };
    expect(json.v30.testHangKills).toBe(1);
    expect(json.v30.bashMutationEdits).toBe(1);
    expect(json.v30.zeroEditRuns).toBe(2);

    // Direct extractor unit checks
    const hang = extractV30SignalsFromTrajectory(
      trajectoryRecord({
        trajectoryId: "x",
        taskId: "t",
        passed: false,
        changedPaths: ["a.ts"],
        toolCalls: [
          {
            turn: 1,
            name: "bash",
            argsSummary: "{}",
            ok: false,
            durationMs: 1,
            outputPreview: `${V30_TOOL_OUTPUT_MARKERS.testHang} x`,
          },
        ],
      }),
    );
    expect(hang.testHangKills).toBe(1);
    expect(hang.zeroEdit).toBe(false);
  });

  it("prefers structured trajectory counters over marker scans", () => {
    const record = trajectoryRecord({
      trajectoryId: "structured",
      taskId: "t-struct",
      passed: false,
      changedPaths: [],
      toolCalls: [
        {
          turn: 1,
          name: "bash",
          argsSummary: "{}",
          ok: false,
          durationMs: 1,
          outputPreview: `${V30_TOOL_OUTPUT_MARKERS.testHang} one ${V30_TOOL_OUTPUT_MARKERS.testHang} two`,
        },
      ],
    });
    Object.assign(record, { testHangKills: 1, bashMutationEdits: 0 });
    const signals = extractV30SignalsFromTrajectory(record);
    expect(signals.testHangKills).toBe(1); // structured wins over 2 markers
    expect(signals.bashMutationEdits).toBe(0);
    expect(signals.zeroEdit).toBe(true);
  });
});
