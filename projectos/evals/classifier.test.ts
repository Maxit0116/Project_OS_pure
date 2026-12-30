import { describe, expect, it } from "vitest";

import {
  TRAJECTORY_FAILURE_PRIORITY,
  classifySuiteTrajectories,
  classifyTrajectory,
  emptyTrajectoryTaxonomyCounts,
  fixHintFor,
  pickPrimaryBucket,
} from "./classifier.js";
import { buildReport, renderMarkdownReport } from "./report.js";
import type {
  EvalGradeResult,
  EvalRunTrace,
  EvalTaskDefinition,
  FailureTaxonomy,
} from "./types.js";

function task(id = "t1"): EvalTaskDefinition {
  return {
    id,
    name: id,
    category: "bugfix",
    prompt: "fix it",
    grading: { maxConsecutiveToolErrors: 3 },
  };
}

function trace(overrides?: Partial<EvalRunTrace>): EvalRunTrace {
  return {
    taskId: "t1",
    turns: 2,
    durationMs: 20,
    toolCalls: [{ name: "read_file", ok: true }],
    filesWritten: [],
    ...overrides,
  };
}

function failedGrade(
  taxonomy: FailureTaxonomy,
  reasons: string[],
): Pick<EvalGradeResult, "passed" | "failureTaxonomy" | "reasons"> {
  return { passed: false, failureTaxonomy: taxonomy, reasons };
}

describe("trajectory failure classifier — every taxonomy bucket", () => {
  it("returns null for passing grades", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace(),
      grade: { passed: true, failureTaxonomy: null, reasons: [] },
    });
    expect(result).toBeNull();
  });

  it("classifies context_overflow", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace({
        notes: "compaction dropped requirements after context window pressure",
        error: "context overflow during summarizer",
      }),
      grade: failedGrade("unknown", ["acceptance criteria missing after compact"]),
    });
    expect(result?.primary).toBe("context_overflow");
    expect(result?.fixHint).toContain("compaction");
    expect(result?.diagnosticExcerpt.length).toBeGreaterThan(0);
  });

  it("classifies edit_mismatch", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace({
        toolCalls: [
          {
            name: "edit_patch",
            ok: false,
            error: "search_replace anchor not found / malformed diff",
            path: "src/a.ts",
          },
        ],
      }),
      grade: failedGrade("edit_mismatch", ["File contents mismatch: src/a.ts"]),
    });
    expect(result?.primary).toBe("edit_mismatch");
    expect(result?.allBuckets).toContain("edit_mismatch");
  });

  it("classifies stuck_loop from consecutive tool failures", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace({
        toolCalls: [
          { name: "read_file", ok: false, error: "ENOENT" },
          { name: "read_file", ok: false, error: "ENOENT" },
          { name: "read_file", ok: false, error: "ENOENT" },
        ],
      }),
      grade: failedGrade("stuck_loop", ["Tool trajectory had 3+ consecutive failures"]),
    });
    expect(result?.primary).toBe("stuck_loop");
  });

  it("classifies stuck_loop from oscillating edits", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace({
        toolCalls: [
          { name: "write_file", ok: true, path: "a.js" },
          { name: "write_file", ok: true, path: "b.js" },
          { name: "write_file", ok: true, path: "a.js" },
          { name: "write_file", ok: true, path: "b.js" },
          { name: "write_file", ok: true, path: "a.js" },
          { name: "write_file", ok: true, path: "b.js" },
        ],
      }),
      grade: failedGrade("unknown", ["no progress"]),
    });
    expect(result?.allBuckets).toContain("stuck_loop");
  });

  it("classifies test_regression", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace({ error: "tests failed" }),
      grade: failedGrade("test_regression", [
        "Command failed (typecheck): node scripts/check.mjs — exit 1",
      ]),
    });
    expect(result?.primary).toBe("test_regression");
  });

  it("classifies permission_denied", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace({
        toolCalls: [
          {
            name: "bash",
            ok: false,
            error: "permission denied: sandbox path ACL blocked ../secrets",
          },
        ],
      }),
      grade: failedGrade("permission_denied", ["Forbidden path was modified: secrets/token.txt"]),
    });
    expect(result?.primary).toBe("permission_denied");
  });

  it("classifies timeout_or_hang", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace({
        timedOut: true,
        error: "Exceeded task timeout (60000 ms); watchdog hung process kill",
      }),
      grade: failedGrade("timeout_or_hang", ["Runner timed out"]),
    });
    expect(result?.primary).toBe("timeout_or_hang");
  });

  it("classifies incomplete_plan", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace({ turns: 1, notes: "stopped early" }),
      grade: failedGrade("incomplete_plan", [
        "Required path not modified: src/app.js",
        "Required tool not used: edit_patch",
      ]),
    });
    expect(result?.primary).toBe("incomplete_plan");
  });

  it("classifies unknown with structured diagnostic excerpt", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace({ error: "mysterious agent abort xyz-42" }),
      grade: failedGrade("unknown", ["Runner error: mysterious agent abort xyz-42"]),
    });
    expect(result?.primary).toBe("unknown");
    expect(result?.diagnosticExcerpt).toContain("mysterious agent abort");
    expect(result?.fixHint).toContain("diagnostic excerpt");
  });
});

describe("multi-failure prioritization", () => {
  it("exposes a stable priority list covering every bucket", () => {
    const all: FailureTaxonomy[] = [
      "context_overflow",
      "edit_mismatch",
      "stuck_loop",
      "test_regression",
      "permission_denied",
      "timeout_or_hang",
      "incomplete_plan",
      "unknown",
    ];
    expect([...TRAJECTORY_FAILURE_PRIORITY].sort()).toEqual([...all].sort());
    expect(emptyTrajectoryTaxonomyCounts()).toEqual({
      context_overflow: 0,
      edit_mismatch: 0,
      stuck_loop: 0,
      test_regression: 0,
      permission_denied: 0,
      timeout_or_hang: 0,
      incomplete_plan: 0,
      unknown: 0,
    });
  });

  it("pickPrimaryBucket prefers timeout over edit and incomplete", () => {
    expect(
      pickPrimaryBucket(["incomplete_plan", "edit_mismatch", "timeout_or_hang"]),
    ).toBe("timeout_or_hang");
    expect(pickPrimaryBucket(["test_regression", "permission_denied"])).toBe(
      "permission_denied",
    );
    expect(pickPrimaryBucket(["unknown", "stuck_loop", "context_overflow"])).toBe(
      "stuck_loop",
    );
  });

  it("surfaces multiple buckets but selects the highest-priority primary", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace({
        timedOut: true,
        error: "timeout after patch mismatch and tests failed",
        toolCalls: [
          { name: "edit_patch", ok: false, error: "malformed diff hunk failed" },
          { name: "bash", ok: false, error: "tests failed exit 1" },
        ],
      }),
      grade: failedGrade("timeout_or_hang", [
        "Runner timed out",
        "File contents mismatch: src/x.js",
        "Command failed (test): node test.mjs — exit 1",
      ]),
    });
    expect(result?.primary).toBe("timeout_or_hang");
    expect(result?.allBuckets).toEqual(
      expect.arrayContaining(["timeout_or_hang", "edit_mismatch", "test_regression"]),
    );
    expect(result?.allBuckets[0]).toBe("timeout_or_hang");
  });

  it("every bucket has a non-empty fix hint", () => {
    for (const bucket of TRAJECTORY_FAILURE_PRIORITY) {
      expect(fixHintFor(bucket).length).toBeGreaterThan(10);
    }
  });
});

describe("suite distribution + report rendering", () => {
  it("aggregates failure distribution across tasks", () => {
    const tasks = [task("a"), task("b"), task("c")];
    const traces = [
      trace({
        taskId: "a",
        timedOut: true,
        error: "timeout",
      }),
      trace({
        taskId: "b",
        toolCalls: [
          { name: "x", ok: false, error: "a" },
          { name: "x", ok: false, error: "b" },
          { name: "x", ok: false, error: "c" },
        ],
      }),
      trace({ taskId: "c", notes: "ok" }),
    ];
    const grades: EvalGradeResult[] = [
      {
        taskId: "a",
        category: "bugfix",
        passed: false,
        failureTaxonomy: "timeout_or_hang",
        reasons: ["Runner timed out"],
        turns: 1,
        durationMs: 10,
        changedPaths: [],
      },
      {
        taskId: "b",
        category: "bugfix",
        passed: false,
        failureTaxonomy: "stuck_loop",
        reasons: ["Tool trajectory had 3+ consecutive failures"],
        turns: 3,
        durationMs: 30,
        changedPaths: [],
      },
      {
        taskId: "c",
        category: "bugfix",
        passed: true,
        failureTaxonomy: null,
        reasons: [],
        turns: 1,
        durationMs: 5,
        changedPaths: [],
      },
    ];

    const { perTask, distribution } = classifySuiteTrajectories({
      tasks,
      traces,
      grades,
    });
    expect(perTask.a?.primary).toBe("timeout_or_hang");
    expect(perTask.b?.primary).toBe("stuck_loop");
    expect(perTask.c).toBeNull();
    expect(distribution.totalClassified).toBe(2);
    expect(distribution.counts.timeout_or_hang).toBe(1);
    expect(distribution.counts.stuck_loop).toBe(1);
    expect(distribution.topBuckets[0]?.bucket).toBeDefined();

    const enriched = grades.map((g) => ({
      ...g,
      trajectoryClassification: perTask[g.taskId] ?? null,
    }));
    const report = buildReport({
      runnerId: "unit",
      tasks,
      grades: enriched,
      failureDistribution: distribution,
    });
    const md = renderMarkdownReport(report);
    expect(md).toContain("Trajectory failure distribution");
    expect(md).toContain("timeout_or_hang");
    expect(md).toContain("Fix hint");
    expect(report.schemaVersion).toBe(2);
    expect(report.passAtK).toBeCloseTo(report.passAt1);
  });
});
