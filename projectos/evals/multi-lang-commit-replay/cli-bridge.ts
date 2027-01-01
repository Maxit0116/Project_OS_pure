/**
 * X3-B / X4-B — Bridge multi-lang commit-replay into the live eval CLI.
 *
 * Adapts `EvalAgentRunner` (deepseek / deepseek-baseline / mock / …) into
 * `CommitReplayAgentRunner`, folds suite results into `EvalReport` for A/B
 * compare, and exposes offline gold/noop helpers for `--offline-verify`.
 *
 * X4-B: forwards real token/cost/x2Adoption telemetry from EvalRunTrace into
 * CommitReplay grades (fixes the "0 total tokens" A/B scorecard bug) and
 * optionally wires `--escalate-on-fail` through to the suite runner.
 */

import { applyMustNotTouchPromptConstraint } from "../prompt-constraints.js";
import { buildReport } from "../report.js";
import type {
  EvalAgentRunner,
  EvalGradeResult,
  EvalReport,
  EvalRunTelemetry,
  EvalRunTrace,
  EvalTaskDefinition,
  EvalToolCallTrace,
  FailureTaxonomy,
} from "../types.js";
import { MULTI_LANG_COMMIT_REPLAY_FIXTURES } from "./fixtures/index.js";
import {
  createGoldPatchRunner,
  createNoopRunner,
  runCommitReplaySuite,
} from "./runner.js";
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

function syntheticTask(
  fixture: CommitReplayFixtureMeta,
  promptOverride?: string,
): EvalTaskDefinition {
  const basePrompt = promptOverride ?? fixture.prompt;
  return {
    id: fixture.id,
    name: fixture.name,
    category: "bugfix",
    suites: ["multi-lang-commit-replay"],
    prompt: applyMustNotTouchPromptConstraint(
      basePrompt,
      fixture.mustNotTouchPaths,
    ),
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
 * Normalize live-runner telemetry so scorecards always see totalTokens /
 * cacheReadTokens when usage was recorded (X4-B).
 */
export function normalizeCommitReplayTelemetry(
  telemetry: EvalRunTelemetry | undefined,
): EvalRunTelemetry | undefined {
  if (!telemetry) return undefined;
  const inputTokens = telemetry.inputTokens ?? 0;
  const outputTokens = telemetry.outputTokens ?? 0;
  const promptCacheHitTokens =
    telemetry.promptCacheHitTokens ?? telemetry.cacheReadTokens ?? 0;
  const cacheReadTokens =
    telemetry.cacheReadTokens ?? telemetry.promptCacheHitTokens ?? 0;
  const totalTokens =
    telemetry.totalTokens ??
    ((telemetry.inputTokens !== undefined ||
      telemetry.outputTokens !== undefined)
      ? inputTokens + outputTokens
      : undefined);
  const out: EvalRunTelemetry = { ...telemetry };
  if (telemetry.inputTokens !== undefined) out.inputTokens = telemetry.inputTokens;
  if (telemetry.outputTokens !== undefined) {
    out.outputTokens = telemetry.outputTokens;
  }
  if (totalTokens !== undefined) out.totalTokens = totalTokens;
  if (
    telemetry.promptCacheHitTokens !== undefined ||
    telemetry.cacheReadTokens !== undefined
  ) {
    out.promptCacheHitTokens = promptCacheHitTokens;
    out.cacheReadTokens = cacheReadTokens;
    if (inputTokens > 0) {
      out.cacheHitRate = Math.min(1, promptCacheHitTokens / inputTokens);
    }
  }
  return out;
}

/**
 * Wrap a coding EvalAgentRunner so it can drive commit-replay workspaces.
 * The adapter forwards prompt + workspaceDir and maps the eval trace shape,
 * including turns / telemetry / x2Adoption (X4-B).
 */
export function adaptEvalRunnerToCommitReplay(
  runner: EvalAgentRunner,
): CommitReplayAgentRunner {
  return {
    id: runner.id,
    async runTask(ctx) {
      const started = Date.now();
      try {
        // Prefer the commit-replay prompt (includes escalation briefs) and
        // always fold mustNotTouchPaths into grading + constraint line.
        const trace = await runner.runTask({
          task: syntheticTask(ctx.fixture, ctx.prompt),
          workspaceDir: ctx.workspaceDir,
          ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
        });
        const telemetry = normalizeCommitReplayTelemetry(trace.telemetry);
        const toolCalls = summarizeCommitReplayToolCalls(trace.toolCalls);
        return {
          fixtureId: ctx.fixture.id,
          durationMs: Math.max(
            1,
            trace.durationMs || Date.now() - started,
          ),
          filesWritten: [...trace.filesWritten],
          turns: Math.max(1, trace.turns || 1),
          ...(trace.notes !== undefined ? { notes: trace.notes } : {}),
          ...(trace.error !== undefined ? { error: trace.error } : {}),
          ...(trace.timedOut !== undefined ? { timedOut: trace.timedOut } : {}),
          ...(trace.stopReason !== undefined
            ? { stopReason: trace.stopReason }
            : {}),
          ...(telemetry ? { telemetry } : {}),
          ...(toolCalls.length > 0 ? { toolCalls } : {}),
          ...(trace.bestOfN ? { bestOfN: trace.bestOfN } : {}),
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          fixtureId: ctx.fixture.id,
          durationMs: Math.max(1, Date.now() - started),
          filesWritten: [],
          turns: 1,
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

/**
 * X7-B: compact tool-call traces for multi-lang trajectories — keep name/ok
 * plus a safely truncated path/command target (no huge payloads).
 */
export function summarizeCommitReplayToolCalls(
  toolCalls: readonly EvalToolCallTrace[] | undefined,
): EvalToolCallTrace[] {
  if (!toolCalls?.length) return [];
  return toolCalls.map((call) => {
    const path =
      typeof call.path === "string" && call.path.trim()
        ? call.path.trim().slice(0, 160)
        : typeof call.args?.path === "string"
          ? String(call.args.path).slice(0, 160)
          : typeof call.args?.file_path === "string"
            ? String(call.args.file_path).slice(0, 160)
            : typeof call.args?.filePath === "string"
              ? String(call.args.filePath).slice(0, 160)
              : undefined;
    const command =
      typeof call.args?.command === "string"
        ? String(call.args.command).slice(0, 160)
        : typeof call.args?.cmd === "string"
          ? String(call.args.cmd).slice(0, 160)
          : undefined;
    const args: Record<string, unknown> = {};
    if (path) args.path = path;
    if (command) args.command = command;
    return {
      name: call.name,
      ok: call.ok,
      ...(path ? { path } : {}),
      ...(Object.keys(args).length > 0 ? { args } : {}),
      ...(call.durationMs !== undefined
        ? { durationMs: call.durationMs }
        : {}),
      ...(typeof call.outputPreview === "string"
        ? { outputPreview: call.outputPreview.slice(0, 800) }
        : {}),
      ...(typeof call.error === "string"
        ? { error: call.error.slice(0, 400) }
        : {}),
    };
  });
}

/** Build EvalRunTrace rows so `--save-trajectories` keeps multi-lang toolCalls. */
export function commitReplayGradesToEvalTraces(
  grades: readonly CommitReplayGradeResult[],
): EvalRunTrace[] {
  return grades.map((grade) => {
    const toolCalls = summarizeCommitReplayToolCalls(grade.trace.toolCalls);
    const telemetry = grade.trace.telemetry
      ? normalizeCommitReplayTelemetry(grade.trace.telemetry)
      : undefined;
    const trace: EvalRunTrace = {
      taskId: grade.fixtureId,
      turns: Math.max(1, grade.trace.turns ?? 1),
      durationMs: Math.max(
        0,
        grade.trace.durationMs + (grade.verify.durationMs || 0),
      ),
      toolCalls,
      filesWritten: [...grade.trace.filesWritten],
    };
    if (grade.trace.stopReason !== undefined) {
      trace.stopReason = grade.trace.stopReason;
    }
    if (grade.trace.error !== undefined) trace.error = grade.trace.error;
    if (grade.trace.timedOut !== undefined) {
      trace.timedOut = grade.trace.timedOut;
    }
    if (grade.trace.notes !== undefined) trace.notes = grade.trace.notes;
    if (telemetry) trace.telemetry = telemetry;
    if (grade.trace.bestOfN) trace.bestOfN = grade.trace.bestOfN;
    return trace;
  });
}

export function commitReplayGradeToEvalGrade(
  grade: CommitReplayGradeResult,
): EvalGradeResult {
  const baseTelemetry = normalizeCommitReplayTelemetry(grade.trace.telemetry);
  const escalation = grade.escalation;
  const telemetry: EvalRunTelemetry | undefined =
    baseTelemetry || escalation
      ? {
          ...(baseTelemetry ?? {}),
          ...(escalation
            ? {
                escalated: escalation.escalated,
                escalationRecovered: escalation.escalationRecovered,
                escalationsAttempted: escalation.escalationsAttempted ?? 0,
                escalationsRecovered: escalation.escalationsRecovered ?? 0,
                escalationTokens: escalation.escalationTokens ?? 0,
              }
            : {}),
        }
      : undefined;

  return {
    taskId: grade.fixtureId,
    category: "bugfix",
    // Skipped fixtures (missing toolchain) are non-failures for Pass@1.
    passed: grade.passed || grade.skipped,
    failureTaxonomy: failureTaxonomyFor(grade),
    reasons: grade.skipped
      ? [`skipped: ${grade.skipReason ?? "unavailable"}`, ...grade.reasons]
      : grade.reasons,
    turns: Math.max(1, grade.trace.turns ?? 1),
    durationMs: Math.max(
      0,
      grade.trace.durationMs + (grade.verify.durationMs || 0),
    ),
    changedPaths: [...grade.trace.filesWritten],
    stopReason:
      grade.trace.stopReason ??
      (grade.skipped
        ? "skipped"
        : grade.passed
          ? "completed"
          : grade.trace.timedOut
            ? "timeout_or_hang"
            : "error"),
    ...(telemetry ? { telemetry } : {}),
    ...(grade.trace.bestOfN ? { bestOfN: grade.trace.bestOfN } : {}),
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
  /**
   * X4-B: when true, invoke failure-escalation after primary verify fails.
   * Default false so Pass@1 A/B stays apples-to-apples.
   */
  escalateOnFail?: boolean;
}): Promise<{
  suite: CommitReplaySuiteResult;
  report: EvalReport;
}> {
  const suite = await runCommitReplaySuite({
    runner: adaptEvalRunnerToCommitReplay(input.runner),
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
    ...(input.escalateOnFail === true ? { escalateOnFail: true } : {}),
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
