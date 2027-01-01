/**
 * X10-D (#10) — Failure-to-regression fixture guard.
 *
 * Converts real non-quota trajectory failures (post-green regression,
 * bash-write missing-file exit, lock timeout, …) into deterministic offline
 * regression assertions / fixtures so future milestones verify those failure
 * modes never regress.
 *
 * Pure + offline — no network; safe for CI unit tests.
 */

import {
  detectProviderQuotaError,
  PROVIDER_QUOTA_TAXONOMY,
} from "./provider-quota.js";
import type { FailureTaxonomy } from "./types.js";

/** Minimal trajectory-shaped input accepted by the fixture generator. */
export type FailureTrajectoryLike = {
  taskId: string;
  passed: boolean;
  failureClass?: string | null;
  stopReason?: string | null;
  errorSummary?: string | null;
  verifierSummary?: string | null;
  changedPaths?: readonly string[];
  toolCalls?: readonly {
    name: string;
    ok: boolean;
    error?: string | null;
    argsSummary?: string | null;
  }[];
  /** Optional free-form diagnostic notes from the live run. */
  notes?: string | null;
};

export type RegressionAssertionKind =
  | "must_not_reproduce_failure_class"
  | "must_not_exit_nonzero_on_missing_path"
  | "must_not_timeout_on_lock"
  | "must_remain_green_after_pass"
  | "must_surface_chunk_boundary_error"
  | "custom";

export type RegressionAssertion = {
  id: string;
  kind: RegressionAssertionKind;
  /** Human-readable invariant the future suite must hold. */
  description: string;
  /** Taxonomy / signal the assertion guards against. */
  failureClass: string;
  /** Paths implicated by the original failure (when known). */
  implicatedPaths: readonly string[];
  /** Tool names implicated (when known). */
  implicatedTools: readonly string[];
  /** Exact substrings that must appear in a reproducing failure diagnostic. */
  mustMatchDiagnostics: readonly string[];
  /** Exact substrings that must NOT appear once the regression is fixed. */
  mustNotMatchDiagnostics: readonly string[];
};

export type FailureToRegressionFixture = {
  schemaVersion: 1;
  sourceTaskId: string;
  generatedFrom: {
    failureClass: string;
    stopReason: string;
    errorSummary: string;
  };
  /** True when the source was a provider quota error — fixture generation refused. */
  refusedAsQuota: boolean;
  assertions: readonly RegressionAssertion[];
  /** Compact JSON-serializable snapshot for offline golden comparison. */
  snapshot: {
    failureClass: string;
    stopReason: string;
    changedPaths: readonly string[];
    failingToolPattern: string;
  };
};

const CAPABILITY_FAILURE_CLASSES = new Set<string>([
  "context_overflow",
  "edit_mismatch",
  "stuck_loop",
  "test_regression",
  "permission_denied",
  "timeout_or_hang",
  "incomplete_plan",
  "unknown",
]);

function failingToolPattern(
  toolCalls: FailureTrajectoryLike["toolCalls"],
): string {
  const failing = (toolCalls ?? [])
    .filter((c) => !c.ok)
    .slice(0, 6)
    .map((c) => c.name.trim() || "unknown");
  return failing.length > 0 ? failing.join(">") : "(no_failing_tools)";
}

function collectDiagnosticBlob(record: FailureTrajectoryLike): string {
  const parts: string[] = [];
  if (record.errorSummary) parts.push(record.errorSummary);
  if (record.verifierSummary) parts.push(record.verifierSummary);
  if (record.notes) parts.push(record.notes);
  for (const call of record.toolCalls ?? []) {
    if (call.error) parts.push(`${call.name}: ${call.error}`);
  }
  return parts.join("\n");
}

function inferKind(
  failureClass: string,
  diagnostic: string,
): RegressionAssertionKind {
  if (
    /post[- ]?green|was\s*green|regressed\s*after\s*pass|previously\s*passed/iu.test(
      diagnostic,
    )
  ) {
    return "must_remain_green_after_pass";
  }
  if (
    /ENOENT|no such file|missing[- ]file|bash.*write.*fail|write_file.*fail/iu.test(
      diagnostic,
    )
  ) {
    return "must_not_exit_nonzero_on_missing_path";
  }
  if (/lock\s*(timeout|timed\s*out|contention)|ETIMEDOUT.*lock/iu.test(diagnostic)) {
    return "must_not_timeout_on_lock";
  }
  if (/chunk\s*boundar|off[- ]?by[- ]?one|cursor\s*(invalid|stale)/iu.test(diagnostic)) {
    return "must_surface_chunk_boundary_error";
  }
  if (CAPABILITY_FAILURE_CLASSES.has(failureClass)) {
    return "must_not_reproduce_failure_class";
  }
  return "custom";
}

function descriptionFor(
  kind: RegressionAssertionKind,
  failureClass: string,
  taskId: string,
): string {
  switch (kind) {
    case "must_remain_green_after_pass":
      return `Task \`${taskId}\` must remain green after a passing verification — guard against post-green ${failureClass} regression.`;
    case "must_not_exit_nonzero_on_missing_path":
      return `Task \`${taskId}\` must not exit non-zero on a bash/write missing-file path (original: ${failureClass}).`;
    case "must_not_timeout_on_lock":
      return `Task \`${taskId}\` must not hang / timeout on lock acquisition (original: ${failureClass}).`;
    case "must_surface_chunk_boundary_error":
      return `Task \`${taskId}\` must correctly handle chunk / cursor boundary errors (original: ${failureClass}).`;
    case "must_not_reproduce_failure_class":
      return `Task \`${taskId}\` must not reproduce failure class \`${failureClass}\`.`;
    default:
      return `Offline regression assertion derived from \`${taskId}\` (${failureClass}).`;
  }
}

/**
 * Convert a real non-quota trajectory failure into a deterministic offline
 * regression fixture. Quota / auth failures are refused (returned with
 * `refusedAsQuota: true` and zero assertions) so they never become capability
 * regression fixtures.
 */
export function failureToRegressionFixture(
  record: FailureTrajectoryLike,
): FailureToRegressionFixture {
  const diagnostic = collectDiagnosticBlob(record);
  const quota = detectProviderQuotaError({
    error: record.errorSummary ?? null,
    notes: record.verifierSummary ?? record.notes ?? null,
    stopReason: record.stopReason ?? null,
    toolErrors: (record.toolCalls ?? [])
      .map((c) => c.error)
      .filter((e): e is string => typeof e === "string" && e.length > 0),
  });
  const rawClass =
    record.failureClass?.trim() ||
    (quota.matched ? PROVIDER_QUOTA_TAXONOMY : "unknown");

  if (quota.matched || rawClass === PROVIDER_QUOTA_TAXONOMY) {
    return {
      schemaVersion: 1,
      sourceTaskId: record.taskId,
      generatedFrom: {
        failureClass: PROVIDER_QUOTA_TAXONOMY,
        stopReason: record.stopReason ?? "error",
        errorSummary: record.errorSummary ?? quota.reason,
      },
      refusedAsQuota: true,
      assertions: [],
      snapshot: {
        failureClass: PROVIDER_QUOTA_TAXONOMY,
        stopReason: record.stopReason ?? "error",
        changedPaths: [...(record.changedPaths ?? [])],
        failingToolPattern: failingToolPattern(record.toolCalls),
      },
    };
  }

  if (record.passed) {
    return {
      schemaVersion: 1,
      sourceTaskId: record.taskId,
      generatedFrom: {
        failureClass: "pass",
        stopReason: record.stopReason ?? "completed",
        errorSummary: "",
      },
      refusedAsQuota: false,
      assertions: [],
      snapshot: {
        failureClass: "pass",
        stopReason: record.stopReason ?? "completed",
        changedPaths: [...(record.changedPaths ?? [])],
        failingToolPattern: "(no_failing_tools)",
      },
    };
  }

  const failureClass = rawClass;
  const kind = inferKind(failureClass, diagnostic);
  const implicatedTools = [
    ...new Set(
      (record.toolCalls ?? [])
        .filter((c) => !c.ok)
        .map((c) => c.name.trim())
        .filter(Boolean),
    ),
  ].sort((a, b) => a.localeCompare(b));
  const implicatedPaths = [...(record.changedPaths ?? [])].sort((a, b) =>
    a.localeCompare(b),
  );

  const mustMatch: string[] = [];
  if (failureClass && failureClass !== "unknown") mustMatch.push(failureClass);
  if (/ENOENT|no such file/iu.test(diagnostic)) mustMatch.push("ENOENT");
  if (/lock\s*timeout|lock\s*timed\s*out/iu.test(diagnostic)) {
    mustMatch.push("lock timeout");
  }

  const assertion: RegressionAssertion = {
    id: `${record.taskId}__${kind}`,
    kind,
    description: descriptionFor(kind, failureClass, record.taskId),
    failureClass,
    implicatedPaths,
    implicatedTools,
    mustMatchDiagnostics: mustMatch,
    mustNotMatchDiagnostics: [
      "HTTP 402",
      "Insufficient Balance",
      PROVIDER_QUOTA_TAXONOMY,
    ],
  };

  return {
    schemaVersion: 1,
    sourceTaskId: record.taskId,
    generatedFrom: {
      failureClass,
      stopReason: record.stopReason ?? "unknown",
      errorSummary: (record.errorSummary ?? diagnostic).slice(0, 2_000),
    },
    refusedAsQuota: false,
    assertions: [assertion],
    snapshot: {
      failureClass,
      stopReason: record.stopReason ?? "unknown",
      changedPaths: implicatedPaths,
      failingToolPattern: failingToolPattern(record.toolCalls),
    },
  };
}

/**
 * Evaluate a fresh offline run (or synthetic diagnostic) against a generated
 * regression fixture. Returns `{ ok, violations }`.
 */
export function assertRegressionFixture(
  fixture: FailureToRegressionFixture,
  observed: {
    passed: boolean;
    failureClass?: string | null;
    diagnostic?: string | null;
  },
): { ok: boolean; violations: readonly string[] } {
  if (fixture.refusedAsQuota) {
    return {
      ok: false,
      violations: [
        "Fixture was refused as provider_quota_error — not a capability regression",
      ],
    };
  }
  if (fixture.assertions.length === 0) {
    return { ok: true, violations: [] };
  }
  const violations: string[] = [];
  const diagnostic = observed.diagnostic ?? "";
  for (const assertion of fixture.assertions) {
    if (
      !observed.passed &&
      observed.failureClass === assertion.failureClass &&
      assertion.kind === "must_not_reproduce_failure_class"
    ) {
      violations.push(
        `Reproduced failure class \`${assertion.failureClass}\` for ${assertion.id}`,
      );
    }
    for (const needle of assertion.mustNotMatchDiagnostics) {
      if (needle && diagnostic.toLowerCase().includes(needle.toLowerCase())) {
        violations.push(
          `Diagnostic still contains forbidden signal ${JSON.stringify(needle)} (${assertion.id})`,
        );
      }
    }
    // When the observed run still fails with the same class, also flag
    // kind-specific regressions.
    if (
      !observed.passed &&
      (assertion.kind === "must_remain_green_after_pass" ||
        assertion.kind === "must_not_exit_nonzero_on_missing_path" ||
        assertion.kind === "must_not_timeout_on_lock")
    ) {
      const classMatches =
        observed.failureClass === assertion.failureClass ||
        (assertion.failureClass as FailureTaxonomy) === observed.failureClass;
      if (classMatches) {
        violations.push(
          `Regression invariant violated: ${assertion.description}`,
        );
      }
    }
  }
  return { ok: violations.length === 0, violations };
}
