/**
 * X3-B — x2Adoption persistence/aggregation + multi-lang CLI wiring tests.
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

import type { AgentToolLoopResult } from "../../services/agent-tool-loop/index.js";
import { createX2AdoptionCounters } from "../../services/agent-tool-loop/x2-adoption.js";
import type { CodingTrajectoryRecord } from "../../services/harness/trajectory-store.js";
import {
  compareAbReports,
  renderAbCompareMarkdown,
  x2AdoptionTotalsOf,
} from "../ab-compare.js";
import {
  mineFailurePatterns,
} from "../failure-miner.js";
import {
  adaptEvalRunnerToCommitReplay,
  commitReplaySuiteToEvalReport,
  createNoopRunner,
  listMultiLangCommitReplayFixtureIds,
  MULTI_LANG_COMMIT_REPLAY_SUITE_ID,
  runCommitReplaySuite,
  runMultiLangCommitReplayEval,
} from "../multi-lang-commit-replay/index.js";
import { runOfflineVerify } from "../offline-verify.js";
import { buildReport, renderMarkdownReport } from "../report.js";
import {
  EVAL_SUITE_IDS,
  filterCodingTasksBySuite,
  normalizeSuiteId,
  suiteIncludesCodingTasks,
  suiteIncludesMultiLangCommitReplay,
} from "../suites.js";
import {
  telemetryFromToolLoopResult,
} from "../telemetry.js";
import {
  evalTaskToCodingTrajectory,
  saveEvalReportTrajectories,
} from "../trajectory-persist.js";
import type {
  EvalAgentRunner,
  EvalReport,
  EvalTaskReport,
} from "../types.js";
import {
  formatX2AdoptionTelemetryLine,
  hasX2AdoptionTotals,
  mergeX2AdoptionTelemetry,
  normalizeX2AdoptionTelemetry,
} from "../x2-adoption-telemetry.js";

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

function stubReport(
  runnerId: string,
  tasks: readonly EvalTaskReport[],
): EvalReport {
  const defs = tasks.map((t) => ({
    id: t.taskId,
    name: t.name,
    category: t.category,
    prompt: t.prompt,
    grading: {},
  }));
  return buildReport({
    runnerId,
    tasks: defs,
    grades: tasks.map((t) => ({
      taskId: t.taskId,
      category: t.category,
      passed: t.passed,
      failureTaxonomy: t.failureTaxonomy,
      reasons: t.reasons,
      turns: t.turns,
      durationMs: t.durationMs,
      changedPaths: t.changedPaths,
      ...(t.telemetry ? { telemetry: t.telemetry } : {}),
      ...(t.stopReason !== undefined ? { stopReason: t.stopReason } : {}),
    })),
    generatedAt: "2026-12-31T00:00:00.000Z",
  });
}

function stubLoopResult(
  x2?: ReturnType<typeof createX2AdoptionCounters>,
): AgentToolLoopResult {
  return {
    status: "completed",
    stopReason: "completed",
    turns: [],
    messages: [],
    fileDiffs: [],
    usage: {
      inputTokens: 100,
      outputTokens: 50,
      toolCalls: 2,
      cacheReadInputTokens: 10,
    },
    events: [],
    ...(x2 ? { x2Adoption: { ...x2 } } : {}),
  } as unknown as AgentToolLoopResult;
}

describe("X3-B x2Adoption telemetry helpers", () => {
  it("normalizes partial payloads and merges BoN runs", () => {
    const a = normalizeX2AdoptionTelemetry({
      surgicalExactEdits: 2,
      surgicalFuzzyEdits: 1,
      cachePrefixStable: true,
      repoBootstrapInjected: true,
      repoBootstrapTokens: 40,
    });
    const b = normalizeX2AdoptionTelemetry({
      surgicalExactEdits: 1,
      outputCompressions: 3,
      cachePrefixStable: false,
      repoBootstrapInjected: false,
      repoBootstrapTokens: 10,
    });
    expect(a?.surgicalExactEdits).toBe(2);
    expect(a?.surgicalAnchorEdits).toBe(0);
    const merged = mergeX2AdoptionTelemetry(a, b);
    expect(merged?.surgicalExactEdits).toBe(3);
    expect(merged?.outputCompressions).toBe(3);
    expect(merged?.cachePrefixStable).toBe(false);
    expect(merged?.repoBootstrapInjected).toBe(true);
    expect(merged?.repoBootstrapTokens).toBe(50);
    expect(normalizeX2AdoptionTelemetry(undefined)).toBeUndefined();
    expect(normalizeX2AdoptionTelemetry("nope")).toBeUndefined();
  });

  it("telemetryFromToolLoopResult persists x2Adoption when present", () => {
    const counters = createX2AdoptionCounters();
    counters.surgicalExactEdits = 4;
    counters.surgicalFuzzyEdits = 2;
    counters.surgicalAnchorEdits = 1;
    counters.syntaxCheckRejections = 3;
    counters.outputCompressions = 5;
    counters.repoBootstrapInjected = true;
    counters.repoBootstrapTokens = 120;
    counters.cachePrefixStable = true;

    const withX2 = telemetryFromToolLoopResult(stubLoopResult(counters));
    expect(withX2.x2Adoption?.surgicalExactEdits).toBe(4);
    expect(withX2.x2Adoption?.surgicalFuzzyEdits).toBe(2);
    expect(withX2.x2Adoption?.repoBootstrapTokens).toBe(120);

    const without = telemetryFromToolLoopResult(stubLoopResult());
    expect(without.x2Adoption).toBeUndefined();
  });
});

describe("X3-B report + A/B aggregation", () => {
  it("aggregates suite totals and renders Markdown (compat when absent)", () => {
    const withAdoption = stubReport("deepseek", [
      stubTask({
        taskId: "t1",
        passed: true,
        telemetry: {
          inputTokens: 10,
          outputTokens: 5,
          x2Adoption: {
            surgicalExactEdits: 2,
            surgicalFuzzyEdits: 1,
            surgicalAnchorEdits: 0,
            syntaxCheckRejections: 1,
            outputCompressions: 2,
            cachePrefixStable: true,
            steeringInjections: 0,
            turnCheckpoints: 1,
            repoBootstrapInjected: true,
            repoBootstrapTokens: 80,
            budgetCompactSignals: 0,
            budgetPauseSignals: 0,
          },
        },
      }),
      stubTask({
        taskId: "t2",
        passed: false,
        telemetry: {
          inputTokens: 20,
          outputTokens: 8,
          x2Adoption: {
            surgicalExactEdits: 1,
            surgicalFuzzyEdits: 0,
            surgicalAnchorEdits: 1,
            syntaxCheckRejections: 0,
            outputCompressions: 1,
            cachePrefixStable: false,
            steeringInjections: 1,
            turnCheckpoints: 0,
            repoBootstrapInjected: false,
            repoBootstrapTokens: 0,
            budgetCompactSignals: 1,
            budgetPauseSignals: 0,
          },
        },
      }),
    ]);

    expect(withAdoption.telemetryTotals?.x2Adoption?.surgicalExactEdits).toBe(3);
    expect(withAdoption.telemetryTotals?.x2Adoption?.surgicalFuzzyEdits).toBe(1);
    expect(withAdoption.telemetryTotals?.x2Adoption?.surgicalAnchorEdits).toBe(1);
    expect(withAdoption.telemetryTotals?.x2Adoption?.syntaxCheckRejections).toBe(1);
    expect(withAdoption.telemetryTotals?.x2Adoption?.outputCompressions).toBe(3);
    expect(withAdoption.telemetryTotals?.x2Adoption?.cachePrefixStableCount).toBe(1);
    expect(withAdoption.telemetryTotals?.x2Adoption?.repoBootstrapInjectedCount).toBe(1);
    expect(withAdoption.telemetryTotals?.x2Adoption?.tasksWithX2Adoption).toBe(2);

    const md = renderMarkdownReport(withAdoption);
    expect(md).toContain("X2 adoption");
    expect(md).toContain("surgicalExact=3");
    expect(md).toContain("cachePrefixStable=50.0%");
    expect(md).toContain("repoBootstrapInjected=50.0%");

    const legacy = stubReport("deepseek-baseline", [
      stubTask({
        taskId: "t1",
        passed: true,
        telemetry: { inputTokens: 5, outputTokens: 2 },
      }),
    ]);
    expect(legacy.telemetryTotals?.x2Adoption).toBeUndefined();
    expect(renderMarkdownReport(legacy)).not.toContain("X2 adoption");
    expect(hasX2AdoptionTotals(x2AdoptionTotalsOf(legacy))).toBe(false);
  });

  it("surfaces X2 adoption sums/rates in A/B Markdown scorecard", () => {
    const baseline = stubReport("deepseek-baseline", [
      stubTask({
        taskId: "shared",
        passed: false,
        telemetry: {
          inputTokens: 10,
          outputTokens: 4,
          x2Adoption: {
            surgicalExactEdits: 0,
            surgicalFuzzyEdits: 0,
            surgicalAnchorEdits: 0,
            syntaxCheckRejections: 0,
            outputCompressions: 0,
            cachePrefixStable: true,
            steeringInjections: 0,
            turnCheckpoints: 0,
            repoBootstrapInjected: false,
            repoBootstrapTokens: 0,
            budgetCompactSignals: 0,
            budgetPauseSignals: 0,
          },
        },
      }),
    ]);
    const candidate = stubReport("deepseek", [
      stubTask({
        taskId: "shared",
        passed: true,
        telemetry: {
          inputTokens: 12,
          outputTokens: 5,
          x2Adoption: {
            surgicalExactEdits: 5,
            surgicalFuzzyEdits: 2,
            surgicalAnchorEdits: 1,
            syntaxCheckRejections: 2,
            outputCompressions: 4,
            cachePrefixStable: true,
            steeringInjections: 0,
            turnCheckpoints: 1,
            repoBootstrapInjected: true,
            repoBootstrapTokens: 90,
            budgetCompactSignals: 0,
            budgetPauseSignals: 0,
          },
        },
      }),
    ]);

    const ab = compareAbReports(baseline, candidate);
    expect(ab.headline.x2Adoption.candidate.surgicalExactEdits).toBe(5);
    expect(ab.headline.x2Adoption.candidate.outputCompressions).toBe(4);
    const md = renderAbCompareMarkdown(ab);
    expect(md).toContain("## X2 adoption telemetry");
    expect(md).toContain("surgicalExactEdits");
    expect(md).toContain("cachePrefixStable rate");
    expect(md).toContain("repoBootstrapInjected rate");
    expect(md).toContain("repoBootstrapTokens avg");
    expect(md).toMatch(/surgicalExactEdits \| 0 \| 5 \| \+5/);
  });
});

describe("X3-B trajectory persist + failure-miner", () => {
  it("writes x2Adoption into JSONL and mines aggregates (legacy-safe)", () => {
    const dir = tempDir("pos-x3b-traj-");
    const report = stubReport("deepseek", [
      stubTask({
        taskId: "persist-me",
        passed: false,
        telemetry: {
          inputTokens: 30,
          outputTokens: 10,
          x2Adoption: {
            surgicalExactEdits: 3,
            surgicalFuzzyEdits: 1,
            surgicalAnchorEdits: 2,
            syntaxCheckRejections: 4,
            outputCompressions: 6,
            cachePrefixStable: true,
            steeringInjections: 0,
            turnCheckpoints: 2,
            repoBootstrapInjected: true,
            repoBootstrapTokens: 55,
            budgetCompactSignals: 0,
            budgetPauseSignals: 1,
          },
        },
      }),
    ]);

    const record = evalTaskToCodingTrajectory({
      report,
      task: report.tasks[0]!,
      suite: "core",
      index: 0,
    });
    expect(record.x2Adoption?.surgicalExactEdits).toBe(3);
    expect(record.verifierSummary).toMatch(/x2Adoption/);

    const saved = saveEvalReportTrajectories({
      dir,
      report,
      suite: "core",
    });
    expect(saved.saved).toBe(1);

    const jsonl = readFileSync(join(dir, "trajectories.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as CodingTrajectoryRecord & {
        x2Adoption?: { surgicalExactEdits: number };
      });
    expect(jsonl).toHaveLength(1);
    expect(jsonl[0]?.x2Adoption?.surgicalExactEdits).toBe(3);

    const mined = mineFailurePatterns(dir);
    expect(mined.x2Adoption.surgicalExactEdits).toBe(3);
    expect(mined.x2Adoption.surgicalFuzzyEdits).toBe(1);
    expect(mined.x2Adoption.surgicalAnchorEdits).toBe(2);
    expect(mined.x2Adoption.syntaxCheckRejections).toBe(4);
    expect(mined.x2Adoption.outputCompressions).toBe(6);
    expect(mined.x2Adoption.cachePrefixStableRate).toBe(1);
    expect(mined.x2Adoption.repoBootstrapInjectedRate).toBe(1);
    expect(mined.x2Adoption.repoBootstrapTokensAvg).toBe(55);
    expect(mined.markdown).toContain("X2 adoption");

    // Legacy trajectory without x2Adoption stays zero / non-crashing.
    const legacyDir = tempDir("pos-x3b-legacy-");
    mkdirSync(legacyDir, { recursive: true });
    const legacy: CodingTrajectoryRecord = {
      trajectoryId: "legacy-1",
      timestamp: "2026-12-30T00:00:00.000Z",
      taskId: "old",
      suite: "core",
      runner: "mock",
      model: "unknown",
      passed: false,
      stopReason: "max_turns",
      turns: 2,
      durationMs: 10,
      tokens: {
        input: 1,
        output: 1,
        cachedInput: 0,
        subagentTokens: 0,
        effectiveTokens: 1,
      },
      toolCalls: [],
      changedPaths: [],
      failureClass: "incomplete_plan",
    };
    writeFileSync(
      join(legacyDir, "trajectories.jsonl"),
      `${JSON.stringify(legacy)}\n`,
      "utf8",
    );
    const legacyMined = mineFailurePatterns(legacyDir);
    expect(legacyMined.x2Adoption.tasksWithX2Adoption).toBe(0);
    expect(legacyMined.x2Adoption.surgicalExactEdits).toBe(0);
    expect(formatX2AdoptionTelemetryLine(legacyMined.x2Adoption)).toContain(
      "_(none)_",
    );
  });
});

describe("X3-B multi-lang-commit-replay CLI wiring", () => {
  it("registers suite id without disturbing coding-task suites", () => {
    expect(EVAL_SUITE_IDS).toContain("multi-lang-commit-replay");
    expect(normalizeSuiteId("MULTI-LANG-COMMIT-REPLAY")).toBe(
      "multi-lang-commit-replay",
    );
    expect(suiteIncludesMultiLangCommitReplay("multi-lang-commit-replay")).toBe(
      true,
    );
    expect(suiteIncludesMultiLangCommitReplay("all")).toBe(true);
    expect(suiteIncludesMultiLangCommitReplay("core")).toBe(false);
    expect(suiteIncludesCodingTasks("multi-lang-commit-replay")).toBe(false);
    expect(suiteIncludesCodingTasks("tier3-engineering")).toBe(true);
    expect(suiteIncludesCodingTasks("hard-engineering")).toBe(true);
    expect(suiteIncludesCodingTasks("large-repo")).toBe(true);
    // Existing coding suites unchanged.
    expect(filterCodingTasksBySuite("tier3-engineering").length).toBe(12);
    expect(filterCodingTasksBySuite("hard-engineering").length).toBe(6);
    expect(filterCodingTasksBySuite("large-repo").length).toBe(6);
    expect(filterCodingTasksBySuite("multi-lang-commit-replay")).toEqual([]);
    expect(listMultiLangCommitReplayFixtureIds()).toHaveLength(8);
    expect(MULTI_LANG_COMMIT_REPLAY_SUITE_ID).toBe("multi-lang-commit-replay");
  });

  it("adapts EvalAgentRunner and folds suite results into EvalReport", async () => {
    const adapted = adaptEvalRunnerToCommitReplay({
      id: "eval-noop",
      async runTask(ctx) {
        return {
          taskId: ctx.task.id,
          turns: 1,
          durationMs: 1,
          toolCalls: [],
          filesWritten: [],
          notes: "left unchanged",
        };
      },
    } satisfies EvalAgentRunner);
    expect(adapted.id).toBe("eval-noop");

    const noopSuite = await runCommitReplaySuite({
      runner: createNoopRunner(),
    });
    const noopReport = commitReplaySuiteToEvalReport(noopSuite);
    expect(noopReport.runnerId).toBe("noop");
    expect(noopReport.total).toBe(8);
    const availableFailed = noopSuite.grades.filter(
      (g) => !g.skipped && !g.passed,
    );
    expect(availableFailed.length).toBeGreaterThan(0);

    const live = await runMultiLangCommitReplayEval({
      runner: {
        id: "mock-noop-eval",
        async runTask(ctx) {
          return {
            taskId: ctx.task.id,
            turns: 1,
            durationMs: 1,
            toolCalls: [],
            filesWritten: [],
            notes: "left unchanged",
          };
        },
      },
    });
    expect(live.report.runnerId).toBe("mock-noop-eval");
    expect(live.suite.grades).toHaveLength(8);
  }, 180_000);

  it("offline-verify includes multi-lang commit-replay check", () => {
    const report = runOfflineVerify({
      fixtureSampleIds: ["bugfix-typo-constant"],
      platform: "darwin",
      bwrapAvailable: false,
    });
    expect(report.ok).toBe(true);
    const multi = report.checks.find((c) => c.id === "multi-lang-commit-replay");
    expect(multi?.passed, multi?.detail).toBe(true);
    expect(multi?.detail).toMatch(/catalog=8/);
    const schema = report.checks.find((c) => c.id === "suites-schema");
    expect(schema?.passed, schema?.detail).toBe(true);
  }, 300_000);
});
