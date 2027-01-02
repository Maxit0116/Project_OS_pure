/**
 * X4-B — multi-lang token accounting + escalate-on-fail wiring tests.
 */
import { describe, expect, it } from "vitest";

import { compareAbReports } from "../ab-compare.js";
import {
  adaptEvalRunnerToCommitReplay,
  commitReplayGradeToEvalGrade,
  commitReplaySuiteToEvalReport,
  createGoldPatchRunner,
  createNoopRunner,
  getCommitReplayFixture,
  gradeCommitReplayTask,
  listMultiLangCommitReplayFixtureIds,
  materializeCommitReplayFixture,
  MULTI_LANG_COMMIT_REPLAY_FIXTURES,
  normalizeCommitReplayTelemetry,
  runCommitReplaySuite,
  runMultiLangCommitReplayEval,
  type CommitReplayAgentContext,
  type CommitReplayAgentRunner,
} from "../multi-lang-commit-replay/index.js";
import { buildReport } from "../report.js";
import { telemetryFromToolLoopResult } from "../telemetry.js";
import type {
  EvalAgentRunner,
  EvalGradeResult,
  EvalRunTelemetry,
  EvalTaskDefinition,
} from "../types.js";
import type { AgentToolLoopResult } from "../../services/agent-tool-loop/types.js";

function loopResult(
  overrides: Partial<AgentToolLoopResult> & {
    usage: AgentToolLoopResult["usage"];
  },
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
    startedAt: new Date(0).toISOString(),
    completedAt: new Date(1).toISOString(),
    durationMs: 1,
    stopReason: "completed",
    ...overrides,
  };
}

describe("X4-B token accounting", () => {
  it("telemetryFromToolLoopResult populates totalTokens + cacheReadTokens", () => {
    const tel = telemetryFromToolLoopResult(
      loopResult({
        usage: {
          inputTokens: 100,
          outputTokens: 40,
          toolCalls: 2,
          cacheReadInputTokens: 25,
        },
        x2Adoption: {
          surgicalExactEdits: 3,
          surgicalFuzzyEdits: 1,
          surgicalAnchorEdits: 0,
          syntaxCheckRejections: 0,
          outputCompressions: 2,
          cachePrefixStable: true,
          steeringInjections: 0,
          turnCheckpoints: 0,
          repoBootstrapInjected: true,
          repoBootstrapTokens: 50,
          budgetCompactSignals: 0,
          budgetPauseSignals: 0,
        },
      }),
    );
    expect(tel.inputTokens).toBe(100);
    expect(tel.outputTokens).toBe(40);
    expect(tel.totalTokens).toBe(140);
    expect(tel.cacheReadTokens).toBe(25);
    expect(tel.promptCacheHitTokens).toBe(25);
    expect(tel.x2Adoption?.surgicalExactEdits).toBe(3);
  });

  it("normalizeCommitReplayTelemetry fills totalTokens / cacheRead aliases", () => {
    const normalized = normalizeCommitReplayTelemetry({
      inputTokens: 10,
      outputTokens: 5,
      promptCacheHitTokens: 2,
      x2Adoption: {
        surgicalExactEdits: 1,
        surgicalFuzzyEdits: 0,
        surgicalAnchorEdits: 0,
        syntaxCheckRejections: 0,
        outputCompressions: 0,
        cachePrefixStable: false,
        steeringInjections: 0,
        turnCheckpoints: 0,
        repoBootstrapInjected: false,
        repoBootstrapTokens: 0,
        budgetCompactSignals: 0,
        budgetPauseSignals: 0,
      },
    });
    expect(normalized?.totalTokens).toBe(15);
    expect(normalized?.cacheReadTokens).toBe(2);
    expect(normalized?.x2Adoption?.surgicalExactEdits).toBe(1);
  });

  it("adaptEvalRunnerToCommitReplay forwards turns + telemetry into grades", async () => {
    const fixture = getCommitReplayFixture("typescript-invoice-total")!;
    const materialize = materializeCommitReplayFixture(fixture);
    try {
      const runner = adaptEvalRunnerToCommitReplay({
        id: "tel-forward",
        async runTask(ctx) {
          return {
            taskId: ctx.task.id,
            turns: 7,
            durationMs: 12,
            toolCalls: [],
            filesWritten: [],
            stopReason: "completed",
            telemetry: {
              inputTokens: 111,
              outputTokens: 22,
              totalTokens: 133,
              cacheReadTokens: 9,
              promptCacheHitTokens: 9,
              x2Adoption: {
                surgicalExactEdits: 2,
                surgicalFuzzyEdits: 0,
                surgicalAnchorEdits: 1,
                syntaxCheckRejections: 0,
                outputCompressions: 1,
                cachePrefixStable: true,
                steeringInjections: 0,
                turnCheckpoints: 0,
                repoBootstrapInjected: false,
                repoBootstrapTokens: 0,
                budgetCompactSignals: 0,
                budgetPauseSignals: 0,
              },
            },
          };
        },
      } satisfies EvalAgentRunner);

      const grade = await gradeCommitReplayTask({
        fixture,
        workspaceDir: materialize.workspaceDir,
        replayHead: materialize.replayHead,
        runner,
      });
      expect(grade.trace.turns).toBe(7);
      expect(grade.trace.telemetry?.inputTokens).toBe(111);
      expect(grade.trace.telemetry?.outputTokens).toBe(22);
      expect(grade.trace.telemetry?.totalTokens).toBe(133);
      expect(grade.trace.telemetry?.cacheReadTokens).toBe(9);
      expect(grade.trace.telemetry?.x2Adoption?.surgicalExactEdits).toBe(2);

      const evalGrade = commitReplayGradeToEvalGrade(grade);
      expect(evalGrade.turns).toBe(7);
      expect(evalGrade.telemetry?.inputTokens).toBe(111);
      expect(evalGrade.telemetry?.totalTokens).toBe(133);
      expect(evalGrade.telemetry?.cacheReadTokens).toBe(9);
    } finally {
      materialize.dispose();
    }
  }, 60_000);

  it("commitReplaySuiteToEvalReport aggregates non-zero token totals for A/B", async () => {
    const tel: EvalRunTelemetry = {
      inputTokens: 50,
      outputTokens: 10,
      totalTokens: 60,
      cacheReadTokens: 5,
      promptCacheHitTokens: 5,
    };
    const runner: EvalAgentRunner = {
      id: "token-suite",
      async runTask(ctx) {
        // Leave workspace unchanged (noop) but emit usage.
        return {
          taskId: ctx.task.id,
          turns: 3,
          durationMs: 2,
          toolCalls: [],
          filesWritten: [],
          telemetry: { ...tel },
        };
      },
    };
    const { report, suite } = await runMultiLangCommitReplayEval({ runner });
    expect(suite.grades).toHaveLength(8);
    expect(report.telemetryTotals?.inputTokens).toBeGreaterThan(0);
    expect(report.telemetryTotals?.outputTokens).toBeGreaterThan(0);
    expect(report.telemetryTotals?.totalTokens).toBe(
      (report.telemetryTotals?.inputTokens ?? 0) +
        (report.telemetryTotals?.outputTokens ?? 0),
    );
    expect(report.telemetryTotals?.cacheReadTokens).toBeGreaterThan(0);

    const ab = compareAbReports(report, report);
    expect(ab.headline.totalTokens.baseline).toBeGreaterThan(0);
    expect(ab.headline.avgTurns.baseline).toBeGreaterThan(1);
  }, 180_000);
});

describe("X4-B fixture catalog expansion", () => {
  it("lists 8 fixtures with 2 per language", () => {
    expect(listMultiLangCommitReplayFixtureIds()).toHaveLength(8);
    expect(MULTI_LANG_COMMIT_REPLAY_FIXTURES.map((f) => f.id).sort()).toEqual(
      [
        "go-json-escape-parser",
        "go-token-bucket",
        "python-rate-limiter",
        "python-state-machine",
        "rust-checksum",
        "rust-ttl-cache",
        "typescript-async-mutex-race",
        "typescript-invoice-total",
      ].sort(),
    );
  });
});

describe("X4-B --escalate-on-fail", () => {
  it("defaults OFF: failing primary does not set escalation telemetry", async () => {
    const suite = await runCommitReplaySuite({
      runner: createNoopRunner(),
      fixtures: [getCommitReplayFixture("typescript-invoice-total")!],
    });
    expect(suite.escalateOnFail).toBeUndefined();
    const grade = suite.grades[0]!;
    expect(grade.skipped).toBe(false);
    expect(grade.passed).toBe(false);
    expect(grade.escalation).toBeUndefined();
    const evalGrade = commitReplayGradeToEvalGrade(grade);
    expect(evalGrade.telemetry?.escalated).toBeUndefined();
  }, 60_000);

  it("when armed, records escalated=true and escalationRecovered for gold rescue", async () => {
    let attempts = 0;
    const gold = createGoldPatchRunner();
    const runner: CommitReplayAgentRunner = {
      id: "fail-then-gold",
      async runTask(ctx: CommitReplayAgentContext) {
        attempts += 1;
        if (attempts === 1) {
          // Primary: leave buggy tree (noop).
          return {
            fixtureId: ctx.fixture.id,
            durationMs: 1,
            filesWritten: [],
            notes: "primary noop",
          };
        }
        // Escalation candidates: apply gold overlay.
        return gold.runTask(ctx);
      },
    };

    const fixture = getCommitReplayFixture("typescript-invoice-total")!;
    const materialize = materializeCommitReplayFixture(fixture);
    try {
      const grade = await gradeCommitReplayTask({
        fixture,
        workspaceDir: materialize.workspaceDir,
        replayHead: materialize.replayHead,
        runner,
        escalateOnFail: true,
      });
      expect(grade.escalation?.escalated).toBe(true);
      expect(grade.escalation?.escalationRecovered).toBe(true);
      expect(grade.passed).toBe(true);
      expect(attempts).toBeGreaterThan(1);

      const evalGrade = commitReplayGradeToEvalGrade(grade);
      expect(evalGrade.telemetry?.escalated).toBe(true);
      expect(evalGrade.telemetry?.escalationRecovered).toBe(true);

      const report = buildReport({
        runnerId: "fail-then-gold",
        tasks: [
          {
            id: fixture.id,
            name: fixture.name,
            category: "bugfix",
            prompt: fixture.prompt,
            grading: { minChangedPaths: 1 },
          } satisfies EvalTaskDefinition,
        ],
        grades: [evalGrade],
      });
      expect(report.telemetryTotals?.escalatedTasks).toBe(1);
      expect(report.telemetryTotals?.escalationRecoveredTasks).toBe(1);
    } finally {
      materialize.dispose();
    }
  }, 120_000);

  it("when armed with noop, escalates but does not recover", async () => {
    const suite = await runCommitReplaySuite({
      runner: createNoopRunner(),
      fixtures: [getCommitReplayFixture("typescript-async-mutex-race")!],
      escalateOnFail: true,
    });
    expect(suite.escalateOnFail).toBe(true);
    const grade = suite.grades[0]!;
    expect(grade.escalation?.escalated).toBe(true);
    expect(grade.escalation?.escalationRecovered).toBe(false);
    expect(grade.passed).toBe(false);

    const report = commitReplaySuiteToEvalReport(suite);
    const task = report.tasks[0] as EvalGradeResult;
    expect(task.telemetry?.escalated).toBe(true);
    expect(task.telemetry?.escalationRecovered).toBe(false);
  }, 120_000);
});
