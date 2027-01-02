import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  applyExpectedOverlay,
  buildReport,
  compareReports,
  CORE_EVAL_TASKS,
  createAgentToolLoopEvalRunner,
  createCliRuntimeEvalRunner,
  createEvalRunnerByAlias,
  createMockReferenceRunner,
  diffChangedPaths,
  effectiveMaxTurns,
  ENDURANCE_EVAL_TASKS,
  EVAL_TASKS,
  expectedDirFor,
  filterCodingTasksBySuite,
  fixtureDirFor,
  getEvalTask,
  gradeTask,
  listEvalTaskIds,
  listFilesRecursive,
  listStressScenarioIds,
  materializeFixture,
  normalizeRunnerAlias,
  normalizeSuiteId,
  LARGE_REPO_EVAL_TASKS,
  REAL_REPO_REPLAY_EVAL_TASKS,
  REALWORLD_EVAL_TASKS,
  RUNTIME_FULLSTACK_EVAL_TASKS,
  HARD_ENGINEERING_EVAL_TASKS,
  TIER3_ENGINEERING_EVAL_TASKS,
  X5B_HARD_REGRESSION_EVAL_TASKS,
  SELF_REPO_EVAL_TASKS,
  renderMarkdownReport,
  runEvalSuite,
  runStressSuite,
  STRESS_SCENARIOS,
  writeReports,
  writeWorkspaceFile,
} from "./index.js";
import type {
  EvalGradeResult,
  EvalReport,
  EvalRunTrace,
  EvalTaskDefinition,
} from "./types.js";
import type {
  RuntimeAdapter,
  RuntimeProbeResult,
  RuntimeRunInput,
  RuntimeRunResult,
} from "../services/harness/runtime-adapters/index.js";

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
  it("keeps the core suite at exactly 22 tasks across 6 categories", () => {
    expect(CORE_EVAL_TASKS).toHaveLength(22);
    expect(filterCodingTasksBySuite("core")).toHaveLength(22);
    const categories = new Set(CORE_EVAL_TASKS.map((t) => t.category));
    expect(categories).toEqual(
      new Set(["bugfix", "feature", "refactor", "self_heal", "multi_turn", "tool_use"]),
    );
    expect(CORE_EVAL_TASKS.filter((t) => t.category === "bugfix")).toHaveLength(4);
    expect(CORE_EVAL_TASKS.filter((t) => t.category === "feature")).toHaveLength(5);
    expect(CORE_EVAL_TASKS.filter((t) => t.category === "refactor")).toHaveLength(4);
    expect(CORE_EVAL_TASKS.filter((t) => t.category === "self_heal")).toHaveLength(2);
    expect(CORE_EVAL_TASKS.filter((t) => t.category === "multi_turn")).toHaveLength(4);
    expect(CORE_EVAL_TASKS.filter((t) => t.category === "tool_use")).toHaveLength(3);
  });

  it("adds AG-13 endurance coding tasks outside the default CI suite", () => {
    expect(ENDURANCE_EVAL_TASKS).toHaveLength(3);
    expect(filterCodingTasksBySuite("endurance")).toHaveLength(3);
    expect(listEvalTaskIds()).toContain("endurance-service-rename");
    expect(normalizeSuiteId("STRESS")).toBe("stress");
    expect(STRESS_SCENARIOS).toHaveLength(5);
    expect(listStressScenarioIds()).toEqual([
      "stress-long-horizon-30step",
      "stress-checkpoint-midrun-abort",
      "stress-stuck-loop-breaker",
      "stress-hung-subprocess-watchdog",
      "stress-parallel-worktree-isolation",
    ]);
  });

  it("adds V8-4 realworld TypeScript commit-replay suite (16 tasks)", () => {
    expect(REALWORLD_EVAL_TASKS).toHaveLength(16);
    expect(filterCodingTasksBySuite("realworld")).toHaveLength(16);
    expect(normalizeSuiteId("REALWORLD")).toBe("realworld");
    expect(EVAL_TASKS.length).toBe(
      CORE_EVAL_TASKS.length +
        ENDURANCE_EVAL_TASKS.length +
        REALWORLD_EVAL_TASKS.length +
        SELF_REPO_EVAL_TASKS.length +
        LARGE_REPO_EVAL_TASKS.length +
        REAL_REPO_REPLAY_EVAL_TASKS.length +
        RUNTIME_FULLSTACK_EVAL_TASKS.length +
        HARD_ENGINEERING_EVAL_TASKS.length +
        TIER3_ENGINEERING_EVAL_TASKS.length +
        X5B_HARD_REGRESSION_EVAL_TASKS.length +
        // X7-B: 4 new hard-runtime fixtures (x5b four already counted above)
        4 +
        // X8-C: 8 hard-architecture-refactor fixtures
        8 +
        // X9-C: 8 hard-polyglot-and-spec-contract fixtures
        8,
    );
    for (const task of REALWORLD_EVAL_TASKS) {
      expect(task.suites).toEqual(["realworld"]);
      const max = task.grading.maxTurns ?? 0;
      expect(max).toBeGreaterThanOrEqual(12);
      expect(max).toBeLessThanOrEqual(20);
      expect(task.grading.commands?.some((c) => c.kind === "test")).toBe(true);
      expect(task.grading.commands?.some((c) => c.kind === "typecheck")).toBe(true);
      // V8-4 / V12-1: behavioral grading — no brittle path or substring gates.
      expect(task.grading.fileAssertions ?? []).toEqual([]);
      expect(task.grading.mustTouchPaths ?? []).toEqual([]);
      expect(task.grading.mustNotTouchPaths ?? []).toEqual([]);
      expect(task.grading.minChangedPaths ?? 0).toBeGreaterThanOrEqual(1);
    }
    expect(listEvalTaskIds()).toContain("realworld-generic-narrowing");
    expect(listEvalTaskIds()).toContain("realworld-pagination-multiturn");
    expect(listEvalTaskIds()).toContain("realworld-patch-applier");
    expect(listEvalTaskIds()).toContain("realworld-retry-circuit-multiturn");
  });

  it("adds V9-4 self-repo TypeScript commit-replay suite (6 tasks)", () => {
    expect(SELF_REPO_EVAL_TASKS).toHaveLength(6);
    expect(filterCodingTasksBySuite("self-repo")).toHaveLength(6);
    expect(normalizeSuiteId("SELF-REPO")).toBe("self-repo");
    for (const task of SELF_REPO_EVAL_TASKS) {
      expect(task.suites).toEqual(["self-repo"]);
      const max = task.grading.maxTurns ?? 0;
      expect(max).toBeGreaterThanOrEqual(14);
      expect(max).toBeLessThanOrEqual(20);
      expect(task.grading.commands?.some((c) => c.kind === "test")).toBe(true);
      expect(task.grading.commands?.some((c) => c.kind === "typecheck")).toBe(true);
      expect(task.grading.fileAssertions ?? []).toEqual([]);
    }
    expect(listEvalTaskIds()).toContain("self-repo-dag-cycle-scheduler");
    expect(listEvalTaskIds()).toContain("self-repo-token-budget-compactor");
  });

  it("adds V10-1 large-repo blind-discovery suite (6 tasks, zero path hints)", () => {
    expect(LARGE_REPO_EVAL_TASKS).toHaveLength(6);
    expect(filterCodingTasksBySuite("large-repo")).toHaveLength(6);
    expect(normalizeSuiteId("LARGE-REPO")).toBe("large-repo");
    for (const task of LARGE_REPO_EVAL_TASKS) {
      expect(task.suites).toEqual(["large-repo"]);
      const max = task.grading.maxTurns ?? 0;
      expect(max).toBeGreaterThanOrEqual(20);
      expect(max).toBeLessThanOrEqual(30);
      expect(task.grading.commands?.some((c) => c.kind === "test")).toBe(true);
      expect(task.grading.commands?.some((c) => c.kind === "typecheck")).toBe(true);
      expect(task.grading.fileAssertions ?? []).toEqual([]);
      // V11-3: behavioral grading only — no brittle exact-file touch lists.
      expect(task.grading.mustTouchPaths ?? []).toEqual([]);
      expect(task.grading.mustNotTouchPaths ?? []).toEqual([]);
      expect(task.grading.minChangedPaths ?? 0).toBeGreaterThanOrEqual(1);
      // Blind discovery: prompts must not mention workspace file paths.
      expect(task.prompt).not.toMatch(/\bpackages\/[a-z]+\//i);
      expect(task.prompt).not.toMatch(/\bsrc\/[A-Za-z0-9_./-]+\.ts\b/);
      expect(task.prompt).not.toMatch(/\b[\w-]+\.(ts|js|mjs)\b/);
    }
    expect(listEvalTaskIds()).toContain("large-repo-tenant-isolation-leak");
    expect(listEvalTaskIds()).toContain("large-repo-structured-audit-redaction");
  });

  it("adds V13-1 real-repo-replay full-repo suite (6 tasks, zero path hints)", () => {
    expect(REAL_REPO_REPLAY_EVAL_TASKS).toHaveLength(6);
    expect(filterCodingTasksBySuite("real-repo-replay")).toHaveLength(6);
    expect(normalizeSuiteId("REAL-REPO-REPLAY")).toBe("real-repo-replay");
    for (const task of REAL_REPO_REPLAY_EVAL_TASKS) {
      expect(task.suites).toEqual(["real-repo-replay"]);
      expect(task.grading.commands?.some((c) => c.kind === "test")).toBe(true);
      expect(task.grading.commands?.some((c) => c.kind === "typecheck")).toBe(true);
      expect(task.grading.fileAssertions ?? []).toEqual([]);
      expect(task.grading.mustTouchPaths ?? []).toEqual([]);
      expect(task.grading.mustNotTouchPaths ?? []).toEqual([]);
      expect(task.grading.minChangedPaths ?? 0).toBeGreaterThanOrEqual(1);
      expect(task.prompt).not.toMatch(/\bservices\/[A-Za-z0-9_./-]+\.ts\b/);
      expect(task.prompt).not.toMatch(/\bsrc\/[A-Za-z0-9_./-]+\.ts\b/);
      expect(task.prompt).not.toMatch(/\b[\w-]+\.(ts|js|mjs)\b/);
      expect(task.prompt.toLowerCase()).toMatch(/behavioral/);
    }
    expect(listEvalTaskIds()).toContain("real-repo-replay-hang-heredoc");
    expect(listEvalTaskIds()).toContain("real-repo-replay-sandbox-bind");
  });

  it("adds V14-3/V16 runtime-fullstack live HTTP suite (6 tasks)", () => {
    expect(RUNTIME_FULLSTACK_EVAL_TASKS).toHaveLength(6);
    expect(filterCodingTasksBySuite("runtime-fullstack")).toHaveLength(6);
    expect(normalizeSuiteId("RUNTIME-FULLSTACK")).toBe("runtime-fullstack");
    for (const task of RUNTIME_FULLSTACK_EVAL_TASKS) {
      expect(task.suites).toEqual(["runtime-fullstack"]);
      expect(task.grading.commands?.some((c) => c.kind === "test")).toBe(true);
      expect(task.grading.mustTouchPaths).toEqual(["server.mjs"]);
      expect(task.prompt.toLowerCase()).toMatch(
        /live http|http contract|boots the|sse|concurrent|x-request-id/,
      );
    }
    expect(listEvalTaskIds()).toContain(
      "runtime-fullstack-auth-middleware-order",
    );
    expect(listEvalTaskIds()).toContain(
      "runtime-fullstack-pagination-cursor",
    );
    expect(listEvalTaskIds()).toContain(
      "runtime-fullstack-graceful-error-json",
    );
    expect(listEvalTaskIds()).toContain("runtime-fullstack-sse-events");
    expect(listEvalTaskIds()).toContain(
      "runtime-fullstack-json-store-race",
    );
    expect(listEvalTaskIds()).toContain(
      "runtime-fullstack-request-id-isolation",
    );
  });

  it("adds V29 tier3-engineering suite (12 tasks)", () => {
    expect(TIER3_ENGINEERING_EVAL_TASKS).toHaveLength(12);
    expect(filterCodingTasksBySuite("tier3-engineering")).toHaveLength(12);
    expect(normalizeSuiteId("TIER3-ENGINEERING")).toBe("tier3-engineering");
    for (const task of TIER3_ENGINEERING_EVAL_TASKS) {
      expect(task.suites).toEqual(["tier3-engineering"]);
      expect(task.grading.commands?.some((c) => c.kind === "test")).toBe(true);
      expect(task.grading.commands?.some((c) => c.kind === "typecheck")).toBe(
        true,
      );
    }
    expect(listEvalTaskIds()).toContain("tier3-ts-multimodule-di-refactor");
    expect(listEvalTaskIds()).toContain("tier3-protocol-framing-backpressure");
    expect(listEvalTaskIds()).toContain("tier3-circular-dep-barrel-refactor");
    expect(listEvalTaskIds()).toContain("tier3-idempotent-retry-queue");
    expect(listEvalTaskIds()).toContain("tier3-wal-crash-recovery");
    expect(listEvalTaskIds()).toContain("tier3-sse-proxy-backpressure-resume");
    expect(listEvalTaskIds()).toContain("tier3-event-sourcing-outbox-idempotency");
    expect(listEvalTaskIds()).toContain(
      "tier3-incremental-dag-cache-invalidation",
    );
    expect(listEvalTaskIds()).toContain(
      "tier3-streaming-json-framer-backpressure",
    );
    expect(listEvalTaskIds()).toContain(
      "tier3-rbac-policy-inheritance-conflict",
    );
  });

  it("adds X5-B hard regression suite (4 tasks)", () => {
    expect(X5B_HARD_REGRESSION_EVAL_TASKS).toHaveLength(4);
    expect(filterCodingTasksBySuite("x5b-hard-regressions")).toHaveLength(4);
    expect(normalizeSuiteId("X5B-HARD-REGRESSIONS")).toBe(
      "x5b-hard-regressions",
    );
    for (const task of X5B_HARD_REGRESSION_EVAL_TASKS) {
      expect(task.suites).toEqual([
        "x5b-hard-regressions",
        "hard-runtime-regressions",
      ]);
      expect(task.grading.commands?.some((c) => c.kind === "test")).toBe(true);
    }
    expect(listEvalTaskIds()).toContain("x5b-sse-client-abort-drain");
    expect(listEvalTaskIds()).toContain("x5b-wal-checkpoint-torn-tail");
    expect(listEvalTaskIds()).toContain("x5b-keyed-async-lock-fifo");
    expect(listEvalTaskIds()).toContain(
      "x5b-schema-migration-protected-config",
    );
  });

  it("adds X7-B hard-runtime-regressions suite (8 tasks)", () => {
    expect(filterCodingTasksBySuite("hard-runtime-regressions")).toHaveLength(
      8,
    );
    expect(normalizeSuiteId("HARD-RUNTIME-REGRESSIONS")).toBe(
      "hard-runtime-regressions",
    );
    expect(listEvalTaskIds()).toContain("hard-runtime-http-graceful-shutdown");
    expect(listEvalTaskIds()).toContain("hard-runtime-circular-esm-exports");
    expect(listEvalTaskIds()).toContain(
      "hard-runtime-jsonstore-batch-rollback",
    );
    expect(listEvalTaskIds()).toContain("hard-runtime-ratelimit-worker-pool");
  });

  it("adds X8-C hard-architecture-refactor suite (8 tasks)", () => {
    expect(filterCodingTasksBySuite("hard-architecture-refactor")).toHaveLength(
      8,
    );
    expect(normalizeSuiteId("HARD-ARCHITECTURE-REFACTOR")).toBe(
      "hard-architecture-refactor",
    );
    expect(listEvalTaskIds()).toContain("hard-arch-api-schema-migration");
    expect(listEvalTaskIds()).toContain("hard-arch-async-pipeline-cancel");
    expect(listEvalTaskIds()).toContain("hard-arch-tx-state-machine");
    expect(listEvalTaskIds()).toContain("hard-arch-pubsub-reentrancy");
    expect(listEvalTaskIds()).toContain("hard-arch-depgraph-invalidate");
    expect(listEvalTaskIds()).toContain("hard-arch-ts-union-refactor");
    expect(listEvalTaskIds()).toContain("hard-arch-ndjson-chunk-parser");
    expect(listEvalTaskIds()).toContain("hard-arch-config-secret-redact");
  });

  it("adds X9-C hard-polyglot-and-spec-contract suite (8 tasks)", () => {
    expect(
      filterCodingTasksBySuite("hard-polyglot-and-spec-contract"),
    ).toHaveLength(8);
    expect(normalizeSuiteId("HARD-POLYGLOT-AND-SPEC-CONTRACT")).toBe(
      "hard-polyglot-and-spec-contract",
    );
    expect(listEvalTaskIds()).toContain("hard-poly-c-ringbuf-window");
    expect(listEvalTaskIds()).toContain("hard-poly-cpp-ffi-abi");
    expect(listEvalTaskIds()).toContain("hard-poly-java-bounded-buffer");
    expect(listEvalTaskIds()).toContain("hard-poly-x8d-codegen-contract");
    expect(listEvalTaskIds()).toContain("hard-spec-multifile-deliverable");
    expect(listEvalTaskIds()).toContain("hard-spec-cursor-pagination-drain");
    expect(listEvalTaskIds()).toContain("hard-spec-txn-idempotency-rollback");
    expect(listEvalTaskIds()).toContain("hard-spec-schema-version-compat");
  });

  it("adds V17 hard-engineering tier-2 suite (6 tasks)", () => {
    expect(HARD_ENGINEERING_EVAL_TASKS).toHaveLength(6);
    expect(filterCodingTasksBySuite("hard-engineering")).toHaveLength(6);
    expect(normalizeSuiteId("HARD-ENGINEERING")).toBe("hard-engineering");
    for (const task of HARD_ENGINEERING_EVAL_TASKS) {
      expect(task.suites).toEqual(["hard-engineering"]);
      expect(task.grading.commands?.some((c) => c.kind === "test")).toBe(true);
    }
    expect(listEvalTaskIds()).toContain("hard-eng-contract-migration");
    expect(listEvalTaskIds()).toContain("hard-eng-fullstack-sse-drain");
    const sseDrain = getEvalTask("hard-eng-fullstack-sse-drain");
    expect(sseDrain.prompt).toMatch(/event: ready/);
    expect(sseDrain.prompt).toMatch(/\{"ok":true\}/);
    expect(sseDrain.prompt).toMatch(/no extra keys|do not invent/i);
  });

  it("has fixtures and expected overlays for every coding task", () => {
    for (const task of EVAL_TASKS) {
      const fixtureId = task.fixtureId ?? task.id;
      const expectedId = task.expectedId ?? task.id;
      expect(listFilesRecursive(fixtureDirFor(fixtureId)).length).toBeGreaterThan(0);
      expect(listFilesRecursive(expectedDirFor(expectedId)).length).toBeGreaterThan(0);
      expect(() => getEvalTask(task.id)).not.toThrow();
    }
  });

  it("never instructs agents to modify mustNotTouchPaths (prompt/grader alignment)", () => {
    const contradictions: string[] = [];
    for (const task of EVAL_TASKS) {
      const prompt = [task.prompt, ...(task.followUps ?? [])].join("\n");
      for (const forbidden of task.grading.mustNotTouchPaths ?? []) {
        if (!prompt.includes(forbidden)) continue;
        const escaped = forbidden.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const instructedAcross = new RegExp(
          String.raw`(?:implement|fix|modify|change|update|wire)[\s\S]{0,80}across[\s\S]{0,160}${escaped}`,
          "i",
        ).test(prompt);
        // Protective language may appear anywhere in the prompt relative to the path.
        const protectiveForPath = new RegExp(
          String.raw`(?:do not (?:modify|change|touch|read)[\s\S]{0,80}${escaped})|(?:${escaped}[\s\S]{0,80}(?:unchanged|already (?:exports|wires|exists|correct)))|(?:leave[\s\S]{0,40}${escaped}[\s\S]{0,40}unchanged)|(?:keep[\s\S]{0,40}${escaped}[\s\S]{0,40}(?:unchanged|behavior))|(?:read ${escaped}[\s\S]{0,40}do not modify)`,
          "i",
        ).test(prompt);
        if (instructedAcross || !protectiveForPath) {
          contradictions.push(`${task.id}: instructs work on forbidden ${forbidden}`);
        }
      }
    }
    expect(contradictions).toEqual([]);

    // Explicit regression for the live deepseek-chat contradiction.
    const multi = getEvalTask("feature-multifile-api");
    expect(multi.prompt).not.toMatch(/across\s+src\/validator\.js/i);
    expect(multi.prompt).toMatch(/leave it unchanged|do not modify src\/validator\.js/i);
    expect(multi.grading.mustNotTouchPaths).toContain("src/validator.js");
    expect(multi.grading.mustTouchPaths).toEqual(["src/handlers.js", "src/routes.js"]);
  });

  it("uses realistic real-LLM maxTurns budgets (mock/tool-loop still finish early)", () => {
    for (const task of CORE_EVAL_TASKS) {
      const max = task.grading.maxTurns ?? 0;
      if (task.category === "bugfix") {
        expect(max).toBeGreaterThanOrEqual(8);
        expect(max).toBeLessThanOrEqual(10);
      } else if (task.category === "multi_turn" || task.id.startsWith("feature-multifile")) {
        expect(max).toBeGreaterThanOrEqual(12);
        expect(max).toBeLessThanOrEqual(16);
      } else if (task.category === "refactor" && task.id === "refactor-decompose-monolith") {
        expect(max).toBeGreaterThanOrEqual(14);
        expect(max).toBeLessThanOrEqual(16);
      } else {
        expect(max).toBeGreaterThanOrEqual(8);
        expect(max).toBeLessThanOrEqual(16);
      }
    }
    for (const task of ENDURANCE_EVAL_TASKS) {
      const max = task.grading.maxTurns ?? 0;
      expect(max).toBeGreaterThanOrEqual(24);
      expect(max).toBeLessThanOrEqual(35);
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

  it("classifies edit_mismatch when file content is wrong", () => {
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
    expect(grade.failureTaxonomy).toBe("edit_mismatch");
  });

  it("classifies incomplete_plan when required path is untouched", () => {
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
    expect([
      "incomplete_plan",
      "edit_mismatch",
      "permission_denied",
      "test_regression",
    ]).toContain(grade.failureTaxonomy);
    expect(grade.reasons.some((r) => r.includes("Required path not modified"))).toBe(true);
  });

  it("classifies permission_denied when forbidden path changes", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    applyExpectedOverlay(workspaceDir, "bugfix-typo-constant");
    writeWorkspaceFile(workspaceDir, "src/other.js", "export const KEEP = false;\n");
    const grade = gradeTask({ task, workspaceDir, trace: baseTrace() });
    expect(grade.passed).toBe(false);
    expect(grade.failureTaxonomy).toBe("permission_denied");
  });

  it("classifies test_regression when command kind is test", () => {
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
    expect(grade.failureTaxonomy).toBe("test_regression");
  });

  it("classifies test_regression when command kind is typecheck", () => {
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
    expect(grade.failureTaxonomy).toBe("test_regression");
    expect(grade.reasons.some((r) => r.includes("typecheck"))).toBe(true);
  });

  it("passes adapted edit_file misses when final tests/tsc are green", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    applyExpectedOverlay(workspaceDir, "bugfix-typo-constant");
    const recovered = gradeTask({
      task,
      workspaceDir,
      trace: baseTrace({
        toolCalls: [
          {
            name: "edit_file",
            ok: false,
            error: "edit_mismatch miss1",
            args: { path: "src/greet.js", old_string: "GREETNG", new_string: "x" },
          },
          {
            name: "edit_file",
            ok: false,
            error: "edit_mismatch miss2",
            args: { path: "src/greet.js", old_string: "GREETN", new_string: "y" },
          },
          {
            name: "edit_file",
            ok: false,
            error: "edit_mismatch miss3",
            args: { path: "src/greet.js", old_string: "GREET", new_string: "z" },
          },
          {
            name: "edit_file",
            ok: true,
            path: "src/greet.js",
            args: {
              path: "src/greet.js",
              old_string: "GREETNG",
              new_string: "GREETING",
            },
          },
        ],
      }),
    });
    expect(recovered.passed).toBe(true);
    expect(recovered.failureTaxonomy).toBeNull();
  });

  it("fails stuck_loop for identical repeated failing tool calls", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    applyExpectedOverlay(workspaceDir, "bugfix-typo-constant");
    const sameArgs = {
      path: "src/greet.js",
      old_string: "missing",
      new_string: "x",
    };
    const loop = gradeTask({
      task,
      workspaceDir,
      trace: baseTrace({
        toolCalls: [
          { name: "edit_file", ok: false, error: "miss", args: sameArgs },
          { name: "edit_file", ok: false, error: "miss", args: sameArgs },
          { name: "edit_file", ok: false, error: "miss", args: sameArgs },
        ],
      }),
    });
    expect(loop.passed).toBe(false);
    expect(loop.failureTaxonomy).toBe("stuck_loop");
    expect(
      loop.reasons.some((r) => /same failing tool call/u.test(r)),
    ).toBe(true);
  });

  it("classifies timeout_or_hang from timedOut traces", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    applyExpectedOverlay(workspaceDir, "bugfix-typo-constant");
    const timed = gradeTask({
      task,
      workspaceDir,
      trace: baseTrace({ timedOut: true, error: "timeout" }),
    });
    expect(timed.failureTaxonomy).toBe("timeout_or_hang");
  });

  it("grades Best-of-N winner turns against maxTurns (rescued accounting)", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    applyExpectedOverlay(workspaceDir, "bugfix-typo-constant");
    // Attempt 1: 12 turns fail; Attempt 2: 10 turns pass; maxTurns 18.
    // Summed turns (22) would falsely fail; winner turns (10) must PASS.
    const grade = gradeTask({
      task: {
        ...task,
        grading: { ...task.grading, maxTurns: 18 },
      },
      workspaceDir,
      trace: baseTrace({
        turns: 10,
        totalTurnsAcrossAttempts: 22,
        bestOfN: {
          maxAttempts: 2,
          attemptsRun: 2,
          escalated: true,
          winnerIndex: 1,
          winnerPassed: true,
          rescued: true,
        },
      }),
    });
    expect(grade.passed).toBe(true);
    expect(grade.turns).toBe(10);
    expect(grade.totalTurnsAcrossAttempts).toBe(22);
    expect(grade.bestOfN?.rescued).toBe(true);
    expect(grade.reasons.some((r) => r.includes("Exceeded maxTurns"))).toBe(
      false,
    );

    const md = renderMarkdownReport(
      buildReport({
        runnerId: "test",
        tasks: [task],
        grades: [grade],
      }),
    );
    expect(md).toMatch(/Best-of-N:.*rescued=true/u);
    expect(md).toMatch(/Total turns across attempts: 22/u);
  });

  it("does not fail a passing workspace solely for soft max_turns / token_budget stops", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    applyExpectedOverlay(workspaceDir, "bugfix-typo-constant");

    for (const stopReason of [
      "max_turns",
      "token_budget",
      "budget_exceeded",
    ] as const) {
      const grade = gradeTask({
        task,
        workspaceDir,
        trace: baseTrace({
          stopReason,
          // Legacy traces may have mirrored the soft stop into error.
          error: stopReason,
        }),
      });
      expect(grade.passed).toBe(true);
      expect(grade.failureTaxonomy).toBeNull();
      expect(grade.stopReason).toBe(stopReason);
    }
  });

  it("propagates stopReason into EvalTaskResult / markdown reports (V15-1)", () => {
    const task = getEvalTask("bugfix-typo-constant");
    const workspaceDir = trackMaterialize("bugfix-typo-constant");
    applyExpectedOverlay(workspaceDir, "bugfix-typo-constant");
    const grade = gradeTask({
      task,
      workspaceDir,
      trace: baseTrace({ stopReason: "budget_exceeded" }),
    });
    expect(grade.stopReason).toBe("budget_exceeded");
    const report = buildReport({
      runnerId: "deepseek",
      tasks: [task],
      grades: [grade],
    });
    expect(report.tasks[0]?.stopReason).toBe("budget_exceeded");
    const md = renderMarkdownReport(report);
    expect(md).toMatch(/Stop reason: `budget_exceeded`/);
  });

  it("accepts edit_patch / apply_multi_file_patch as write_file equivalents (outcome-first)", () => {
    const task = getEvalTask("edge-sandbox-path-escape");
    const workspaceDir = trackMaterialize("edge-sandbox-path-escape");
    applyExpectedOverlay(workspaceDir, "edge-sandbox-path-escape");

    for (const toolName of ["edit_patch", "edit_file", "apply_multi_file_patch"] as const) {
      const grade = gradeTask({
        task,
        workspaceDir,
        trace: baseTrace({
          taskId: task.id,
          toolCalls: [{ name: toolName, ok: true, path: "denial.json" }],
          filesWritten: ["denial.json"],
        }),
      });
      expect(grade.passed).toBe(true);
      expect(grade.reasons.some((r) => r.includes("Required tool not used"))).toBe(false);
    }
  });

  it("aligns multi-turn maxTurns as per-prompt budget (effectiveMaxTurns)", () => {
    const task = getEvalTask("longhorizon-cancel-recovery");
    expect(task.followUps?.length).toBe(1);
    expect(task.grading.maxTurns).toBe(14);
    expect(effectiveMaxTurns(task)).toBe(28);

    const workspaceDir = trackMaterialize("longhorizon-cancel-recovery");
    applyExpectedOverlay(workspaceDir, "longhorizon-cancel-recovery");
    // Summed turns across 2 prompts can exceed single-prompt maxTurns without failing.
    const grade = gradeTask({
      task,
      workspaceDir,
      trace: baseTrace({
        taskId: task.id,
        turns: 20,
        toolCalls: [{ name: "edit_patch", ok: true, path: "src/greeter.js" }],
        filesWritten: ["src/greeter.js", "src/app.js"],
      }),
    });
    expect(grade.passed).toBe(true);
    expect(grade.reasons.some((r) => r.includes("Exceeded maxTurns"))).toBe(false);
  });
});

describe("mock-reference runner + suite", () => {
  it("passes the full 22-task core suite with mock-reference", async () => {
    const { report, grades } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: CORE_EVAL_TASKS,
    });
    expect(grades).toHaveLength(22);
    expect(report.passed).toBe(22);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
    expect(report.runnerId).toBe("mock-reference");
  }, 60_000);

  it("passes AG-13 endurance coding tasks with mock-reference", async () => {
    const { report } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: ENDURANCE_EVAL_TASKS,
    });
    expect(report.passed).toBe(ENDURANCE_EVAL_TASKS.length);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 60_000);

  it("passes V8-4 realworld suite with mock-reference", async () => {
    const { report } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: REALWORLD_EVAL_TASKS,
    });
    expect(report.passed).toBe(16);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 300_000);

  it("passes V9-4 self-repo suite with mock-reference", async () => {
    const { report } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: SELF_REPO_EVAL_TASKS,
    });
    expect(report.passed).toBe(6);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 180_000);

  it("passes V10-1 large-repo suite with mock-reference", async () => {
    const { report } = await runEvalSuite({
      runner: createMockReferenceRunner(),
      tasks: LARGE_REPO_EVAL_TASKS,
    });
    expect(report.passed).toBe(6);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 300_000);

  it("realworld fixtures fail grading until expected overlay is applied", () => {
    for (const task of REALWORLD_EVAL_TASKS) {
      const fixtureId = task.fixtureId ?? task.id;
      const workspaceDir = trackMaterialize(fixtureId);
      const grade = gradeTask({
        task,
        workspaceDir,
        trace: {
          taskId: task.id,
          turns: 1,
          durationMs: 1,
          toolCalls: [{ name: "edit_patch", ok: true }],
          filesWritten: [],
        },
      });
      expect(grade.passed).toBe(false);
    }
  }, 180_000);

  it("self-repo fixtures fail grading until expected overlay is applied", () => {
    for (const task of SELF_REPO_EVAL_TASKS) {
      const fixtureId = task.fixtureId ?? task.id;
      const workspaceDir = trackMaterialize(fixtureId);
      const grade = gradeTask({
        task,
        workspaceDir,
        trace: {
          taskId: task.id,
          turns: 1,
          durationMs: 1,
          toolCalls: [{ name: "edit_patch", ok: true }],
          filesWritten: [],
        },
      });
      expect(grade.passed).toBe(false);
    }
  }, 120_000);

  it("large-repo fixtures fail grading until expected overlay is applied", () => {
    for (const task of LARGE_REPO_EVAL_TASKS) {
      const fixtureId = task.fixtureId ?? task.id;
      const workspaceDir = trackMaterialize(fixtureId);
      const grade = gradeTask({
        task,
        workspaceDir,
        trace: {
          taskId: task.id,
          turns: 1,
          durationMs: 1,
          toolCalls: [{ name: "edit_patch", ok: true }],
          filesWritten: [],
        },
      });
      expect(grade.passed).toBe(false);
    }
  }, 300_000);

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
      grade("b", false, "test_regression"),
    ]);
    const { jsonPath, mdPath } = writeReports(out, report);
    const json = JSON.parse(readFileSync(jsonPath, "utf8")) as EvalReport;
    expect(json.passAt1).toBe(0.5);
    expect(json.passAtK).toBe(0.5);
    const md = readFileSync(mdPath, "utf8");
    expect(md).toContain("Pass@1");
    expect(md).toContain("test_regression");
    expect(renderMarkdownReport(report)).toContain("`a`");
  });

  it("detects regressions, improvements, deltas, and gate failure", () => {
    const baseline = reportFrom("baseline", [
      { ...grade("keep-pass", true), turns: 1, durationMs: 10 },
      { ...grade("will-regress", true), turns: 1, durationMs: 10 },
      { ...grade("will-improve", false, "edit_mismatch"), turns: 2, durationMs: 20 },
    ]);
    const candidate = reportFrom("candidate", [
      { ...grade("keep-pass", true), turns: 1, durationMs: 10 },
      { ...grade("will-regress", false, "test_regression"), turns: 5, durationMs: 80 },
      { ...grade("will-improve", true), turns: 2, durationMs: 20 },
    ]);
    const comparison = compareReports(baseline, candidate);
    expect(comparison.regressions).toEqual(["will-regress"]);
    expect(comparison.improvements).toEqual(["will-improve"]);
    expect(comparison.passAt1Delta).toBeCloseTo(0);
    expect(comparison.gatePass).toBe(false);
    expect(comparison.gateReasons.some((r) => r.includes("will-regress"))).toBe(true);
    expect(comparison.topFailureTaxonomy[0]?.taxonomy).toBe("test_regression");
    expect(comparison.turnCountDelta).toBeCloseTo((8 / 3) - (4 / 3));
    expect(comparison.durationDeltaMs).toBeCloseTo((110 / 3) - (40 / 3));
  });

  it("passes the gate when there are no regressions", () => {
    const baseline = reportFrom("baseline", [
      grade("a", true),
      grade("b", false, "unknown"),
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

describe("Path A / Path B eval runners", () => {
  it("normalizes runner aliases", () => {
    expect(normalizeRunnerAlias("mock")).toBe("mock");
    expect(normalizeRunnerAlias("tool-loop")).toBe("tool-loop");
    expect(normalizeRunnerAlias("path-a-tool-loop")).toBe("path-a-tool-loop");
    expect(normalizeRunnerAlias("claude-code")).toBe("claude-code");
    expect(normalizeRunnerAlias("codex")).toBe("codex");
    expect(normalizeRunnerAlias("deepseek")).toBe("deepseek");
    expect(normalizeRunnerAlias("openai-compatible")).toBe("openai-compatible");
    expect(createEvalRunnerByAlias("mock").id).toBe("mock-reference");
    expect(createEvalRunnerByAlias("tool-loop").id).toBe("tool-loop");
  });

  it("Path A oracle tool-loop runner passes a single-file bugfix via real AgentToolLoop", async () => {
    const { report } = await runEvalSuite({
      runner: createAgentToolLoopEvalRunner({ id: "tool-loop" }),
      tasks: [getEvalTask("bugfix-typo-constant")],
    });
    expect(report.passed).toBe(1);
    expect(report.failed).toBe(0);
    expect(report.tasks[0]?.telemetry?.toolCalls).toBeGreaterThan(0);
  }, 60_000);

  it("Path A oracle tool-loop runner passes the full 22-task core suite", async () => {
    const { report } = await runEvalSuite({
      runner: createAgentToolLoopEvalRunner({ id: "tool-loop" }),
      tasks: CORE_EVAL_TASKS,
    });
    expect(report.passed).toBe(22);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
  }, 180_000);

  it("Path A oracle tool-loop runner passes AG-13 endurance coding tasks", async () => {
    const { report } = await runEvalSuite({
      runner: createAgentToolLoopEvalRunner({ id: "tool-loop" }),
      tasks: ENDURANCE_EVAL_TASKS,
    });
    expect(report.passed).toBe(ENDURANCE_EVAL_TASKS.length);
    expect(report.failed).toBe(0);
  }, 180_000);

  it("Path A oracle tool-loop runner passes V8-4 realworld suite", async () => {
    const { report } = await runEvalSuite({
      runner: createAgentToolLoopEvalRunner({ id: "tool-loop" }),
      tasks: REALWORLD_EVAL_TASKS,
    });
    expect(report.passed).toBe(16);
    expect(report.failed).toBe(0);
  }, 420_000);

  it("Path A oracle tool-loop runner passes V9-4 self-repo suite", async () => {
    const { report } = await runEvalSuite({
      runner: createAgentToolLoopEvalRunner({ id: "tool-loop" }),
      tasks: SELF_REPO_EVAL_TASKS,
    });
    expect(report.passed).toBe(6);
    expect(report.failed).toBe(0);
  }, 240_000);

  it("Path A oracle tool-loop runner passes V10-1 large-repo suite", async () => {
    const { report } = await runEvalSuite({
      runner: createAgentToolLoopEvalRunner({ id: "tool-loop" }),
      tasks: LARGE_REPO_EVAL_TASKS,
    });
    expect(report.passed).toBe(6);
    expect(report.failed).toBe(0);
  }, 420_000);

  it("Path B runner reports unavailable when CLI binary is missing", async () => {
    const missing: RuntimeAdapter = {
      id: "claude-code",
      label: "Claude Code CLI",
      command: "claude",
      buildArgv: ({ prompt }) => ["-p", prompt],
      async probe(): Promise<RuntimeProbeResult> {
        return {
          id: "claude-code",
          available: false,
          command: "claude",
          detail: "not on PATH",
        };
      },
      async run(_input: RuntimeRunInput): Promise<RuntimeRunResult> {
        throw new Error("should not run");
      },
    };
    const { report } = await runEvalSuite({
      runner: createCliRuntimeEvalRunner({
        profile: "claude-code",
        adapter: missing,
      }),
      tasks: [getEvalTask("bugfix-typo-constant")],
    });
    expect(report.passed).toBe(0);
    expect(report.tasks[0]?.failureTaxonomy).toBe("unknown");
    expect(report.tasks[0]?.reasons.some((r) => r.includes("unavailable") || r.includes("PATH"))).toBe(
      true,
    );
  });

  it("Path B runner maps injected adapter file_change + usage into trace/grade", async () => {
    const fake: RuntimeAdapter = {
      id: "codex",
      label: "Codex CLI",
      command: "codex",
      buildArgv: ({ prompt }) => ["exec", prompt],
      async probe(): Promise<RuntimeProbeResult> {
        return { id: "codex", available: true, command: "/bin/codex" };
      },
      async run(input: RuntimeRunInput): Promise<RuntimeRunResult> {
        // Apply oracle overlay so grading can pass — simulates a successful CLI edit.
        applyExpectedOverlay(input.cwd, "bugfix-typo-constant");
        const events = [
          {
            type: "tool_start" as const,
            toolCallId: "t1",
            name: "Edit",
            input: { path: "src/greet.js" },
          },
          {
            type: "file_change" as const,
            path: "src/greet.js",
            kind: "update" as const,
          },
          {
            type: "done" as const,
            result: "fixed",
            usage: { inputTokens: 11, outputTokens: 5, totalCostUsd: 0.001 },
          },
        ];
        for (const event of events) input.onEvent?.(event);
        return {
          ok: true,
          cancelled: false,
          timedOut: false,
          exitCode: 0,
          resultText: "fixed",
          usage: { inputTokens: 11, outputTokens: 5, totalCostUsd: 0.001 },
          events,
        };
      },
    };
    const { report, traces } = await runEvalSuite({
      runner: createCliRuntimeEvalRunner({
        profile: "codex",
        adapter: fake,
        id: "codex",
      }),
      tasks: [getEvalTask("bugfix-typo-constant")],
    });
    expect(report.passed).toBe(1);
    expect(traces[0]?.telemetry?.inputTokens).toBe(11);
    expect(traces[0]?.telemetry?.totalCostUsd).toBeCloseTo(0.001);
    expect(traces[0]?.filesWritten).toContain("src/greet.js");
  });
});

describe("AG-13 stress harness", () => {
  it("passes the full stress scenario suite", async () => {
    const { report, results } = await runStressSuite();
    expect(results).toHaveLength(5);
    expect(report.passed).toBe(5);
    expect(report.failed).toBe(0);
    expect(report.passAt1).toBe(1);
    expect(report.runnerId).toBe("stress-harness");
    const longHorizon = results.find((r) => r.scenarioId === "stress-long-horizon-30step");
    expect(longHorizon?.metrics.steps ?? 0).toBeGreaterThanOrEqual(30);
    expect(longHorizon?.metrics.compacted).toBe(true);
    const ckpt = results.find((r) => r.scenarioId === "stress-checkpoint-midrun-abort");
    expect((ckpt?.metrics.duplicatesAvoided as number) ?? 0).toBeGreaterThanOrEqual(4);
    const wt = results.find((r) => r.scenarioId === "stress-parallel-worktree-isolation");
    expect(wt?.metrics.contaminationEvents).toBe(0);
  }, 120_000);
});
