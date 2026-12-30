import type { EvalTaskDefinition } from "../../types.js";
import { LARGE_REPO_TASK_IDS, TASK_BUGS } from "./template/bugs.js";

const LARGE_REPO_TEST_CMD = {
  command: "node",
  args: ["--experimental-strip-types", "--test", "test.ts"],
  kind: "test" as const,
  timeoutMs: 60_000,
};

const LARGE_REPO_TSC_CMD = {
  command: "tsc",
  args: ["--noEmit", "-p", "."],
  kind: "typecheck" as const,
  timeoutMs: 60_000,
};

function touchPathsFor(taskId: string): string[] {
  const bugs = TASK_BUGS[taskId];
  if (!bugs) throw new Error(`missing bugs for ${taskId}`);
  return Object.keys(bugs).sort();
}

/**
 * V10-1 Path C — Large-Repo Blind-Discovery Benchmark (`--suite large-repo`).
 *
 * Prompts intentionally omit every file path / line number. Agents must search
 * the ~40-file Atlas monorepo, edit 3–6 modules, and pass behavioral tests.
 */
export const LARGE_REPO_EVAL_TASK_DEFINITIONS: readonly EvalTaskDefinition[] = [
  {
    id: "large-repo-tenant-isolation-leak",
    name: "Cross-tenant cache isolation leak",
    category: "bugfix",
    suites: ["large-repo"],
    prompt:
      "Operators report that one tenant sometimes receives another tenant's cached job " +
      "payload when both look up the same logical cache key. Isolation must hold for " +
      "reads and writes end-to-end: a tenant must never observe another tenant's values, " +
      "and writes whose job ownership does not match the caller tenant must be rejected. " +
      "Preserve existing public call shapes that already accept tenant context. " +
      "Verify with the bundled tests and TypeScript check — do not rely on hints about " +
      "which modules to open.",
    grading: {
      mustTouchPaths: touchPathsFor("large-repo-tenant-isolation-leak"),
      commands: [LARGE_REPO_TEST_CMD, LARGE_REPO_TSC_CMD],
      maxTurns: 28,
    },
    timeoutMs: 180_000,
  },
  {
    id: "large-repo-priority-starvation-fix",
    name: "Priority-queue starvation with aging + metrics",
    category: "bugfix",
    suites: ["large-repo"],
    prompt:
      "Low-priority work never runs when high-priority jobs keep arriving. The dispatcher " +
      "must age waiting work so a long-waiting low-priority job can outrank a newer " +
      "higher base-priority job, and operators need aging / anti-starvation counters " +
      "visible through both the metrics HTTP surface and the CLI metrics report. " +
      "Find the root cause across the monorepo and fix it without breaking fair dispatch. " +
      "Grading is behavioral only (tests + tsc).",
    grading: {
      mustTouchPaths: touchPathsFor("large-repo-priority-starvation-fix"),
      commands: [LARGE_REPO_TEST_CMD, LARGE_REPO_TSC_CMD],
      maxTurns: 28,
    },
    timeoutMs: 180_000,
  },
  {
    id: "large-repo-idempotency-ttl-race",
    name: "Idempotency in-flight coalescing, TTL, error non-caching",
    category: "bugfix",
    suites: ["large-repo"],
    prompt:
      "Duplicate concurrent requests with the same idempotency key are executing the " +
      "producer more than once. Failed attempts appear to poison later retries, and " +
      "successful results linger after their TTL should have expired. Concurrent callers " +
      "must coalesce on a single in-flight execution, errors must not be cached for " +
      "reuse, and completed results must expire by TTL. Fix the race across the request " +
      "path and storage layer. Behavioral grading only.",
    grading: {
      mustTouchPaths: touchPathsFor("large-repo-idempotency-ttl-race"),
      commands: [LARGE_REPO_TEST_CMD, LARGE_REPO_TSC_CMD],
      maxTurns: 28,
    },
    timeoutMs: 180_000,
  },
  {
    id: "large-repo-schema-migration-v2",
    name: "Backward-compatible serialized state v1→v2 migration",
    category: "feature",
    suites: ["large-repo"],
    prompt:
      "Legacy exports still use serialized state schema v1 (field \`tenant\` instead of " +
      "\`tenantId\`, no exportedAt). Import / load paths reject them. Evolve the shared " +
      "reader so v1 payloads migrate into v2 job records while v2 continues to load " +
      "unchanged, including the CLI import flow operators use for backup restore. " +
      "Discover the schema + persistence + CLI wiring yourself. Behavioral grading only.",
    grading: {
      mustTouchPaths: touchPathsFor("large-repo-schema-migration-v2"),
      commands: [LARGE_REPO_TEST_CMD, LARGE_REPO_TSC_CMD],
      maxTurns: 28,
    },
    timeoutMs: 180_000,
  },
  {
    id: "large-repo-cascade-cancel-propagation",
    name: "AbortSignal cascade cancel through DAG children",
    category: "bugfix",
    suites: ["large-repo"],
    prompt:
      "Cancelling a parent job leaves child DAG work running. Abort must propagate to " +
      "all transitive children, child AbortSignals must flip, registered cleanup hooks " +
      "must run, and the status/cancel HTTP surfaces must report cascaded cancellation. " +
      "Locate the cancellation / DAG / status path and make propagation reliable. " +
      "Behavioral grading only.",
    grading: {
      mustTouchPaths: touchPathsFor("large-repo-cascade-cancel-propagation"),
      commands: [LARGE_REPO_TEST_CMD, LARGE_REPO_TSC_CMD],
      maxTurns: 28,
    },
    timeoutMs: 180_000,
  },
  {
    id: "large-repo-structured-audit-redaction",
    name: "Recursive PII/secret redaction without mutating callers",
    category: "feature",
    suites: ["large-repo"],
    prompt:
      "Structured logs, audit middleware, and CLI diagnostics are leaking nested PII " +
      "and secrets (passwords, tokens, emails, SSNs, api keys). Add a recursive redaction " +
      "pipeline that never mutates the caller-provided object, and wire it through the " +
      "logger, audit trail, and diagnose command so nested fields are scrubbed before " +
      "they are recorded or printed. Behavioral grading only.",
    grading: {
      mustTouchPaths: touchPathsFor("large-repo-structured-audit-redaction"),
      commands: [LARGE_REPO_TEST_CMD, LARGE_REPO_TSC_CMD],
      maxTurns: 28,
    },
    timeoutMs: 180_000,
  },
];

// Exhaustiveness: catalog length must match bug map.
if (LARGE_REPO_EVAL_TASK_DEFINITIONS.length !== LARGE_REPO_TASK_IDS.length) {
  throw new Error("large-repo task definitions out of sync with TASK_BUGS");
}
