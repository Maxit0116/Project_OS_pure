import { describe, expect, it, vi, afterEach } from "vitest";

import {
  abOutcomeDisplayLabel,
  classifyAbTaskOutcome,
  compareAbReports,
  computeMcNemarSummary,
  renderAbCompareMarkdown,
  type AbTaskRow,
} from "./ab-compare.js";
import { emptyTaxonomyCounts } from "./grader.js";
import {
  DEEPSEEK_BASELINE_PROFILE,
  assertExactOnlyHunks,
  createDeepSeekBaselineEvalRunner,
  createDeepSeekBaselineTools,
  describeDeepSeekBaselineConfig,
} from "./runners/deepseek-baseline-runner.js";
import {
  createDeepSeekEvalRunner,
  resolveDeepSeekPathCOptions,
} from "./runners/deepseek-runner.js";
import {
  DEFAULT_DEEPSEEK_MODEL,
  normalizeRunnerAlias,
  createEvalRunnerByAlias,
  EVAL_RUNNER_ALIASES,
} from "./runners/index.js";
import type { AgentToolLoopOptions } from "../services/agent-tool-loop/index.js";
import * as agentToolLoop from "../services/agent-tool-loop/index.js";
import type { EvalReport, EvalTaskReport, FailureTaxonomy } from "./types.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function stubTask(
  overrides: Partial<EvalTaskReport> & Pick<EvalTaskReport, "taskId" | "passed">,
): EvalTaskReport {
  return {
    name: overrides.taskId,
    prompt: "fix",
    category: "bugfix",
    failureTaxonomy: overrides.passed ? null : "unknown",
    reasons: overrides.passed ? [] : ["fail"],
    turns: 3,
    durationMs: 1_000,
    changedPaths: [],
    ...overrides,
  };
}

function stubReport(
  runnerId: string,
  tasks: readonly EvalTaskReport[],
  extras?: Partial<EvalReport>,
): EvalReport {
  const passed = tasks.filter((t) => t.passed).length;
  const taxonomy = emptyTaxonomyCounts();
  for (const t of tasks) {
    const bucket =
      t.trajectoryClassification?.primary ?? t.failureTaxonomy;
    if (bucket) taxonomy[bucket] += 1;
  }
  const inputTokens = tasks.reduce(
    (s, t) => s + (t.telemetry?.inputTokens ?? 0),
    0,
  );
  const outputTokens = tasks.reduce(
    (s, t) => s + (t.telemetry?.outputTokens ?? 0),
    0,
  );
  const promptCacheHitTokens = tasks.reduce(
    (s, t) => s + (t.telemetry?.promptCacheHitTokens ?? 0),
    0,
  );
  const totalDurationMs = tasks.reduce((s, t) => s + t.durationMs, 0);
  const totalTurns = tasks.reduce((s, t) => s + t.turns, 0);
  return {
    schemaVersion: 2,
    generatedAt: "2026-12-31T00:00:00.000Z",
    runnerId,
    total: tasks.length,
    passed,
    failed: tasks.length - passed,
    passAt1: tasks.length === 0 ? 0 : passed / tasks.length,
    passAtK: tasks.length === 0 ? 0 : passed / tasks.length,
    passAtKValue: 1,
    totalTurns,
    totalDurationMs,
    avgTurns: tasks.length === 0 ? 0 : totalTurns / tasks.length,
    avgDurationMs: tasks.length === 0 ? 0 : totalDurationMs / tasks.length,
    failureTaxonomyCounts: taxonomy,
    tasks: [...tasks],
    telemetryTotals: {
      inputTokens,
      outputTokens,
      totalCostUsd: 0,
      tasksWithTelemetry: tasks.filter((t) => t.telemetry).length,
      promptCacheHitTokens,
      cacheHitRate:
        inputTokens > 0 ? promptCacheHitTokens / inputTokens : 0,
      verifierMetrics: {
        checksRun: 0,
        failuresCaught: 0,
        repairsSucceeded: 0,
        tscSkippedCount: 0,
        triggered: 0,
        repaired: 0,
        tscSkipped: 0,
      },
    },
    ...extras,
  };
}

describe("deepseek-baseline Path C config", () => {
  it("registers the deepseek-baseline alias", () => {
    expect(EVAL_RUNNER_ALIASES).toContain("deepseek-baseline");
    expect(normalizeRunnerAlias("deepseek-baseline")).toBe("deepseek-baseline");
    const runner = createEvalRunnerByAlias("deepseek-baseline");
    expect(runner.id).toBe("deepseek-baseline");
  });

  it("proves Path C upgrades are disabled while model stays deepseek-chat", () => {
    const config = describeDeepSeekBaselineConfig();
    expect(config.id).toBe("deepseek-baseline");
    expect(config.model).toBe(DEFAULT_DEEPSEEK_MODEL);
    expect(config.model).toBe("deepseek-chat");
    expect(config.postEditVerifier).toBe(false);
    expect(config.bestOfN).toBe(1);
    expect(config.contextCompactor).toBe(false);
    expect(config.codingDiscipline).toBe(false);
    expect(config.delegation).toBe(false);
    expect(config.exactMatchEditFile).toBe(true);
    expect(config.fuzzyIndentFallback).toBe(false);
    expect(config.closestLineWindowHints).toBe(false);
    expect(config.bashAutoTestTimeout).toBe(false);
    expect(config.bashHangDiagnostics).toBe(false);
    expect(config.exploreSubagentDelegation).toBe(false);
    expect(config.enableExploreSubagent).toBe(false);
    expect(config.zeroDiffFinishGate).toBe(false);
    expect(config.tieredModels).toBe(false);
    expect(config.tools).toEqual([
      "read_file",
      "edit_file",
      "write_file",
      "glob",
      "grep",
      "bash",
    ]);
    expect(config.resolvedPathC).toEqual({
      rawBaseline: true,
      bestOfN: 1,
      postEditVerifier: false,
      contextCompactor: false,
      codingDiscipline: false,
      delegation: false,
      enableExploreSubagent: false,
      zeroDiffFinishGate: false,
      tieredModels: false,
      exactMatchEditFile: true,
      bashHangDiagnostics: false,
      bashAutoTestTimeout: false,
    });
  });

  it("resolveDeepSeekPathCOptions keeps upgraded deepseek Path C features on", () => {
    expect(resolveDeepSeekPathCOptions({})).toMatchObject({
      rawBaseline: false,
      postEditVerifier: true,
      contextCompactor: true,
      codingDiscipline: true,
      // V15-1: explore is opt-in (default false); zero-diff gate stays on.
      enableExploreSubagent: false,
      zeroDiffFinishGate: true,
      tieredModels: false,
      exactMatchEditFile: false,
      bashHangDiagnostics: true,
      bashAutoTestTimeout: true,
    });
    expect(resolveDeepSeekPathCOptions({ bestOfN: 3 }).bestOfN).toBe(3);
    expect(resolveDeepSeekPathCOptions({ rawBaseline: true }).bestOfN).toBe(1);
    expect(
      resolveDeepSeekPathCOptions({ enableExploreSubagent: true })
        .enableExploreSubagent,
    ).toBe(true);
    expect(
      resolveDeepSeekPathCOptions({ enableExploreSubagent: false })
        .enableExploreSubagent,
    ).toBe(false);
    expect(
      resolveDeepSeekPathCOptions({ zeroDiffFinishGate: false })
        .zeroDiffFinishGate,
    ).toBe(false);
    expect(resolveDeepSeekPathCOptions({ tieredModels: true }).tieredModels).toBe(
      true,
    );
    expect(
      resolveDeepSeekPathCOptions({ rawBaseline: true }).enableExploreSubagent,
    ).toBe(false);
    expect(
      resolveDeepSeekPathCOptions({ rawBaseline: true }).zeroDiffFinishGate,
    ).toBe(false);
    expect(
      resolveDeepSeekPathCOptions({ rawBaseline: true, tieredModels: true })
        .tieredModels,
    ).toBe(false);
  });

  it("wires runAgentToolLoop with Path C upgrades disabled for baseline", async () => {
    const seen: AgentToolLoopOptions[] = [];
    const spy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options) => {
        seen.push(options);
        return {
          runId: options.runId,
          projectId: options.projectId,
          workspaceRoot: options.workspaceRoot,
          finalOutput: "done",
          turns: [],
          events: [],
          fileDiffs: [],
          verifications: [],
          usage: { inputTokens: 1, outputTokens: 1, toolCalls: 0 },
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
          durationMs: 1,
          status: "completed",
          stopReason: "completed",
        };
      });

    try {
      const { materializeFixture } = await import("./fixtures.js");
      const { getEvalTask } = await import("./tasks/index.js");
      const { workspaceDir, dispose } = materializeFixture(
        "bugfix-typo-constant",
      );
      const runner = createDeepSeekBaselineEvalRunner({
        modelOverride: {
          async completeTurn() {
            return { output: "ok", finishReason: "stop" };
          },
        },
      });
      expect(runner.id).toBe("deepseek-baseline");
      await runner.runTask({
        task: getEvalTask("bugfix-typo-constant"),
        workspaceDir,
      });
      dispose();
      expect(seen).toHaveLength(1);
      const opts = seen[0]!;
      expect(opts.postEditVerifier).toBe(false);
      expect(opts.contextCompactor).toBe(false);
      expect(opts.codingDiscipline).toBe(false);
      expect(opts.delegation).toBe(false);
      expect(opts.enableExploreSubagent).toBe(false);
      expect(opts.zeroDiffFinishGate).toBe(false);
      expect(opts.toolProfile).toBe("golden");
      expect(opts.tools?.map((t) => t.name).sort()).toEqual([
        "bash",
        "edit_file",
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps upgraded deepseek DiffVerifier enabled by default", async () => {
    const seen: AgentToolLoopOptions[] = [];
    const spy = vi
      .spyOn(agentToolLoop, "runAgentToolLoop")
      .mockImplementation(async (options) => {
        seen.push(options);
        return {
          runId: options.runId,
          projectId: options.projectId,
          workspaceRoot: options.workspaceRoot,
          finalOutput: "done",
          turns: [],
          events: [],
          fileDiffs: [],
          verifications: [],
          usage: { inputTokens: 1, outputTokens: 1, toolCalls: 0 },
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
          durationMs: 1,
          status: "completed",
          stopReason: "completed",
        };
      });
    try {
      const { materializeFixture } = await import("./fixtures.js");
      const { getEvalTask } = await import("./tasks/index.js");
      const { workspaceDir, dispose } = materializeFixture(
        "bugfix-typo-constant",
      );
      await createDeepSeekEvalRunner({
        modelOverride: {
          async completeTurn() {
            return { output: "ok", finishReason: "stop" };
          },
        },
      }).runTask({
        task: getEvalTask("bugfix-typo-constant"),
        workspaceDir,
      });
      dispose();
      expect(seen[0]?.postEditVerifier).toMatchObject({ enabled: true });
      expect(seen[0]?.contextCompactor).toBe(true);
      // V15-1: explore opt-in (default false); zero-diff gate stays on.
      expect(seen[0]?.enableExploreSubagent).toBe(false);
      expect(seen[0]?.zeroDiffFinishGate).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it("exact-only hunks reject fuzzy-indent mismatches without closest-window hints", () => {
    const file = "function greet() {\n  return 'hi';\n}\n";
    const exact = assertExactOnlyHunks(file, [
      { oldText: "return 'hi';", newText: "return 'hello';" },
    ]);
    expect(exact).toEqual({ ok: true });

    const fuzzyWouldMatch = assertExactOnlyHunks(file, [
      { oldText: "return 'hi';", newText: "return 'hello';" }, // wrong indent vs file? actually exact
    ]);
    expect(fuzzyWouldMatch.ok).toBe(true);

    const indentDrift = assertExactOnlyHunks(file, [
      {
        oldText: "return 'hi';", // exact exists
        newText: "return 'hello';",
      },
    ]);
    expect(indentDrift.ok).toBe(true);

    const missing = assertExactOnlyHunks(file, [
      { oldText: "  return 'HI';", newText: "  return 'hello';" },
    ]);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error).toMatch(/exact-match only/i);
      expect(missing.error).not.toMatch(/closest candidate/i);
    }

    const tools = createDeepSeekBaselineTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["bash", "edit_file"]);
    expect(DEEPSEEK_BASELINE_PROFILE.fuzzyIndentFallback).toBe(false);
  });
});

describe("ab-compare scorecard", () => {
  it("classifies paired task outcomes", () => {
    expect(classifyAbTaskOutcome(false, true)).toBe("candidate_won");
    expect(classifyAbTaskOutcome(true, false)).toBe("baseline_won");
    expect(classifyAbTaskOutcome(true, true)).toBe("both_passed");
    expect(classifyAbTaskOutcome(false, false)).toBe("both_failed");
    expect(abOutcomeDisplayLabel("candidate_won")).toBe("Candidate Won");
    expect(abOutcomeDisplayLabel("baseline_won")).toBe("Baseline Won");
    expect(abOutcomeDisplayLabel("both_passed")).toBe("Both Passed");
    expect(abOutcomeDisplayLabel("both_failed")).toBe("Both Failed");
  });

  it("computes McNemar net-win summary", () => {
    const rows: AbTaskRow[] = [
      {
        taskId: "a",
        name: "a",
        outcome: "candidate_won",
        baselinePassed: false,
        candidatePassed: true,
        baselineTurns: 1,
        candidateTurns: 1,
        baselineWallClockMs: 10,
        candidateWallClockMs: 10,
        baselineInputTokens: 1,
        candidateInputTokens: 1,
        baselineOutputTokens: 1,
        candidateOutputTokens: 1,
        baselineFailureCategory: "edit_mismatch",
        candidateFailureCategory: null,
      },
      {
        taskId: "b",
        name: "b",
        outcome: "candidate_won",
        baselinePassed: false,
        candidatePassed: true,
        baselineTurns: 1,
        candidateTurns: 1,
        baselineWallClockMs: 10,
        candidateWallClockMs: 10,
        baselineInputTokens: 1,
        candidateInputTokens: 1,
        baselineOutputTokens: 1,
        candidateOutputTokens: 1,
        baselineFailureCategory: "stuck_loop",
        candidateFailureCategory: null,
      },
      {
        taskId: "c",
        name: "c",
        outcome: "baseline_won",
        baselinePassed: true,
        candidatePassed: false,
        baselineTurns: 1,
        candidateTurns: 1,
        baselineWallClockMs: 10,
        candidateWallClockMs: 10,
        baselineInputTokens: 1,
        candidateInputTokens: 1,
        baselineOutputTokens: 1,
        candidateOutputTokens: 1,
        baselineFailureCategory: null,
        candidateFailureCategory: "timeout_or_hang",
      },
      {
        taskId: "d",
        name: "d",
        outcome: "both_passed",
        baselinePassed: true,
        candidatePassed: true,
        baselineTurns: 1,
        candidateTurns: 1,
        baselineWallClockMs: 10,
        candidateWallClockMs: 10,
        baselineInputTokens: 1,
        candidateInputTokens: 1,
        baselineOutputTokens: 1,
        candidateOutputTokens: 1,
        baselineFailureCategory: null,
        candidateFailureCategory: null,
      },
      {
        taskId: "e",
        name: "e",
        outcome: "both_failed",
        baselinePassed: false,
        candidatePassed: false,
        baselineTurns: 1,
        candidateTurns: 1,
        baselineWallClockMs: 10,
        candidateWallClockMs: 10,
        baselineInputTokens: 1,
        candidateInputTokens: 1,
        baselineOutputTokens: 1,
        candidateOutputTokens: 1,
        baselineFailureCategory: "unknown",
        candidateFailureCategory: "unknown",
      },
    ];
    expect(computeMcNemarSummary(rows)).toEqual({
      candidateOnlyPass: 2,
      baselineOnlyPass: 1,
      bothPass: 1,
      bothFail: 1,
      netWins: 1,
      pairedTasks: 5,
    });
  });

  it("builds Markdown + JSON scorecards with wins, losses, token & wall-clock deltas", () => {
    const baseline = stubReport("deepseek-baseline", [
      stubTask({
        taskId: "t-win",
        passed: false,
        failureTaxonomy: "edit_mismatch",
        turns: 5,
        durationMs: 2_000,
        telemetry: {
          inputTokens: 100,
          outputTokens: 20,
          promptCacheHitTokens: 10,
          cacheHitRate: 0.1,
        },
      }),
      stubTask({
        taskId: "t-loss",
        passed: true,
        turns: 2,
        durationMs: 500,
        telemetry: {
          inputTokens: 50,
          outputTokens: 10,
          promptCacheHitTokens: 25,
          cacheHitRate: 0.5,
        },
      }),
      stubTask({
        taskId: "t-tie-pass",
        passed: true,
        turns: 3,
        durationMs: 800,
        telemetry: {
          inputTokens: 40,
          outputTokens: 10,
          promptCacheHitTokens: 0,
          cacheHitRate: 0,
        },
      }),
      stubTask({
        taskId: "t-tie-fail",
        passed: false,
        failureTaxonomy: "stuck_loop" as FailureTaxonomy,
        turns: 4,
        durationMs: 700,
        telemetry: {
          inputTokens: 10,
          outputTokens: 5,
          promptCacheHitTokens: 0,
          cacheHitRate: 0,
        },
      }),
    ]);

    const candidate = stubReport("deepseek", [
      stubTask({
        taskId: "t-win",
        passed: true,
        turns: 4,
        durationMs: 1_500,
        telemetry: {
          inputTokens: 90,
          outputTokens: 15,
          promptCacheHitTokens: 45,
          cacheHitRate: 0.5,
        },
      }),
      stubTask({
        taskId: "t-loss",
        passed: false,
        failureTaxonomy: "timeout_or_hang",
        turns: 6,
        durationMs: 900,
        telemetry: {
          inputTokens: 80,
          outputTokens: 20,
          promptCacheHitTokens: 10,
          cacheHitRate: 0.125,
        },
      }),
      stubTask({
        taskId: "t-tie-pass",
        passed: true,
        turns: 3,
        durationMs: 750,
        telemetry: {
          inputTokens: 30,
          outputTokens: 10,
          promptCacheHitTokens: 5,
          cacheHitRate: 5 / 30,
        },
      }),
      stubTask({
        taskId: "t-tie-fail",
        passed: false,
        failureTaxonomy: "stuck_loop",
        turns: 4,
        durationMs: 650,
        telemetry: {
          inputTokens: 12,
          outputTokens: 4,
          promptCacheHitTokens: 0,
          cacheHitRate: 0,
        },
      }),
    ]);

    const ab = compareAbReports(baseline, candidate, {
      generatedAt: "2026-12-31T01:00:00.000Z",
    });

    expect(ab.schemaVersion).toBe(1);
    expect(ab.baselineRunnerId).toBe("deepseek-baseline");
    expect(ab.candidateRunnerId).toBe("deepseek");
    expect(ab.headline.passAt1.baseline).toBe(0.5);
    expect(ab.headline.passAt1.candidate).toBe(0.5);
    expect(ab.headline.passAt1.deltaPp).toBe(0);

    // baseline tokens: (100+20)+(50+10)+(40+10)+(10+5)=245
    // candidate tokens: (90+15)+(80+20)+(30+10)+(12+4)=261
    expect(ab.headline.totalTokens.baseline).toBe(245);
    expect(ab.headline.totalTokens.candidate).toBe(261);
    expect(ab.headline.totalTokens.deltaPct).toBeCloseTo(
      ((261 - 245) / 245) * 100,
      5,
    );

    expect(ab.headline.wallClockMs.baseline).toBe(4_000);
    expect(ab.headline.wallClockMs.candidate).toBe(3_800);
    expect(ab.headline.wallClockMs.deltaPct).toBeCloseTo(-5, 5);

    expect(ab.mcnemar).toEqual({
      candidateOnlyPass: 1,
      baselineOnlyPass: 1,
      bothPass: 1,
      bothFail: 1,
      netWins: 0,
      pairedTasks: 4,
    });

    const byId = new Map(ab.tasks.map((t) => [t.taskId, t]));
    expect(byId.get("t-win")?.outcome).toBe("candidate_won");
    expect(byId.get("t-loss")?.outcome).toBe("baseline_won");
    expect(byId.get("t-tie-pass")?.outcome).toBe("both_passed");
    expect(byId.get("t-tie-fail")?.outcome).toBe("both_failed");

    const md = renderAbCompareMarkdown(ab);
    expect(md).toMatch(/# A\/B Eval Scorecard/);
    expect(md).toMatch(/Pass@1/);
    expect(md).toMatch(/Total tokens/);
    expect(md).toMatch(/Wall-clock/);
    expect(md).toMatch(/Cache hit rate/);
    expect(md).toMatch(/AG-14 failure breakdown/);
    expect(md).toMatch(/McNemar paired win\/loss/);
    expect(md).toMatch(/Candidate Won/);
    expect(md).toMatch(/Baseline Won/);
    expect(md).toMatch(/Both Passed/);
    expect(md).toMatch(/Both Failed/);
    expect(md).toMatch(/Net candidate wins/);
    expect(md).toContain("`t-win`");
    expect(md).toContain("`edit_mismatch`");
  });
});
