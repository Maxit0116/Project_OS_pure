import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  applyExpectedOverlay,
  buildReport,
  compareReports,
  createMockReferenceRunner,
  diffChangedPaths,
  EVAL_TASKS,
  expectedDirFor,
  fixtureDirFor,
  getEvalTask,
  gradeTask,
  listEvalTaskIds,
  listFilesRecursive,
  materializeFixture,
  renderMarkdownReport,
  runEvalSuite,
  writeReports,
  writeWorkspaceFile,
} from "./index.js";
import type { EvalGradeResult, EvalReport, EvalRunTrace, EvalTaskDefinition } from "./types.js";

const disposers: Array<() => void> = [];

afterEach(() => {
  while (disposers.length > 0) {
    disposers.pop()?.();
  }
});

function trackMaterialize(fixtureId: string): string {
  const { workspaceDir, dispose } = materializeFixture(fixtureId);
  disposers.push(dispose);
  return workspaceDir;
}

describe("eval catalog", () => {
  it("exposes exactly 16 tasks across 6 categories", () => {
    expect(EVAL_TASKS).toHaveLength(16);
    expect(listEvalTaskIds()).toHaveLength(16);
    const categories = new Set(EVAL_TASKS.map((t) => t.category));
    expect(categories).toEqual(
      new Set(["bugfix", "feature", "refactor", "self_heal", "multi_turn", "tool_use"]),
    );
    expect(EVAL_TASKS.filter((t) => t.category === "bugfix")).toHaveLength(4);
    expect(EVAL_TASKS.filter((t) => t.category === "feature")).toHaveLength(3);
    expect(EVAL_TASKS.filter((t) => t.category === "refactor")).toHaveLength(3);
    expect(EVAL_TASKS.filter((t) => t.category === "self_heal")).toHaveLength(2);
    expect(EVAL_TASKS.filter((t) => t.category === "multi_turn")).toHaveLength(2);
    expect(EVAL_TASKS.filter((t) => t.category === "tool_use")).toHaveLength(2);
  });

  it("has fixtures and expected overlays for every task", () => {
    for (const task of EVAL_TASKS) {
      const fixtureId = task.fixtureId ?? task.id;
      const expectedId = task.expectedId ?? task.id;
      expect(listFilesRecursive(fixtureDirFor(fixtureId)).length).toBeGreaterThan(0);
      expect(listFilesRecursive(expectedDirFor(expectedId)).length).toBeGreaterThan(0);
      expect(() => getEvalTask(task.id)).not.toThrow();
    }
  });
});

describe("fixture isolation", () => {
  it("materializes an isolated copy that does not mutate the source fixture", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const fixtureId = task.fixtureId ?? task.id;
    const before = readFileSync(join(fixtureDirFor(fixtureId), "src/greet.js"), "utf8");
    const workspaceDir = trackMaterialize(fixtureId);
    writeWorkspaceFile(workspaceDir, "src/greet.js", "export const GREETING = 'mutated';\n");
    const afterSource = readFileSync(join(fixtureDirFor(fixtureId), "src/greet.js"), "utf8");
    expect(afterSource).toBe(before);
    expect(diffChangedPaths(workspaceDir, fixtureId)).toContain("src/greet.js");
  });

  it("applyExpectedOverlay writes oracle files into the workspace", () => {
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    const written = applyExpectedOverlay(workspaceDir, "bugfix-typo-constant");
    expect(written).toContain("src/greet.js");
    expect(readFileSync(join(workspaceDir, "src/greet.js"), "utf8")).toContain("GREETING");
  });
});

describe("grader", () => {
  const baseTrace = (overrides?: Partial<EvalRunTrace>): EvalRunTrace => ({
    taskId: "bugfix-typo-constant",
    turns: 1,
    durationMs: 5,
    toolCalls: [{ name: "write_file", ok: true, path: "src/greet.js" }],
    filesWritten: ["src/greet.js"],
    ...overrides,
  });

  it("passes when expected overlay satisfies assertions and tests", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    applyExpectedOverlay(workspaceDir, "bugfix-typo-constant");
    const grade = gradeTask({ task, workspaceDir, trace: baseTrace() });
    expect(grade.passed).toBe(true);
    expect(grade.failureTaxonomy).toBeNull();
  });

  it("classifies patch_mismatch when file content is wrong", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    // Touch the required path (content differs from fixture) but keep the typo.
    writeWorkspaceFile(
      workspaceDir,
      "src/greet.js",
      'export const GREETNG = "hello"; // still broken\nexport function greet(name) {\n  return `${GREETNG}, ${name}`;\n}\n',
    );
    const grade = gradeTask({ task, workspaceDir, trace: baseTrace() });
    expect(grade.passed).toBe(false);
    expect(grade.failureTaxonomy).toBe("patch_mismatch");
  });

  it("classifies context_missing when required path is untouched", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    // Fix content via a different unused path only — greet.js stays broken.
    writeWorkspaceFile(workspaceDir, "src/other.js", "export const KEEP = false;\n");
    const grade = gradeTask({
      task,
      workspaceDir,
      trace: baseTrace({ filesWritten: ["src/other.js"] }),
    });
    expect(grade.passed).toBe(false);
    expect(["context_missing", "patch_mismatch", "scope_violation", "test_failed"]).toContain(
      grade.failureTaxonomy,
    );
    expect(grade.reasons.some((r) => r.includes("Required path not modified"))).toBe(true);
  });

  it("classifies scope_violation when forbidden path changes", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    applyExpectedOverlay(workspaceDir, "bugfix-typo-constant");
    writeWorkspaceFile(workspaceDir, "src/other.js", "export const KEEP = false;\n");
    const grade = gradeTask({ task, workspaceDir, trace: baseTrace() });
    expect(grade.passed).toBe(false);
    expect(grade.failureTaxonomy).toBe("scope_violation");
  });

  it("classifies test_failed when command kind is test", () => {
    const task: EvalTaskDefinition = {
      id: "tmp-test-fail",
      name: "tmp",
      category: "bugfix",
      prompt: "x",
      fixtureId: "bugfix-typo-constant",
      grading: {
        commands: [{ command: "node", args: ["test.mjs"], kind: "test" }],
      },
    };
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    const grade = gradeTask({
      task,
      workspaceDir,
      trace: baseTrace({ taskId: "tmp-test-fail" }),
    });
    expect(grade.passed).toBe(false);
    expect(grade.failureTaxonomy).toBe("test_failed");
  });

  it("classifies typecheck_failed when command kind is typecheck", () => {
    const task: EvalTaskDefinition = {
      id: "tmp-typecheck-fail",
      name: "tmp",
      category: "self_heal",
      prompt: "x",
      fixtureId: "heal-type-mismatch",
      grading: {
        commands: [
          {
            command: "node",
            args: ["scripts/check-shape.mjs"],
            kind: "typecheck",
          },
        ],
      },
    };
    const workspaceDir = trackMaterialize("heal-type-mismatch");
    // Fixture ships a broken shape; do not apply the expected overlay.
    const grade = gradeTask({
      task,
      workspaceDir,
      trace: baseTrace({ taskId: "tmp-typecheck-fail" }),
    });
    expect(grade.passed).toBe(false);
    expect(grade.failureTaxonomy).toBe("typecheck_failed");
    expect(grade.reasons.some((r) => r.includes("typecheck"))).toBe(true);
  });

  it("classifies tool_error_loop and timeout", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    applyExpectedOverlay(workspaceDir, "bugfix-typo-constant");
    const loop = gradeTask({
      task,
      workspaceDir,
      trace: baseTrace({
        toolCalls: [
          { name: "read_file", ok: false, error: "a" },
          { name: "read_file", ok: false, error: "b" },
          { name: "read_file", ok: false, error: "c" },
        ],
      }),
    });
    expect(loop.failureTaxonomy).toBe("tool_error_loop");

    const timed = gradeTask({
      task,
      workspaceDir,
      trace: baseTrace({ timedOut: true, error: "timeout" }),
    });
    expect(timed.failureTaxonomy).toBe("timeout");
  });
});

describe("mock-reference runner + suite", () => {
  it("passes the full 16-task suite with mock-reference", async () => {
    const { report, grades } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: EVAL_TASKS,
    });
    expect(grades).toHaveLength(16);
    expect(report.passed).toBe(16);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
    expect(report.runnerId).toBe("mock-reference");
  }, 60_000);

  it("sabotaged mock runner fails grading", async () => {
    const { report } = await runEvalSuite({
      runner: createMockReferenceRunner({ id: "mock-sabotage", sabotage: true }),
      tasks: [getEvalTask("bugfix-typo-constant")],
    });
    expect(report.passed).toBe(0);
    expect(report.tasks[0]?.passed).toBe(false);
  });
});

describe("reports + compareReports gating", () => {
  function grade(
    taskId: string,
    passed: boolean,
    taxonomy: EvalGradeResult["failureTaxonomy"] = null,
  ): EvalGradeResult {
    return {
      taskId,
      category: "bugfix",
      passed,
      failureTaxonomy: taxonomy,
      reasons: passed ? [] : ["fail"],
      turns: passed ? 1 : 3,
      durationMs: passed ? 10 : 40,
      changedPaths: [],
    };
  }

  function reportFrom(
    runnerId: string,
    grades: EvalGradeResult[],
  ): EvalReport {
    const tasks: EvalTaskDefinition[] = grades.map((g) => ({
      id: g.taskId,
      name: g.taskId,
      category: "bugfix",
      prompt: "p",
      grading: {},
    }));
    return buildReport({ runnerId, tasks, grades });
  }

  it("writes JSON and Markdown reports", () => {
    const out = join(tmpdir(), `projectos-eval-report-${Date.now()}`);
    mkdirSync(out, { recursive: true });
    disposers.push(() => rmSync(out, { recursive: true, force: true }));
    const report = reportFrom("mock-reference", [
      grade("a", true),
      grade("b", false, "test_failed"),
    ]);
    const { jsonPath, mdPath } = writeReports(out, report);
    const json = JSON.parse(readFileSync(jsonPath, "utf8")) as EvalReport;
    expect(json.passAt1).toBe(0.5);
    const md = readFileSync(mdPath, "utf8");
    expect(md).toContain("Pass@1");
    expect(md).toContain("test_failed");
    expect(renderMarkdownReport(report)).toContain("`a`");
  });

  it("detects regressions, improvements, deltas, and gate failure", () => {
    const baseline = reportFrom("baseline", [
      { ...grade("keep-pass", true), turns: 1, durationMs: 10 },
      { ...grade("will-regress", true), turns: 1, durationMs: 10 },
      { ...grade("will-improve", false, "patch_mismatch"), turns: 2, durationMs: 20 },
    ]);
    const candidate = reportFrom("candidate", [
      { ...grade("keep-pass", true), turns: 1, durationMs: 10 },
      { ...grade("will-regress", false, "test_failed"), turns: 5, durationMs: 80 },
      { ...grade("will-improve", true), turns: 2, durationMs: 20 },
    ]);
    const comparison = compareReports(baseline, candidate);
    expect(comparison.regressions).toEqual(["will-regress"]);
    expect(comparison.improvements).toEqual(["will-improve"]);
    expect(comparison.passAt1Delta).toBeCloseTo(0);
    expect(comparison.gatePass).toBe(false);
    expect(comparison.gateReasons[0]).toContain("will-regress");
    expect(comparison.topFailureTaxonomy[0]?.taxonomy).toBe("test_failed");
    expect(comparison.turnCountDelta).toBeCloseTo((8 / 3) - (4 / 3));
    expect(comparison.durationDeltaMs).toBeCloseTo((110 / 3) - (40 / 3));
  });

  it("passes the gate when there are no regressions", () => {
    const baseline = reportFrom("baseline", [
      grade("a", true),
      grade("b", false, "other"),
    ]);
    const candidate = reportFrom("candidate", [
      grade("a", true),
      grade("b", true),
    ]);
    const comparison = compareReports(baseline, candidate);
    expect(comparison.gatePass).toBe(true);
    expect(comparison.passAt1Delta).toBeCloseTo(0.5);
    expect(comparison.improvements).toEqual(["b"]);
    expect(comparison.regressions).toEqual([]);
  });
});
