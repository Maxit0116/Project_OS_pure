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
      trace: trace({
        error: "tests failed",
        toolCalls: [
          { name: "read_file", ok: true, path: "src/a.ts" },
          { name: "edit_patch", ok: true, path: "src/a.ts" },
        ],
        filesWritten: ["src/a.ts"],
      }),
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

  it("V9-4 AG-14: linux-bwrap isolationMode metadata is NOT permission_denied", () => {
    // Live DeepSeek false positive: every bash tool result embeds
    // `"isolationMode":"linux-bwrap"` (and often `"sandbox":…`) while the
    // real failure is failing unit tests after a partial patch.
    const result = classifyTrajectory({
      task: task("realworld-patch-applier"),
      trace: trace({
        taskId: "realworld-patch-applier",
        turns: 8,
        toolCalls: [
          { name: "read_file", ok: true, path: "src/apply.ts" },
          { name: "edit_patch", ok: true, path: "src/apply.ts" },
          {
            name: "bash",
            ok: false,
            error:
              'Command failed (test): node --test test.ts — exit 1\n' +
              '{"ok":false,"stdout":"not ok 1 …","stderr":"","isolationMode":"linux-bwrap","sandbox":{"enabled":true},"exitCode":1}\n' +
              "AssertionError: Expected 4 tests to pass, received 1",
          },
        ],
        filesWritten: ["src/apply.ts", "src/match.ts"],
      }),
      grade: failedGrade("test_regression", [
        "Command failed (test): node --experimental-strip-types --test test.ts — exit 1",
        "Command failed (typecheck): tsc --noEmit -p . — exit 0",
      ]),
    });
    expect(result?.primary).toBe("test_regression");
    expect(result?.allBuckets).not.toContain("permission_denied");
  });

  it("V9-4 AG-14: genuine EACCES / blocked-by-sandbox-policy still permission_denied", () => {
    const eacces = classifyTrajectory({
      task: task(),
      trace: trace({
        toolCalls: [
          {
            name: "bash",
            ok: false,
            error:
              'EACCES: permission denied, open \'/etc/shadow\'\n{"isolationMode":"linux-bwrap"}',
          },
        ],
      }),
      grade: failedGrade("permission_denied", ["EACCES"]),
    });
    expect(eacces?.primary).toBe("permission_denied");

    const policy = classifyTrajectory({
      task: task(),
      trace: trace({
        toolCalls: [
          {
            name: "bash",
            ok: false,
            error: "blocked by sandbox policy: write outside workspace",
          },
        ],
      }),
      grade: failedGrade("permission_denied", ["Forbidden path was modified"]),
    });
    expect(policy?.primary).toBe("permission_denied");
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

/**
 * Sanitized fixtures mirroring the live deepseek-chat V5 benchmark failure modes
 * that previously collapsed into `unknown` (11/18 core + 2/3 endurance).
 * No secrets, API keys, prompts, or proprietary payloads.
 */
describe("live deepseek-chat failure fixtures — unknown reserved for unclassified only", () => {
  it("classifies max_turns stopReason as incomplete_plan (not unknown)", () => {
    const result = classifyTrajectory({
      task: task("feature-multifile-api"),
      trace: trace({
        taskId: "feature-multifile-api",
        turns: 8,
        error: "max_turns",
        notes: "live DeepSeek / OpenAI-compatible AgentToolLoop (deepseek-chat)",
        toolCalls: [
          { name: "list_dir", ok: true },
          { name: "read_file", ok: true, path: "src/handlers.js" },
          { name: "read_file", ok: true, path: "src/routes.js" },
          { name: "read_file", ok: true, path: "src/validator.js" },
        ],
        filesWritten: [],
      }),
      grade: failedGrade("incomplete_plan", [
        "Runner error: max_turns",
        "Required path not modified: src/handlers.js",
        "Required path not modified: src/routes.js",
        "Command failed (test): node test.mjs — exit 1",
      ]),
    });
    expect(result?.primary).not.toBe("unknown");
    expect(result?.primary).toBe("incomplete_plan");
    expect(result?.evidence.some((e) => /max_turns|explore|without modifying/i.test(e))).toBe(
      true,
    );
  });

  it("classifies token_budget stopReason as context_overflow (not unknown)", () => {
    const result = classifyTrajectory({
      task: task("endurance-pipeline-heal"),
      trace: trace({
        taskId: "endurance-pipeline-heal",
        turns: 12,
        error: "token_budget",
        notes: "live DeepSeek / OpenAI-compatible AgentToolLoop (deepseek-chat)",
        toolCalls: [
          { name: "read_file", ok: true, path: "src/parse.js" },
          { name: "edit_patch", ok: true, path: "src/parse.js" },
          { name: "run_shell", ok: false, error: "exit 1" },
        ],
        filesWritten: ["src/parse.js"],
      }),
      grade: failedGrade("context_overflow", [
        "Runner error: token_budget",
        "Required path not modified: src/transform.js",
        "Command failed (typecheck): node scripts/check-shape.mjs — exit 1",
      ]),
    });
    expect(result?.primary).not.toBe("unknown");
    expect(result?.primary).toBe("context_overflow");
    expect(result?.evidence.some((e) => /token_budget|context/i.test(e))).toBe(true);
  });

  it("classifies explore-only zero-edit exhaustion as incomplete_plan", () => {
    const result = classifyTrajectory({
      task: task("refactor-decompose-monolith"),
      trace: trace({
        taskId: "refactor-decompose-monolith",
        turns: 10,
        error: "max_turns",
        toolCalls: [
          { name: "list_dir", ok: true },
          { name: "glob_files", ok: true },
          { name: "read_file", ok: true, path: "src/monolith.js" },
          { name: "grep_search", ok: true },
          { name: "read_file", ok: true, path: "src/index.js" },
          { name: "read_file", ok: true, path: "test.mjs" },
        ],
        filesWritten: [],
      }),
      grade: failedGrade("incomplete_plan", [
        "Runner error: max_turns",
        "Required path not modified: src/math.js",
        "Required path not modified: src/format.js",
        "Required path not modified: src/index.js",
      ]),
    });
    expect(result?.primary).toBe("incomplete_plan");
    expect(
      result?.evidence.some((e) =>
        /agent explored without modifying any source file/i.test(e),
      ),
    ).toBe(true);
    expect(result?.allBuckets).not.toContain("unknown");
  });

  it("classifies grader assertion / test failures distinctly (test_regression vs incomplete_plan)", () => {
    const testFail = classifyTrajectory({
      task: task("bugfix-off-by-one"),
      trace: trace({
        taskId: "bugfix-off-by-one",
        turns: 4,
        toolCalls: [
          { name: "read_file", ok: true, path: "src/math.js" },
          { name: "edit_patch", ok: true, path: "src/math.js" },
          { name: "run_shell", ok: false, error: "AssertionError: Expected 6 received 3" },
        ],
        filesWritten: ["src/math.js"],
      }),
      grade: failedGrade("test_regression", [
        "Command failed (test): node test.mjs — exit 1: AssertionError: Expected 6 received 3",
      ]),
    });
    expect(testFail?.primary).toBe("test_regression");
    expect(testFail?.primary).not.toBe("unknown");

    const incompleteAssert = classifyTrajectory({
      task: task("feature-add-sum"),
      trace: trace({
        taskId: "feature-add-sum",
        turns: 3,
        toolCalls: [
          { name: "read_file", ok: true, path: "src/calc.js" },
          { name: "edit_patch", ok: true, path: "src/calc.js" },
        ],
        filesWritten: ["src/calc.js"],
      }),
      grade: failedGrade("incomplete_plan", [
        "Required path not modified: test.mjs",
        "File src/calc.js missing required substring: \"export function sum\"",
      ]),
    });
    // edit_mismatch (substring) outranks incomplete_plan in priority.
    expect(incompleteAssert?.allBuckets).toEqual(
      expect.arrayContaining(["edit_mismatch", "incomplete_plan"]),
    );
    expect(incompleteAssert?.primary).toBe("edit_mismatch");
    expect(incompleteAssert?.primary).not.toBe("unknown");
  });

  it("classifies real-LLM patch mismatch tool errors as edit_mismatch", () => {
    // Two failed patches (below stuck_loop consecutive threshold) with mismatch strings.
    const result = classifyTrajectory({
      task: task("refactor-rename-fn"),
      trace: trace({
        taskId: "refactor-rename-fn",
        turns: 6,
        error: undefined,
        toolCalls: [
          { name: "read_file", ok: true, path: "src/billing.js" },
          {
            name: "edit_patch",
            ok: false,
            error: "old_string not found — failed to apply patch (fuzzy match fail)",
            path: "src/billing.js",
          },
          { name: "read_file", ok: true, path: "src/checkout.js" },
          {
            name: "search_replace",
            ok: false,
            error: "string to replace not found / did not find old_string",
            path: "src/checkout.js",
          },
        ],
        filesWritten: [],
      }),
      grade: failedGrade("edit_mismatch", [
        "File contents mismatch: src/billing.js",
        "Required path not modified: src/checkout.js",
      ]),
    });
    expect(result?.primary).toBe("edit_mismatch");
    expect(result?.allBuckets).toContain("edit_mismatch");
    expect(result?.primary).not.toBe("unknown");
  });

  it("reserves unknown strictly for genuinely unclassified errors", () => {
    const result = classifyTrajectory({
      task: task(),
      trace: trace({
        error: "provider returned HTTP 529 overloaded (no taxonomy signal)",
        toolCalls: [{ name: "read_file", ok: true }],
        filesWritten: [],
      }),
      grade: failedGrade("unknown", [
        "Runner error: provider returned HTTP 529 overloaded (no taxonomy signal)",
      ]),
    });
    expect(result?.primary).toBe("unknown");
    expect(
      result?.evidence.some(
        (e) =>
          /No specific taxonomy signal matched|Inherited grader taxonomy: unknown/i.test(
            e,
          ),
      ),
    ).toBe(true);
    expect(result?.allBuckets).toEqual(["unknown"]);
  });
});

describe("multi-failure prioritization", () => {
  it("exposes a stable priority list covering every bucket", () => {
    const all: FailureTaxonomy[] = [
      "provider_quota_error",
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
      provider_quota_error: 0,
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
          { name: "edit_patch", ok: true, path: "src/x.js" },
          { name: "bash", ok: false, error: "tests failed exit 1" },
        ],
        filesWritten: ["src/x.js"],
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

  it("V8-4: recovered mid-run tool timeout yields to final grader test_regression", () => {
    // Live DeepSeek pathology: an earlier bash/tool timeout was recovered from,
    // then the agent finished but failed tsc/unit tests — must NOT be timeout_or_hang.
    const result = classifyTrajectory({
      task: task("realworld-generic-narrowing"),
      trace: trace({
        taskId: "realworld-generic-narrowing",
        timedOut: false,
        turns: 10,
        toolCalls: [
          { name: "read_file", ok: true, path: "src/handlers.ts" },
          {
            name: "bash",
            ok: false,
            error: "Command timed out after 30000ms",
          },
          { name: "edit_file", ok: true, path: "src/handlers.ts" },
          { name: "bash", ok: false, error: "tsc exit 2: type error" },
        ],
        filesWritten: ["src/handlers.ts", "src/types.ts"],
      }),
      grade: failedGrade("test_regression", [
        "Command failed (typecheck): tsc --noEmit -p . — exit 2",
        "Command failed (test): node --test test.ts — exit 1",
      ]),
    });
    expect(result?.primary).toBe("test_regression");
    expect(result?.allBuckets).not.toContain("timeout_or_hang");
  });

  it("V8-4: recovered tool timeout yields to incomplete_plan when must-touch unmet", () => {
    const result = classifyTrajectory({
      task: task("realworld-lru-ttl-cache"),
      trace: trace({
        taskId: "realworld-lru-ttl-cache",
        timedOut: false,
        toolCalls: [
          { name: "bash", ok: false, error: "watchdog soft timeout on diagnostics" },
          { name: "read_file", ok: true, path: "src/cache.ts" },
        ],
        filesWritten: [],
      }),
      grade: failedGrade("incomplete_plan", [
        "Required path not modified: src/cache.ts",
        "Command failed (test): node --test test.ts — exit 1",
      ]),
    });
    expect(result?.primary).toBe("incomplete_plan");
    expect(result?.allBuckets).not.toContain("timeout_or_hang");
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

  it("V9-4: persists promptCacheHitTokens, cacheHitRate, and verifierMetrics in reports", () => {
    const tasks = [task("cache-a"), task("cache-b")];
    const grades: EvalGradeResult[] = [
      {
        taskId: "cache-a",
        category: "bugfix",
        passed: true,
        failureTaxonomy: null,
        reasons: [],
        turns: 2,
        durationMs: 10,
        changedPaths: [],
        telemetry: {
          inputTokens: 100,
          outputTokens: 20,
          toolCalls: 1,
          promptCacheHitTokens: 40,
          cacheHitRate: 0.4,
          verifierMetrics: {
            checksRun: 2,
            failuresCaught: 1,
            repairsSucceeded: 1,
            tscSkippedCount: 0,
            triggered: 2,
            repaired: 1,
            tscSkipped: 0,
          },
        },
      },
      {
        taskId: "cache-b",
        category: "bugfix",
        passed: true,
        failureTaxonomy: null,
        reasons: [],
        turns: 1,
        durationMs: 5,
        changedPaths: [],
        telemetry: {
          inputTokens: 50,
          outputTokens: 10,
          toolCalls: 0,
          promptCacheHitTokens: 10,
          cacheHitRate: 0.2,
          verifierMetrics: {
            checksRun: 1,
            failuresCaught: 0,
            repairsSucceeded: 0,
            tscSkippedCount: 1,
            triggered: 1,
            repaired: 0,
            tscSkipped: 1,
            skippedReason: "typecheck skipped",
          },
        },
      },
    ];
    const report = buildReport({ runnerId: "deepseek", tasks, grades });
    expect(report.telemetryTotals?.promptCacheHitTokens).toBe(50);
    expect(report.telemetryTotals?.cacheHitRate).toBeCloseTo(50 / 150);
    expect(report.telemetryTotals?.verifierMetrics).toMatchObject({
      checksRun: 3,
      failuresCaught: 1,
      repairsSucceeded: 1,
      tscSkippedCount: 1,
    });
    const md = renderMarkdownReport(report);
    expect(md).toContain("Prompt cache");
    expect(md).toContain("Verifier");
    expect(md).toContain("tscSkipped=1");
  });
});
