/**
 * X6-B — Persist/render X6 live-loop telemetry + escalate-on-fail hardening.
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
import { afterEach, describe, expect, it } from "vitest";

import type { AgentToolLoopEvent, AgentToolLoopResult } from "../../services/agent-tool-loop/index.js";
import type { CodingTrajectoryRecord } from "../../services/harness/trajectory-store.js";
import {
  compareAbReports,
  renderAbCompareMarkdown,
  x6LiveTotalsOf,
} from "../ab-compare.js";
import {
  accountEscalationRecovery,
  ESCALATION_CANDIDATE_CAP,
  ESCALATION_TOKEN_BUDGET_CAP,
} from "../escalate-on-fail.js";
import {
  formatFailureMinerMarkdown,
  mineFailurePatterns,
} from "../failure-miner.js";
import { emptyTaxonomyCounts } from "../grader.js";
import {
  createMockReferenceRunner,
  filterCodingTasksBySuite,
  HARD_ENGINEERING_EVAL_TASKS,
  LARGE_REPO_EVAL_TASKS,
  runEvalSuite,
  TIER3_ENGINEERING_EVAL_TASKS,
} from "../index.js";
import {
  ESCALATION_CANDIDATE_CAP as MULTI_LANG_CAP,
  ESCALATION_TOKEN_BUDGET_CAP as MULTI_LANG_BUDGET,
} from "../multi-lang-commit-replay/index.js";
import { buildReport, renderMarkdownReport } from "../report.js";
import {
  mergeRunTelemetry,
  telemetryFromToolLoopResult,
} from "../telemetry.js";
import {
  evalTaskToCodingTrajectory,
  saveEvalReportTrajectories,
} from "../trajectory-persist.js";
import type {
  EvalReport,
  EvalTaskDefinition,
  EvalTaskReport,
} from "../types.js";
import {
  emptyX6LiveTelemetry,
  extractX6LiveFromTrajectory,
  formatX6LiveTelemetryLine,
  hasX6LiveTelemetry,
  mergeX6LiveTelemetry,
  X6_LIVE_TOOL_OUTPUT_MARKERS,
  x6LiveTelemetryFromEvents,
  x6LiveTelemetryFromLoopStats,
} from "../x6-live-telemetry.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    try {
      disposers.pop()?.();
    } catch {
      // ignore
    }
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
    changedPaths: ["src/a.ts"],
    ...overrides,
  };
}

function taskDef(id: string): EvalTaskDefinition {
  return {
    id,
    name: id,
    category: "bugfix",
    prompt: "fix",
    grading: { minChangedPaths: 1 },
  };
}

function toolResult(
  content: string,
): AgentToolLoopEvent {
  return {
    kind: "tool_result",
    turn: 1,
    callId: "c1",
    toolName: "bash",
    ok: true,
    durationMs: 10,
    content,
    timestamp: "2027-01-01T00:00:00.000Z",
  };
}

function minimalLoopResult(
  overrides: Record<string, unknown> = {},
): AgentToolLoopResult {
  return {
    runId: "r1",
    projectId: "p1",
    workspaceRoot: "/tmp",
    status: "completed",
    finalOutput: "done",
    turns: [],
    events: [],
    fileDiffs: [],
    verifications: [],
    usage: { inputTokens: 10, outputTokens: 2, toolCalls: 1 },
    startedAt: "2027-01-01T00:00:00.000Z",
    completedAt: "2027-01-01T00:00:01.000Z",
    durationMs: 1000,
    stopReason: "completed",
    ...overrides,
  } as AgentToolLoopResult;
}

function trajectoryRecord(
  overrides: Partial<CodingTrajectoryRecord> &
    Record<string, unknown> &
    Pick<CodingTrajectoryRecord, "trajectoryId" | "taskId" | "passed">,
): CodingTrajectoryRecord {
  return {
    timestamp: "2027-01-01T00:00:00.000Z",
    suite: "tier3-engineering",
    runner: "deepseek",
    model: "deepseek-chat",
    stopReason: overrides.passed ? "completed" : "max_turns",
    turns: 3,
    durationMs: 1000,
    tokens: {
      input: 10,
      output: 2,
      cachedInput: 0,
      subagentTokens: 0,
      effectiveTokens: 12,
    },
    toolCalls: [],
    changedPaths: overrides.passed ? ["src/a.ts"] : [],
    ...overrides,
  } as CodingTrajectoryRecord;
}

function writeJsonl(dir: string, records: CodingTrajectoryRecord[]): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "trajectories.jsonl"),
    `${records.map((r) => JSON.stringify(r)).join("\n")}\n`,
    "utf8",
  );
}

describe("X6-B live telemetry extraction", () => {
  it("duck-types structured loop stats before X6-A fields exist", () => {
    expect(x6LiveTelemetryFromLoopStats(undefined)).toEqual({});
    expect(x6LiveTelemetryFromLoopStats({})).toEqual({});
    expect(hasX6LiveTelemetry(undefined)).toBe(false);
    expect(hasX6LiveTelemetry({})).toBe(false);

    const structured = x6LiveTelemetryFromLoopStats({
      adaptiveComped: 2,
      adaptiveCharsSaved: 40,
      oscillationBlocks: 1,
      runtimeVerifyTriggers: 3,
      symbolGraphPivots: 4,
      protectedFileReverts: 5,
    });
    expect(structured).toEqual({
      adaptiveComped: 2,
      adaptiveCharsSaved: 40,
      oscillationBlocks: 1,
      runtimeVerifyTriggers: 3,
      symbolGraphPivots: 4,
      protectedFileReverts: 5,
    });
    expect(hasX6LiveTelemetry(structured)).toBe(true);
  });

  it("reads nested x6Live / telemetry bags safely", () => {
    expect(
      x6LiveTelemetryFromLoopStats({
        x6Live: { adaptiveComped: 1, oscillationBlocks: 2 },
      }),
    ).toMatchObject({ adaptiveComped: 1, oscillationBlocks: 2 });
    expect(
      x6LiveTelemetryFromLoopStats({
        telemetry: { protectedFileReverts: 7 },
      }),
    ).toMatchObject({ protectedFileReverts: 7 });
  });

  it("counts markers from events and merges with structured zeros winning", () => {
    const events = [
      toolResult(`${X6_LIVE_TOOL_OUTPUT_MARKERS.oscillation}] halt`),
      toolResult(`${X6_LIVE_TOOL_OUTPUT_MARKERS.protectedRevert} package.json`),
      toolResult(`${X6_LIVE_TOOL_OUTPUT_MARKERS.runtimeVerify}] ok`),
      toolResult(`${X6_LIVE_TOOL_OUTPUT_MARKERS.symbolGraphPivot}] pivot`),
    ];
    const fromMarkers = x6LiveTelemetryFromEvents(events);
    expect(fromMarkers.oscillationBlocks).toBe(1);
    expect(fromMarkers.protectedFileReverts).toBe(1);
    expect(fromMarkers.runtimeVerifyTriggers).toBe(1);
    expect(fromMarkers.symbolGraphPivots).toBe(1);

    const merged = mergeX6LiveTelemetry(
      { oscillationBlocks: 0, protectedFileReverts: 0 },
      fromMarkers,
    );
    expect(merged.oscillationBlocks).toBe(0);
    expect(merged.protectedFileReverts).toBe(0);
    expect(merged.runtimeVerifyTriggers).toBe(1);
  });

  it("telemetryFromToolLoopResult persists X6 fields when present", () => {
    const result = minimalLoopResult({
      adaptiveComped: 1,
      adaptiveCharsSaved: 12,
      oscillationBlocks: 2,
      runtimeVerifyTriggers: 1,
      symbolGraphPivots: 3,
      protectedFileReverts: 1,
    });
    const tel = telemetryFromToolLoopResult(result);
    expect(tel.adaptiveComped).toBe(1);
    expect(tel.adaptiveCharsSaved).toBe(12);
    expect(tel.oscillationBlocks).toBe(2);
    expect(tel.runtimeVerifyTriggers).toBe(1);
    expect(tel.symbolGraphPivots).toBe(3);
    expect(tel.protectedFileReverts).toBe(1);

    const legacy = telemetryFromToolLoopResult(minimalLoopResult());
    expect(legacy.adaptiveComped).toBeUndefined();
    expect(legacy.oscillationBlocks).toBeUndefined();

    const merged = mergeRunTelemetry(tel, {
      inputTokens: 1,
      outputTokens: 1,
      adaptiveComped: 2,
      protectedFileReverts: 3,
    });
    expect(merged.adaptiveComped).toBe(3);
    expect(merged.protectedFileReverts).toBe(4);
  });
});

describe("X6-B scorecards + trajectories + failure-miner", () => {
  it("aggregates and renders X6 Live Telemetry in suite reports", () => {
    const tasks = [
      stubTask({
        taskId: "t1",
        passed: false,
        telemetry: {
          inputTokens: 10,
          outputTokens: 2,
          adaptiveComped: 1,
          adaptiveCharsSaved: 20,
          oscillationBlocks: 2,
          runtimeVerifyTriggers: 1,
          symbolGraphPivots: 1,
          protectedFileReverts: 3,
        },
      }),
      stubTask({
        taskId: "t2",
        passed: true,
        failureTaxonomy: null,
        reasons: [],
        telemetry: {
          inputTokens: 5,
          outputTokens: 1,
          runtimeVerifyTriggers: 2,
          symbolGraphPivots: 0,
        },
      }),
    ];
    const report = buildReport({
      runnerId: "deepseek",
      tasks: tasks.map((t) => taskDef(t.taskId)),
      grades: tasks,
    });
    expect(report.telemetryTotals?.adaptiveComped).toBe(1);
    expect(report.telemetryTotals?.adaptiveCharsSaved).toBe(20);
    expect(report.telemetryTotals?.oscillationBlocks).toBe(2);
    expect(report.telemetryTotals?.runtimeVerifyTriggers).toBe(3);
    expect(report.telemetryTotals?.symbolGraphPivots).toBe(1);
    expect(report.telemetryTotals?.protectedFileReverts).toBe(3);

    const md = renderMarkdownReport(report);
    expect(md).toContain("X6 Live Telemetry");
    expect(md).toContain("adaptiveComped=1");
    expect(md).toContain("oscillationBlocks=2");
    expect(md).toContain("runtimeVerifyTriggers=3");
    expect(md).toContain("protectedFileReverts=3");
  });

  it("A/B compare defaults X6 counters to 0 and renders summary", () => {
    const baseline: EvalReport = {
      schemaVersion: 2,
      generatedAt: "2027-01-01T00:00:00.000Z",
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
            adaptiveComped: 2,
            oscillationBlocks: 1,
            runtimeVerifyTriggers: 4,
            symbolGraphPivots: 1,
            protectedFileReverts: 2,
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
        adaptiveComped: 2,
        adaptiveCharsSaved: 0,
        oscillationBlocks: 1,
        runtimeVerifyTriggers: 4,
        symbolGraphPivots: 1,
        protectedFileReverts: 2,
      },
    };

    expect(x6LiveTotalsOf(baseline)).toEqual(emptyX6LiveTelemetry());
    expect(x6LiveTotalsOf(candidate).runtimeVerifyTriggers).toBe(4);

    const ab = compareAbReports(baseline, candidate);
    expect(ab.headline.x6Live.baseline.adaptiveComped).toBe(0);
    expect(ab.headline.x6Live.candidate.adaptiveComped).toBe(2);
    expect(ab.headline.x6Live.candidate.oscillationBlocks).toBe(1);

    const md = renderAbCompareMarkdown(ab);
    expect(md).toContain("X6 Live Telemetry");
    expect(md).toContain("Baseline X6 Live Telemetry");
    expect(md).toContain("Candidate X6 Live Telemetry");
    expect(md).toContain(
      formatX6LiveTelemetryLine(emptyX6LiveTelemetry(), {
        label: "Baseline X6 Live Telemetry",
      }),
    );
  });

  it("persists X6 fields onto trajectories and rehydrates after sanitize", () => {
    const dir = tempDir("x6b-traj-");
    const task = stubTask({
      taskId: "tier3-x6",
      passed: false,
      telemetry: {
        inputTokens: 8,
        outputTokens: 2,
        adaptiveComped: 1,
        oscillationBlocks: 2,
        runtimeVerifyTriggers: 3,
        symbolGraphPivots: 1,
        protectedFileReverts: 4,
      },
    });
    const report = buildReport({
      runnerId: "deepseek",
      tasks: [taskDef(task.taskId)],
      grades: [task],
    });
    const traj = evalTaskToCodingTrajectory({
      report,
      task: report.tasks[0]!,
      suite: "tier3-engineering",
      index: 0,
    });
    expect(traj.adaptiveComped).toBe(1);
    expect(traj.oscillationBlocks).toBe(2);
    expect(traj.runtimeVerifyTriggers).toBe(3);
    expect(traj.protectedFileReverts).toBe(4);
    expect(traj.verifierSummary).toContain("x6Live adaptiveComped=1");

    const saved = saveEvalReportTrajectories({
      dir,
      report,
      suite: "tier3-engineering",
    });
    expect(saved.saved).toBe(1);
    const jsonl = readFileSync(join(dir, "trajectories.jsonl"), "utf8");
    const row = JSON.parse(jsonl.trim()) as Record<string, unknown>;
    expect(row.adaptiveComped).toBe(1);
    expect(row.oscillationBlocks).toBe(2);
    expect(row.protectedFileReverts).toBe(4);
  });

  it("failure-miner surfaces X6 Live Telemetry from structured + markers", () => {
    const dir = tempDir("x6b-miner-");
    writeJsonl(dir, [
      trajectoryRecord({
        trajectoryId: "osc",
        taskId: "hard-eng-osc",
        passed: false,
        oscillationBlocks: 2,
        adaptiveComped: 1,
        adaptiveCharsSaved: 50,
        toolCalls: [
          {
            turn: 1,
            name: "bash",
            argsSummary: "{}",
            ok: false,
            durationMs: 10,
            outputPreview: `${X6_LIVE_TOOL_OUTPUT_MARKERS.protectedRevert} lock.json`,
          },
        ],
      }),
      trajectoryRecord({
        trajectoryId: "bridge",
        taskId: "large-repo-bridge",
        passed: false,
        runtimeVerifyTriggers: 2,
        symbolGraphPivots: 3,
      }),
    ]);

    const mined = mineFailurePatterns(dir);
    expect(mined.x6Live.adaptiveComped).toBe(1);
    expect(mined.x6Live.adaptiveCharsSaved).toBe(50);
    expect(mined.x6Live.oscillationBlocks).toBe(2);
    expect(mined.x6Live.runtimeVerifyTriggers).toBe(2);
    expect(mined.x6Live.symbolGraphPivots).toBe(3);
    expect(mined.x6Live.protectedFileReverts).toBe(1);
    expect(mined.x6Live.failedWithOscillationBlocks).toBe(1);
    expect(mined.x6Live.failedWithProtectedFileReverts).toBe(1);

    const md = formatFailureMinerMarkdown(mined);
    expect(md).toContain("X6 Live Telemetry");
    expect(md).toContain("adaptiveComped=1");
    expect(md).toContain("oscillationBlocks=2");
    expect(md).toContain("runtimeVerifyTriggers=2");
    expect(md).toContain("protectedFileReverts=1");

    const extracted = extractX6LiveFromTrajectory({
      toolCalls: [
        {
          outputPreview: `${X6_LIVE_TOOL_OUTPUT_MARKERS.oscillation}] blocked`,
        },
      ],
    });
    expect(extracted.oscillationBlocks).toBe(1);
  });
});

describe("X6-B --escalate-on-fail hardening", () => {
  it("shares N=2 candidate cap + token budget across multi-lang + coding", () => {
    expect(ESCALATION_CANDIDATE_CAP).toBe(2);
    expect(MULTI_LANG_CAP).toBe(2);
    expect(ESCALATION_TOKEN_BUDGET_CAP).toBe(MULTI_LANG_BUDGET);
    expect(ESCALATION_TOKEN_BUDGET_CAP).toBeGreaterThan(0);
  });

  it("accountEscalationRecovery clamps N=2 and token budget deterministically", () => {
    const recovered = accountEscalationRecovery({
      pipelineEscalated: true,
      candidateCount: 5,
      postVerifyPassed: true,
      escalationTokens: ESCALATION_TOKEN_BUDGET_CAP + 9_999,
    });
    expect(recovered.escalated).toBe(true);
    expect(recovered.escalationRecovered).toBe(true);
    expect(recovered.escalationsAttempted).toBe(ESCALATION_CANDIDATE_CAP);
    expect(recovered.escalationsRecovered).toBe(1);
    expect(recovered.escalationTokens).toBe(ESCALATION_TOKEN_BUDGET_CAP);

    const missed = accountEscalationRecovery({
      pipelineEscalated: true,
      candidateCount: 1,
      postVerifyPassed: false,
      escalationTokens: 12,
    });
    expect(missed.escalationRecovered).toBe(false);
    expect(missed.escalationsAttempted).toBe(1);
    expect(missed.escalationsRecovered).toBe(0);
    expect(missed.escalationTokens).toBe(12);

    const off = accountEscalationRecovery({
      pipelineEscalated: false,
      candidateCount: 2,
      postVerifyPassed: true,
      escalationTokens: 100,
    });
    expect(off.escalated).toBe(false);
    expect(off.escalationsAttempted).toBe(0);
    expect(off.escalationsRecovered).toBe(0);
  });

  it("wires escalate-on-fail recovery for hard-engineering / large-repo / tier3", async () => {
    const suites = [
      {
        id: "hard-engineering" as const,
        tasks: HARD_ENGINEERING_EVAL_TASKS.slice(0, 1),
      },
      {
        id: "large-repo" as const,
        tasks: LARGE_REPO_EVAL_TASKS.slice(0, 1),
      },
      {
        id: "tier3-engineering" as const,
        tasks: TIER3_ENGINEERING_EVAL_TASKS.slice(0, 1),
      },
    ];

    for (const suite of suites) {
      expect(filterCodingTasksBySuite(suite.id).length).toBeGreaterThan(0);
      const task = suite.tasks[0]!;
      const sabotaged = createMockReferenceRunner({
        id: `sabotage-${suite.id}`,
        sabotage: true,
      });
      const { grades, report } = await runEvalSuite({
        runner: sabotaged,
        tasks: [task],
        escalateOnFail: true,
        mockGoldEscalation: true,
      });
      const grade = grades[0]!;
      expect(
        grade.telemetry?.escalated,
        `${suite.id} should escalate`,
      ).toBe(true);
      expect(
        grade.telemetry?.escalationsAttempted,
        `${suite.id} attempted`,
      ).toBeGreaterThan(0);
      expect(grade.telemetry?.escalationsAttempted).toBeLessThanOrEqual(
        ESCALATION_CANDIDATE_CAP,
      );
      expect(grade.telemetry?.escalationRecovered).toBe(true);
      expect(grade.telemetry?.escalationsRecovered).toBe(1);
      expect(grade.telemetry?.escalationTokens).toBeGreaterThan(0);
      expect(grade.passed).toBe(true);
      expect(report.telemetryTotals?.escalationsRecovered).toBe(1);
    }
  }, 300_000);

  it("records attempted>0 recovered=0 when escalation cannot rescue", async () => {
    const task = HARD_ENGINEERING_EVAL_TASKS[0]!;
    const sabotaged = createMockReferenceRunner({
      id: "sabotage-no-rescue",
      sabotage: true,
    });
    const { grades } = await runEvalSuite({
      runner: sabotaged,
      tasks: [task],
      escalateOnFail: true,
      // No mockGoldEscalation → candidates stay sabotaged / empty.
    });
    const grade = grades[0]!;
    expect(grade.telemetry?.escalated).toBe(true);
    expect(grade.telemetry?.escalationsAttempted).toBeGreaterThan(0);
    expect(grade.telemetry?.escalationsAttempted).toBeLessThanOrEqual(
      ESCALATION_CANDIDATE_CAP,
    );
    expect(grade.telemetry?.escalationRecovered).toBe(false);
    expect(grade.telemetry?.escalationsRecovered).toBe(0);
    expect(grade.passed).toBe(false);
  }, 180_000);
});
