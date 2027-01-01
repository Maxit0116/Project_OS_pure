/**
 * X10-D — provider quota fail-fast, failure-to-regression fixtures,
 * edge-case probes, and SWE-bench adapter coverage.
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

import type { CodingTrajectoryRecord } from "../../services/harness/trajectory-store.js";
import {
  classifyTrajectory,
  createMockReferenceRunner,
  detectProviderQuotaError,
  failureToRegressionFixture,
  assertRegressionFixture,
  gradeTask,
  isProviderQuotaErrorText,
  mineFailurePatterns,
  parseSweBenchRecords,
  adaptSweBenchDocument,
  sweBenchInstanceToEvalTask,
  runEdgeCaseProbes,
  builtInEdgeCaseProbes,
  encodePaginationCursor,
  decodePaginationCursor,
  probeChunkBoundaries,
  renderMarkdownReport,
  buildReport,
  runEvalSuite,
  CORE_EVAL_TASKS,
  PROVIDER_QUOTA_TAXONOMY,
} from "../index.js";
import { resolveMinedFailureClass } from "../failure-miner.js";
import type { EvalRunTrace } from "../types.js";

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

describe("X10-D provider quota detection", () => {
  it("matches HTTP 402 / Insufficient Balance / HTTP 401 / quota exhausted", () => {
    expect(
      isProviderQuotaErrorText(
        "OpenAI-compatible request failed (HTTP 402): Insufficient Balance",
      ),
    ).toBe(true);
    expect(isProviderQuotaErrorText("HTTP 401 Unauthorized")).toBe(true);
    expect(isProviderQuotaErrorText("quota exhausted for this API key")).toBe(
      true,
    );
    expect(isProviderQuotaErrorText("Command failed (test): vitest")).toBe(
      false,
    );
    expect(
      detectProviderQuotaError({
        error: "Provider error: Insufficient Balance",
      }).matched,
    ).toBe(true);
  });

  it("classifies 402 as provider_quota_error (not incomplete_plan / test_regression)", () => {
    const task = CORE_EVAL_TASKS[0]!;
    const trace: EvalRunTrace = {
      taskId: task.id,
      turns: 0,
      durationMs: 10,
      toolCalls: [],
      filesWritten: [],
      stopReason: "error",
      error:
        "OpenAI-compatible request failed (HTTP 402): {\"error\":{\"message\":\"Insufficient Balance\"}}",
    };
    // Grade against a throwaway empty dir — runner error short-circuits taxonomy.
    const grade = gradeTask({
      task: { ...task, grading: {} },
      workspaceDir: tempDir("quota-grade-"),
      trace,
    });
    expect(grade.failureTaxonomy).toBe(PROVIDER_QUOTA_TAXONOMY);
    expect(grade.invalidDueToQuota).toBe(true);

    const classified = classifyTrajectory({
      task: { ...task, grading: {} },
      trace,
      grade,
    });
    expect(classified?.primary).toBe(PROVIDER_QUOTA_TAXONOMY);
    expect(classified?.evidence.some((e) => /invalid_due_to_quota/i.test(e))).toBe(
      true,
    );
  });
});

describe("X10-D suite fail-fast on provider quota", () => {
  it("aborts remaining tasks and excludes quota from Pass@1", async () => {
    const tasks = CORE_EVAL_TASKS.slice(0, 3);
    let ran = 0;
    const mock = createMockReferenceRunner();
    const runner = {
      id: "quota-inject",
      async runTask(ctx: Parameters<typeof mock.runTask>[0]): Promise<EvalRunTrace> {
        ran += 1;
        if (ctx.task.id === tasks[1]!.id) {
          return {
            taskId: ctx.task.id,
            turns: 0,
            durationMs: 1,
            toolCalls: [],
            filesWritten: [],
            stopReason: "error",
            error: "HTTP 402 Insufficient Balance",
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

    expect(abortedDueToQuota).toBe(true);
    expect(report.abortedDueToQuota).toBe(true);
    expect(ran).toBe(2); // fail-fast: never ran the third task
    expect(grades).toHaveLength(3);
    expect(grades[1]?.failureTaxonomy).toBe(PROVIDER_QUOTA_TAXONOMY);
    expect(grades[1]?.invalidDueToQuota).toBe(true);
    expect(grades[2]?.failureTaxonomy).toBe(PROVIDER_QUOTA_TAXONOMY);
    expect(grades[2]?.invalidDueToQuota).toBe(true);
    expect(grades[2]?.reasons.some((r) => /fail-fast/i.test(r))).toBe(true);

    // First task passed via mock overlay; two quota-invalid → Pass@1 = 1/1.
    expect(report.passed).toBe(1);
    expect(report.invalidDueToQuotaCount).toBe(2);
    expect(report.passAt1).toBe(1);
    expect(report.failureTaxonomyCounts.provider_quota_error).toBe(2);

    const md = renderMarkdownReport(report);
    expect(md).toContain("invalid_due_to_quota");
    expect(md).toContain("provider_quota_error");
    expect(md).toContain("abortedDueToQuota");
  });

  it("buildReport excludes invalid_due_to_quota from Pass@1 denominator", () => {
    const tasks = CORE_EVAL_TASKS.slice(0, 2);
    const grades = [
      {
        taskId: tasks[0]!.id,
        category: tasks[0]!.category,
        passed: true,
        failureTaxonomy: null,
        reasons: [],
        turns: 1,
        durationMs: 1,
        changedPaths: [],
      },
      {
        taskId: tasks[1]!.id,
        category: tasks[1]!.category,
        passed: false,
        failureTaxonomy: PROVIDER_QUOTA_TAXONOMY,
        reasons: ["HTTP 402 Insufficient Balance"],
        turns: 0,
        durationMs: 1,
        changedPaths: [],
        invalidDueToQuota: true,
      },
    ] as const;
    const report = buildReport({
      runnerId: "t",
      tasks,
      grades: [...grades],
    });
    expect(report.invalidDueToQuotaCount).toBe(1);
    expect(report.passAt1).toBe(1); // 1/1 scored
  });
});
describe("X10-D failure miner quota reclassification", () => {
  it("reclassifies mislabeled 402 trajectories as provider_quota_error", () => {
    const dir = tempDir("x10d-miner-");
    mkdirSync(dir, { recursive: true });
    const rows: CodingTrajectoryRecord[] = [
      {
        trajectoryId: "q1",
        timestamp: "2026-12-31T00:00:00.000Z",
        taskId: "task-a",
        suite: "core",
        runner: "deepseek",
        model: "deepseek-chat",
        passed: false,
        // Legacy misclassification from X9:
        failureClass: "incomplete_plan",
        stopReason: "error",
        turns: 0,
        durationMs: 10,
        tokens: {
          input: 0,
          output: 0,
          cachedInput: 0,
          subagentTokens: 0,
          effectiveTokens: 0,
        },
        toolCalls: [],
        changedPaths: [],
        errorSummary:
          "OpenAI-compatible request failed (HTTP 402): Insufficient Balance",
      },
      {
        trajectoryId: "c1",
        timestamp: "2026-12-31T00:00:01.000Z",
        taskId: "task-b",
        suite: "core",
        runner: "deepseek",
        model: "deepseek-chat",
        passed: false,
        failureClass: "test_regression",
        stopReason: "completed",
        turns: 4,
        durationMs: 100,
        tokens: {
          input: 10,
          output: 5,
          cachedInput: 0,
          subagentTokens: 0,
          effectiveTokens: 10,
        },
        toolCalls: [],
        changedPaths: ["src/a.ts"],
        errorSummary: "Command failed (test): vitest",
      },
    ];
    writeFileSync(
      join(dir, "trajectories.jsonl"),
      `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`,
      "utf8",
    );

    expect(resolveMinedFailureClass(rows[0]!)).toBe(PROVIDER_QUOTA_TAXONOMY);
    expect(resolveMinedFailureClass(rows[1]!)).toBe("test_regression");

    const report = mineFailurePatterns(dir);
    expect(report.invalidDueToQuotaCount).toBe(1);
    expect(report.invalidDueToQuotaTaskIds).toEqual(["task-a"]);
    expect(
      report.clusters.some((c) => c.failureClass === PROVIDER_QUOTA_TAXONOMY),
    ).toBe(true);
    expect(report.markdown).toContain("invalid_due_to_quota");
    expect(report.markdown).toContain("provider_quota_error");
  });
});

describe("X10-D failure-to-regression fixture guard", () => {
  it("converts non-quota failures into offline regression assertions", () => {
    const fixture = failureToRegressionFixture({
      taskId: "realworld-post-green",
      passed: false,
      failureClass: "test_regression",
      stopReason: "completed",
      errorSummary:
        "post-green regression: vitest failed after previously passed verify",
      changedPaths: ["src/service.ts"],
      toolCalls: [
        { name: "edit_file", ok: true },
        { name: "bash", ok: false, error: "ENOENT: no such file" },
      ],
    });
    expect(fixture.refusedAsQuota).toBe(false);
    expect(fixture.assertions.length).toBe(1);
    expect(fixture.assertions[0]?.kind).toMatch(
      /must_remain_green_after_pass|must_not_exit_nonzero_on_missing_path/,
    );
    expect(fixture.snapshot.failingToolPattern).toBe("bash");

    const green = assertRegressionFixture(fixture, {
      passed: true,
      failureClass: null,
      diagnostic: "ok",
    });
    expect(green.ok).toBe(true);

    const stillBroken = assertRegressionFixture(fixture, {
      passed: false,
      failureClass: "test_regression",
      diagnostic: "post-green regression again",
    });
    expect(stillBroken.ok).toBe(false);
  });

  it("refuses to turn quota failures into capability fixtures", () => {
    const fixture = failureToRegressionFixture({
      taskId: "quota-task",
      passed: false,
      failureClass: "incomplete_plan",
      errorSummary: "HTTP 402 Insufficient Balance",
    });
    expect(fixture.refusedAsQuota).toBe(true);
    expect(fixture.assertions).toEqual([]);
    expect(
      assertRegressionFixture(fixture, { passed: false }).ok,
    ).toBe(false);
  });
});

describe("X10-D edge-case probe harness", () => {
  it("runs built-in pagination / lock / chunk probes", async () => {
    const report = await runEdgeCaseProbes(builtInEdgeCaseProbes());
    expect(report.total).toBeGreaterThanOrEqual(4);
    expect(report.failed).toBe(0);
    expect(report.passed).toBe(report.total);

    const cursor = decodePaginationCursor(
      encodePaginationCursor({ offset: 0, limit: 5, token: "t" }),
    );
    expect(cursor).toEqual({ offset: 0, limit: 5, token: "t" });

    const chunk = probeChunkBoundaries(new Uint8Array([1, 2, 3, 4, 5]), 2);
    expect(chunk.ok).toBe(true);
    expect(chunk.chunks).toBe(3);
  });
});

describe("X10-D SWE-bench adapter", () => {
  const sampleJsonl = [
    JSON.stringify({
      instance_id: "repo__name-1",
      repo: "owner/repo",
      base_commit: "abc123",
      problem_statement: "Fix the off-by-one in pagination.",
      test_patch: "diff --git a/t.py b/t.py\n",
      FAIL_TO_PASS: '["tests/test_page.py::test_cursor"]',
      PASS_TO_PASS: ["tests/test_page.py::test_smoke"],
    }),
    JSON.stringify({
      instance_id: "repo__name-2",
      repo: "owner/repo",
      base_commit: "def456",
      problem_statement: "Handle lock timeout cleanly.",
      FAIL_TO_PASS: ["tests/test_lock.py::test_timeout"],
      PASS_TO_PASS: [],
    }),
  ].join("\n");

  it("parses SWE-bench JSONL records offline", () => {
    const { instances, diagnostics } = parseSweBenchRecords(sampleJsonl);
    expect(diagnostics).toEqual([]);
    expect(instances).toHaveLength(2);
    expect(instances[0]?.instance_id).toBe("repo__name-1");
  });

  it("converts records into EvalTaskDefinition schema", () => {
    const { tasks, diagnostics } = adaptSweBenchDocument(sampleJsonl, {
      includeTestCommandHints: true,
    });
    expect(diagnostics).toEqual([]);
    expect(tasks).toHaveLength(2);
    expect(tasks[0]?.id).toBe("swebench:repo__name-1");
    expect(tasks[0]?.prompt).toContain("FAIL_TO_PASS");
    expect(tasks[0]?.prompt).toContain("tests/test_page.py::test_cursor");
    expect(tasks[0]?.grading.minChangedPaths).toBe(1);
    expect(tasks[0]?.grading.commands?.[0]?.kind).toBe("other");

    const single = sweBenchInstanceToEvalTask({
      instance_id: "solo",
      repo: "a/b",
      base_commit: "0",
      problem_statement: "hi",
      FAIL_TO_PASS: "test_a,test_b",
    });
    expect(single.id).toBe("swebench:solo");
    expect(single.prompt).toContain("test_a");
  });

  it("skips invalid rows without throwing", () => {
    const raw = [
      JSON.stringify({ instance_id: "ok", repo: "r", base_commit: "c", problem_statement: "p" }),
      JSON.stringify({ instance_id: "missing-fields" }),
      "{not json",
    ].join("\n");
    const { instances, diagnostics } = parseSweBenchRecords(raw);
    expect(instances).toHaveLength(1);
    expect(diagnostics.length).toBeGreaterThanOrEqual(2);
  });
});

describe("X10-D mock suite still greens", () => {
  it("mock-reference runner still passes a tiny suite", async () => {
    const tasks = CORE_EVAL_TASKS.slice(0, 2);
    const { report } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks,
    });
    expect(report.passed).toBe(2);
    expect(report.abortedDueToQuota).toBeUndefined();
  });
});
