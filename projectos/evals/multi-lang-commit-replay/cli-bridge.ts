/**
 * X3-B — Bridge multi-lang commit-replay into the live eval CLI.
 *
 * Adapts `EvalAgentRunner` (deepseek / deepseek-baseline / mock / …) into
 * `CommitReplayAgentRunner`, folds suite results into `EvalReport` for A/B
 * compare, and exposes offline gold/noop helpers for `--offline-verify`.
 */

import { buildReport } from "../report.js";
import type {
  EvalAgentRunner,
  EvalGradeResult,
  EvalReport,
  EvalTaskDefinition,
  FailureTaxonomy,
} from "../types.js";
import {
  createGoldPatchRunner,
  createNoopRunner,
  MULTI_LANG_COMMIT_REPLAY_FIXTURES,
  runCommitReplaySuite,
} from "./index.js";
import type {
  CommitReplayAgentRunner,
  CommitReplayFixtureMeta,
  CommitReplayGradeResult,
  CommitReplaySuiteResult,
} from "./types.js";

export const MULTI_LANG_COMMIT_REPLAY_SUITE_ID = "multi-lang-commit-replay" as const;

export function listMultiLangCommitReplayFixtureIds(): string[] {
  return MULTI_LANG_COMMIT_REPLAY_FIXTURES.map((fixture) => fixture.id);
}

function syntheticTask(fixture: CommitReplayFixtureMeta): EvalTaskDefinition {
  return {
    id: fixture.id,
    name: fixture.name,
    category: "bugfix",
    suites: ["multi-lang-commit-replay"],
    prompt: fixture.prompt,
    grading: {
      // Commit-replay grades via language verify commands, not file asserts.
      minChangedPaths: 1,
      ...(fixture.mustNotTouchPaths
        ? { mustNotTouchPaths: fixture.mustNotTouchPaths }
        : {}),
    },
  };
}

/**
 * Wrap a coding EvalAgentRunner so it can drive commit-replay workspaces.
 * The adapter forwards prompt + workspaceDir and maps the eval trace shape.
 */
export function adaptEvalRunnerToCommitReplay(
  runner: EvalAgentRunner,
): CommitReplayAgentRunner {
  return {
    id: runner.id,
    async runTask(ctx) {
      const started = Date.now();
      try {
        const trace = await runner.runTask({
          task: syntheticTask(ctx.fixture),
          workspaceDir: ctx.workspaceDir,
          ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
        });
        return {
          fixtureId: ctx.fixture.id,
          durationMs: Math.max(
            1,
            trace.durationMs || Date.now() - started,
          ),
          filesWritten: [...trace.filesWritten],
          ...(trace.notes !== undefined ? { notes: trace.notes } : {}),
          ...(trace.error !== undefined ? { error: trace.error } : {}),
          ...(trace.timedOut !== undefined ? { timedOut: trace.timedOut } : {}),
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          fixtureId: ctx.fixture.id,
          durationMs: Math.max(1, Date.now() - started),
          filesWritten: [],
          error: message,
        };
      }
    },
  };
}

function failureTaxonomyFor(
  grade: CommitReplayGradeResult,
): FailureTaxonomy | null {
  if (grade.passed || grade.skipped) return null;
  if (grade.trace.timedOut) return "timeout_or_hang";
  if (grade.reasons.some((r) => /mustNotTouchPaths/i.test(r))) {
    return "edit_mismatch";
  }
  if (grade.reasons.some((r) => /verification failed/i.test(r))) {
    return "test_regression";
  }
  if (grade.trace.error) return "incomplete_plan";
  return "unknown";
}

export function commitReplayGradeToEvalGrade(
  grade: CommitReplayGradeResult,
): EvalGradeResult {
  return {
    taskId: grade.fixtureId,
    category: "bugfix",
    // Skipped fixtures (missing toolchain) are non-failures for Pass@1.
    passed: grade.passed || grade.skipped,
    failureTaxonomy: failureTaxonomyFor(grade),
    reasons: grade.skipped
      ? [`skipped: ${grade.skipReason ?? "unavailable"}`, ...grade.reasons]
      : grade.reasons,
    turns: 1,
    durationMs: Math.max(
      0,
      grade.trace.durationMs + (grade.verify.durationMs || 0),
    ),
    changedPaths: [...grade.trace.filesWritten],
    stopReason: grade.skipped
      ? "skipped"
      : grade.passed
        ? "completed"
        : grade.trace.timedOut
          ? "timeout_or_hang"
          : "error",
  };
}

export function commitReplayGradeToTask(
  grade: CommitReplayGradeResult,
): EvalTaskDefinition {
  const fixture =
    MULTI_LANG_COMMIT_REPLAY_FIXTURES.find((f) => f.id === grade.fixtureId) ??
    ({
      id: grade.fixtureId,
      name: grade.fixtureId,
      language: grade.language,
      prompt: `[multi-lang-commit-replay] ${grade.fixtureId}`,
      requiredBinaries: [],
      verify: { command: "true" },
      testPathGlobs: [],
    } satisfies CommitReplayFixtureMeta);
  return syntheticTask(fixture);
}

export function commitReplaySuiteToEvalReport(
  suite: CommitReplaySuiteResult,
  opts?: { generatedAt?: string },
): EvalReport {
  const grades = suite.grades.map(commitReplayGradeToEvalGrade);
  const tasks = suite.grades.map(commitReplayGradeToTask);
  return buildReport({
    runnerId: suite.runnerId,
    tasks,
    grades,
    ...(opts?.generatedAt !== undefined
      ? { generatedAt: opts.generatedAt }
      : {}),
  });
}

export async function runMultiLangCommitReplayEval(input: {
  /** Live eval runner (deepseek / baseline / mock / …) or a native commit-replay runner. */
  runner: EvalAgentRunner;
  signal?: AbortSignal;
}): Promise<{
  suite: CommitReplaySuiteResult;
  report: EvalReport;
}> {
  const suite = await runCommitReplaySuite({
    runner: adaptEvalRunnerToCommitReplay(input.runner),
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
  });
  return {
    suite,
    report: commitReplaySuiteToEvalReport(suite),
  };
}

/** Offline oracle: gold patch must pass every available fixture. */
export async function runMultiLangOfflineGoldVerify(): Promise<{
  ok: boolean;
  suite: CommitReplaySuiteResult;
  detail: string;
}> {
  const suite = await runCommitReplaySuite({ runner: createGoldPatchRunner() });
  const available = suite.grades.filter((g) => !g.skipped);
  const failed = available.filter((g) => !g.passed);
  const ok = failed.length === 0 && available.length > 0;
  return {
    ok,
    suite,
    detail: ok
      ? `gold-patch passed ${available.length}/${suite.grades.length} available fixtures` +
        (suite.skipped > 0 ? ` (${suite.skipped} skipped)` : "")
      : available.length === 0
        ? `no fixtures available (all ${suite.skipped} skipped — missing toolchains?)`
        : `gold-patch failed ${failed.map((g) => g.fixtureId).join(", ")}`,
  };
}

/** Offline baseline: noop must not pass available fixtures. */
export async function runMultiLangOfflineNoopVerify(): Promise<{
  ok: boolean;
  suite: CommitReplaySuiteResult;
  detail: string;
}> {
  const suite = await runCommitReplaySuite({ runner: createNoopRunner() });
  const available = suite.grades.filter((g) => !g.skipped);
  const wronglyPassed = available.filter((g) => g.passed);
  const ok = wronglyPassed.length === 0 && available.length > 0;
  return {
    ok,
    suite,
    detail: ok
      ? `noop correctly failed ${available.length} available fixtures` +
        (suite.skipped > 0 ? ` (${suite.skipped} skipped)` : "")
      : available.length === 0
        ? `no fixtures available (all ${suite.skipped} skipped — missing toolchains?)`
        : `noop unexpectedly passed ${wronglyPassed.map((g) => g.fixtureId).join(", ")}`,
  };
}
