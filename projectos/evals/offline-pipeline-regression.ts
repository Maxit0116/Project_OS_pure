/**
 * X11-D — Deterministic offline end-to-end eval harness pipeline regression.
 *
 * Verifies X9 + X10 invariants without any live API calls:
 * 1. Quota fail-fast (HTTP 402 → provider_quota_error / invalid_due_to_quota /
 *    immediate suite abort)
 * 2. Failure-to-regression fixtures for X9's three real failure modes
 *    (post-green rewrite, bash-write missing required file, lock timeout)
 * 3. SWE-bench adapter JSONL → EvalTaskDefinition round-trip
 * 4. 56-task suite manifest integrity (7 suites, unique ids, valid fixtures)
 *
 * Also asserts A/B JSON/MD report schemas stay identical across DeepSeek vs
 * openai-compatible runner ids when fed the same grades (schema parity).
 */

import {
  assertRegressionFixture,
  failureToRegressionFixture,
  type FailureToRegressionFixture,
} from "./failure-to-regression.js";
import {
  adaptSweBenchDocument,
  parseSweBenchRecords,
  sweBenchInstanceToEvalTask,
  type SweBenchInstanceRecord,
} from "./external-swebench-adapter.js";
import {
  PATH_C_LIVE_56_SUITE_IDS,
  PATH_C_LIVE_56_TASK_COUNT,
  validatePathCLive56Manifest,
  type PathCLive56ManifestReport,
} from "./path-c-live-56-manifest.js";
import { PROVIDER_QUOTA_TAXONOMY } from "./provider-quota.js";
import {
  buildReport,
  renderMarkdownReport,
} from "./report.js";
import { compareAbReports, renderAbCompareMarkdown } from "./ab-compare.js";
import { createMockReferenceRunner, runEvalSuite } from "./runner.js";
import { CORE_EVAL_TASKS } from "./tasks/index.js";
import type {
  EvalGradeResult,
  EvalReport,
  EvalRunTrace,
  EvalTaskDefinition,
} from "./types.js";
import {
  formatLiveProviderSummary,
  resolveLiveProviderConfig,
} from "./runners/live-provider-config.js";
import { canonicalRunnerId } from "./runners/resolve-runner.js";

export type X9FailureMode =
  | "post_green_rewrite"
  | "bash_write_missing_file"
  | "lock_timeout";

/** Canonical X9 capability failure trajectories (non-quota). */
export const X9_FAILURE_MODE_FIXTURES: Readonly<
  Record<
    X9FailureMode,
    {
      taskId: string;
      failureClass: string;
      stopReason: string;
      errorSummary: string;
      changedPaths: readonly string[];
      toolCalls: readonly {
        name: string;
        ok: boolean;
        error?: string;
      }[];
    }
  >
> = {
  post_green_rewrite: {
    taskId: "x9-post-green-rewrite",
    failureClass: "test_regression",
    stopReason: "completed",
    errorSummary:
      "post-green regression: vitest failed after previously passed verify (rewrite undid a green fix)",
    changedPaths: ["src/service.ts"],
    toolCalls: [
      { name: "edit_file", ok: true },
      { name: "bash", ok: true },
      { name: "edit_file", ok: true },
      { name: "bash", ok: false, error: "Command failed (test): vitest" },
    ],
  },
  bash_write_missing_file: {
    taskId: "x9-bash-write-missing-file",
    failureClass: "incomplete_plan",
    stopReason: "completed",
    errorSummary:
      "bash write failed: ENOENT: no such file or directory, open 'src/required-output.ts'",
    changedPaths: [],
    toolCalls: [
      {
        name: "bash",
        ok: false,
        error: "ENOENT: no such file or directory, open 'src/required-output.ts'",
      },
    ],
  },
  lock_timeout: {
    taskId: "x9-lock-timeout",
    failureClass: "timeout_or_hang",
    stopReason: "error",
    errorSummary: "keyed lock timeout: lock timed out waiting for mutex",
    changedPaths: ["src/lock.ts"],
    toolCalls: [
      {
        name: "bash",
        ok: false,
        error: "ETIMEDOUT: lock timeout acquiring keyed async lock",
      },
    ],
  },
};

export type OfflineQuotaFailFastResult = {
  ok: boolean;
  abortedDueToQuota: boolean;
  ranTaskCount: number;
  invalidDueToQuotaCount: number;
  passAt1: number;
  primaryTaxonomy: string | null;
  report: EvalReport;
};

/**
 * Inject HTTP 402 on the second of three core tasks and assert X10-D fail-fast.
 */
export async function runOfflineQuotaFailFastPipeline(): Promise<OfflineQuotaFailFastResult> {
  const tasks = CORE_EVAL_TASKS.slice(0, 3);
  let ran = 0;
  const mock = createMockReferenceRunner();
  const runner = {
    id: "offline-quota-inject",
    async runTask(
      ctx: Parameters<typeof mock.runTask>[0],
    ): Promise<EvalRunTrace> {
      ran += 1;
      if (ctx.task.id === tasks[1]!.id) {
        return {
          taskId: ctx.task.id,
          turns: 0,
          durationMs: 1,
          toolCalls: [],
          filesWritten: [],
          stopReason: "error",
          error:
            "OpenAI-compatible request failed (HTTP 402): Insufficient Balance",
        };
      }
      return mock.runTask(ctx);
    },
  };

  const { report, grades, abortedDueToQuota } = await runEvalSuite({
    runner,
    tasks,
    concurrency: 1,
  });

  const ok =
    abortedDueToQuota === true &&
    ran === 2 &&
    report.invalidDueToQuotaCount === 2 &&
    report.abortedDueToQuota === true &&
    grades[1]?.failureTaxonomy === PROVIDER_QUOTA_TAXONOMY &&
    grades[1]?.invalidDueToQuota === true &&
    typeof report.passAt1 === "number";

  return {
    ok,
    abortedDueToQuota: Boolean(abortedDueToQuota),
    ranTaskCount: ran,
    invalidDueToQuotaCount: report.invalidDueToQuotaCount ?? 0,
    passAt1: report.passAt1,
    primaryTaxonomy: grades[1]?.failureTaxonomy ?? null,
    report,
  };
}

export type OfflineFailureToRegressionResult = {
  ok: boolean;
  fixtures: Readonly<Record<X9FailureMode, FailureToRegressionFixture>>;
  violations: readonly string[];
};

/**
 * Generate failure-to-regression fixtures for X9's three real failure modes
 * and assert they are accepted (non-quota) with the expected assertion kinds.
 */
export function runOfflineX9FailureToRegressionPipeline(): OfflineFailureToRegressionResult {
  const fixtures = {
    post_green_rewrite: failureToRegressionFixture({
      ...X9_FAILURE_MODE_FIXTURES.post_green_rewrite,
      passed: false,
    }),
    bash_write_missing_file: failureToRegressionFixture({
      ...X9_FAILURE_MODE_FIXTURES.bash_write_missing_file,
      passed: false,
    }),
    lock_timeout: failureToRegressionFixture({
      ...X9_FAILURE_MODE_FIXTURES.lock_timeout,
      passed: false,
    }),
  } as const;

  const violations: string[] = [];
  const expectKind: Record<X9FailureMode, string> = {
    post_green_rewrite: "must_remain_green_after_pass",
    bash_write_missing_file: "must_not_exit_nonzero_on_missing_path",
    lock_timeout: "must_not_timeout_on_lock",
  };

  for (const mode of Object.keys(fixtures) as X9FailureMode[]) {
    const fixture = fixtures[mode];
    if (fixture.refusedAsQuota) {
      violations.push(`${mode}: refused as quota (expected capability fixture)`);
      continue;
    }
    if (fixture.assertions.length === 0) {
      violations.push(`${mode}: no assertions generated`);
      continue;
    }
    const kind = fixture.assertions[0]?.kind;
    if (kind !== expectKind[mode]) {
      violations.push(
        `${mode}: expected kind ${expectKind[mode]}, got ${kind ?? "(none)"}`,
      );
    }
    const green = assertRegressionFixture(fixture, {
      passed: true,
      failureClass: null,
      diagnostic: "ok",
    });
    if (!green.ok) {
      violations.push(
        `${mode}: green observation should satisfy fixture: ${green.violations.join("; ")}`,
      );
    }
  }

  // Quota trajectories must still be refused.
  const quota = failureToRegressionFixture({
    taskId: "quota-should-refuse",
    passed: false,
    failureClass: "incomplete_plan",
    errorSummary: "HTTP 402 Insufficient Balance",
  });
  if (!quota.refusedAsQuota) {
    violations.push("quota trajectory was not refused by failure-to-regression");
  }

  return { ok: violations.length === 0, fixtures, violations };
}

export type OfflineSweBenchRoundTripResult = {
  ok: boolean;
  instanceCount: number;
  taskCount: number;
  taskIds: readonly string[];
  diagnostics: readonly string[];
  violations: readonly string[];
};

const SAMPLE_SWEBENCH_JSONL = [
  {
    instance_id: "acme__pager-1",
    repo: "acme/pager",
    base_commit: "abc111",
    problem_statement: "Fix off-by-one in cursor pagination.",
    test_patch: "diff --git a/t.py b/t.py\n",
    FAIL_TO_PASS: '["tests/test_page.py::test_cursor"]',
    PASS_TO_PASS: ["tests/test_page.py::test_smoke"],
  },
  {
    instance_id: "acme__lock-2",
    repo: "acme/lock",
    base_commit: "def222",
    problem_statement: "Handle lock timeout cleanly.",
    FAIL_TO_PASS: ["tests/test_lock.py::test_timeout"],
    PASS_TO_PASS: [],
  },
] as const;

/**
 * SWE-bench JSONL → EvalTaskDefinition round-trip (parse + adapt + schema).
 */
export function runOfflineSweBenchRoundTripPipeline(
  rawJsonl?: string,
): OfflineSweBenchRoundTripResult {
  const raw =
    rawJsonl ??
    SAMPLE_SWEBENCH_JSONL.map((row) => JSON.stringify(row)).join("\n");
  const violations: string[] = [];
  const parsed = parseSweBenchRecords(raw);
  if (parsed.diagnostics.length > 0) {
    violations.push(`parse diagnostics: ${parsed.diagnostics.join("; ")}`);
  }
  const adapted = adaptSweBenchDocument(raw, { includeTestCommandHints: true });
  if (adapted.tasks.length !== parsed.instances.length) {
    violations.push(
      `task/instance count mismatch: tasks=${adapted.tasks.length} instances=${parsed.instances.length}`,
    );
  }
  for (const task of adapted.tasks) {
    if (!task.id.startsWith("swebench:")) {
      violations.push(`task id missing swebench: prefix: ${task.id}`);
    }
    if (!task.prompt || task.prompt.trim().length === 0) {
      violations.push(`empty prompt for ${task.id}`);
    }
    if (!task.grading || typeof task.grading !== "object") {
      violations.push(`missing grading for ${task.id}`);
    }
    // Round-trip via single-instance converter must preserve id.
    const instance = adapted.instances.find(
      (row) => `swebench:${row.instance_id}` === task.id,
    );
    if (!instance) {
      violations.push(`no instance for task ${task.id}`);
      continue;
    }
    const again = sweBenchInstanceToEvalTask(instance as SweBenchInstanceRecord);
    if (again.id !== task.id) {
      violations.push(`round-trip id drift: ${task.id} → ${again.id}`);
    }
  }

  return {
    ok: violations.length === 0 && adapted.tasks.length >= 2,
    instanceCount: adapted.instances.length,
    taskCount: adapted.tasks.length,
    taskIds: adapted.tasks.map((t) => t.id),
    diagnostics: adapted.diagnostics,
    violations,
  };
}

export type OfflineProviderSchemaParityResult = {
  ok: boolean;
  deepseekRunnerId: string;
  openaiCompatibleRunnerId: string;
  schemaVersionsMatch: boolean;
  abSchemaVersion: number;
  violations: readonly string[];
};

/**
 * Prove DeepSeek vs openai-compatible produce identical EvalReport /
 * A/B JSON+MD schemas when given the same graded outcomes (no live calls).
 */
export function runOfflineProviderReportSchemaParity(): OfflineProviderSchemaParityResult {
  const violations: string[] = [];
  const deepseekId = canonicalRunnerId("deepseek");
  const openaiId = canonicalRunnerId("openai-compatible");
  if (deepseekId === openaiId) {
    violations.push(
      `openai-compatible must not collapse to runnerId "${deepseekId}"`,
    );
  }

  const tasks = CORE_EVAL_TASKS.slice(0, 2);
  const grades: EvalGradeResult[] = tasks.map((task, index) => ({
    taskId: task.id,
    category: task.category,
    passed: index === 0,
    failureTaxonomy: index === 0 ? null : "incomplete_plan",
    reasons: index === 0 ? [] : ["synthetic offline failure"],
    turns: 2 + index,
    durationMs: 10 + index,
    changedPaths: index === 0 ? ["src/a.ts"] : [],
    telemetry: {
      inputTokens: 100 + index,
      outputTokens: 50 + index,
      cacheReadInputTokens: index,
    },
  }));

  const deepseekReport = buildReport({
    runnerId: deepseekId,
    tasks,
    grades,
  });
  const openaiReport = buildReport({
    runnerId: openaiId,
    tasks,
    grades,
  });

  const schemaVersionsMatch =
    deepseekReport.schemaVersion === openaiReport.schemaVersion;
  if (!schemaVersionsMatch) {
    violations.push(
      `schemaVersion mismatch: deepseek=${deepseekReport.schemaVersion} openai=${openaiReport.schemaVersion}`,
    );
  }

  // Shared scorecard fields (aside from runnerId) must match.
  const sharedKeys: Array<keyof EvalReport> = [
    "schemaVersion",
    "passed",
    "failed",
    "passAt1",
    "passAtK",
    "passAtKValue",
  ];
  for (const key of sharedKeys) {
    if (deepseekReport[key] !== openaiReport[key]) {
      violations.push(
        `report.${String(key)} differs across providers: ${String(deepseekReport[key])} vs ${String(openaiReport[key])}`,
      );
    }
  }

  const ab = compareAbReports(deepseekReport, openaiReport);
  if (ab.schemaVersion !== 1) {
    violations.push(`A/B schemaVersion expected 1, got ${ab.schemaVersion}`);
  }
  const abMd = renderAbCompareMarkdown(ab);
  const deepseekMd = renderMarkdownReport(deepseekReport);
  const openaiMd = renderMarkdownReport(openaiReport);
  if (!abMd.includes(deepseekId) || !abMd.includes(openaiId)) {
    violations.push("A/B markdown missing distinct runner ids");
  }
  if (!deepseekMd.includes("Pass@1") || !openaiMd.includes("Pass@1")) {
    violations.push("Markdown reports missing Pass@1 heading signal");
  }

  // Live provider config summaries must never embed secret-shaped values.
  const liveDeepseek = resolveLiveProviderConfig({
    kind: "deepseek",
    env: { DEEPSEEK_API_KEY: "sk-secret-should-not-leak" } as NodeJS.ProcessEnv,
  });
  const summary = formatLiveProviderSummary(liveDeepseek);
  if (summary.includes("sk-secret") || summary.includes(liveDeepseek.apiKey ?? "___")) {
    violations.push("live provider summary leaked API key material");
  }

  return {
    ok: violations.length === 0,
    deepseekRunnerId: deepseekId,
    openaiCompatibleRunnerId: openaiId,
    schemaVersionsMatch,
    abSchemaVersion: ab.schemaVersion,
    violations,
  };
}

export type OfflinePipelineRegressionReport = {
  ok: boolean;
  quotaFailFast: OfflineQuotaFailFastResult;
  failureToRegression: OfflineFailureToRegressionResult;
  sweBenchRoundTrip: OfflineSweBenchRoundTripResult;
  pathCLive56: PathCLive56ManifestReport;
  providerSchemaParity: OfflineProviderSchemaParityResult;
};

/**
 * Run the full X11-D offline pipeline regression suite.
 */
export async function runOfflinePipelineRegression(): Promise<OfflinePipelineRegressionReport> {
  const quotaFailFast = await runOfflineQuotaFailFastPipeline();
  const failureToRegression = runOfflineX9FailureToRegressionPipeline();
  const sweBenchRoundTrip = runOfflineSweBenchRoundTripPipeline();
  const pathCLive56 = validatePathCLive56Manifest();
  const providerSchemaParity = runOfflineProviderReportSchemaParity();

  return {
    ok:
      quotaFailFast.ok &&
      failureToRegression.ok &&
      sweBenchRoundTrip.ok &&
      pathCLive56.ok &&
      providerSchemaParity.ok,
    quotaFailFast,
    failureToRegression,
    sweBenchRoundTrip,
    pathCLive56,
    providerSchemaParity,
  };
}

export {
  PATH_C_LIVE_56_SUITE_IDS,
  PATH_C_LIVE_56_TASK_COUNT,
  validatePathCLive56Manifest,
};

// Keep EvalTaskDefinition import used for documentation / future helpers.
export type { EvalTaskDefinition };
