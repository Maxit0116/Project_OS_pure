/**
 * AG-14: Deterministic trajectory failure-taxonomy classifier.
 *
 * Analyzes failed / degraded eval trajectories and maps root causes into
 * structured taxonomy buckets with multi-failure prioritization and fix hints.
 */

import {
  hasIdenticalFailingToolLoop,
  shouldFailStuckLoop,
} from "./failure-classifier.js";
import {
  detectProviderQuotaError,
  PROVIDER_QUOTA_TAXONOMY,
} from "./provider-quota.js";
import type {
  EvalGradeResult,
  EvalRunTrace,
  EvalTaskDefinition,
  FailureTaxonomy,
  TrajectoryClassification,
  TrajectoryFailureDistribution,
} from "./types.js";

/**
 * Priority order for multi-failure primary selection (most actionable root cause first).
 *
 * X10-D: `provider_quota_error` outranks every capability bucket so HTTP 402 /
 * Insufficient Balance / HTTP 401 never look like incomplete_plan or
 * test_regression. `timeout_or_hang` stays next **when it is a fatal abort**
 * (wall-clock / unrecovered hang). Non-fatal mid-run tool timeouts that the
 * agent recovered from must not enter the bucket set — see
 * {@link isFatalTimeoutOrHang}.
 */
export const TRAJECTORY_FAILURE_PRIORITY: readonly FailureTaxonomy[] = [
  "provider_quota_error",
  "timeout_or_hang",
  "permission_denied",
  "stuck_loop",
  "context_overflow",
  "edit_mismatch",
  "test_regression",
  "incomplete_plan",
  "unknown",
] as const;

const FIX_HINTS: Readonly<Record<FailureTaxonomy, string>> = {
  provider_quota_error:
    "Top up / renew the provider API balance or fix auth credentials, then re-run the suite. Do not treat this as a capability regression — remaining tasks should abort fail-fast.",
  context_overflow:
    "Reduce prompt/tool payload size before compaction, preserve acceptance criteria in a sticky summary, and re-inject must-touch paths after context compression.",
  edit_mismatch:
    "Re-read the target file before patching, use exact anchors from the latest file contents, and prefer smaller surgical edits over large fragile diffs.",
  stuck_loop:
    "Break repeated failing tool calls with a stuck-loop watchdog, diversify tools/strategy after N identical failures, and force a replan.",
  test_regression:
    "Run compile/typecheck/unit tests before finishing, treat failing diagnostics as blocking, and iterate until the verifier is green.",
  permission_denied:
    "Respect sandbox path ACL and command policy tiers; request elevated permission or rewrite the plan to stay inside the allowed workspace.",
  timeout_or_hang:
    "Tighten subprocess watchdogs, kill hung process groups, shrink step budgets, and surface partial progress before wall-clock expiry.",
  incomplete_plan:
    "Do not stop until every acceptance criterion is verified (must-touch paths, required tools, and grading commands).",
  unknown:
    "Inspect the diagnostic excerpt and tool trajectory; add a more specific failure signal to the runner/grader if this recurs.",
};

/** Token / context pressure — includes live engine stopReason `token_budget`. */
const CONTEXT_OVERFLOW_RE =
  /context\s*(overflow|window|limit|full)|compaction|compacted|truncated\s*(prompt|context)|token\s*(limit|budget)|token_budget|cost_budget|dropped\s*(requirement|criteria)|summarizer\s*drop|budget_exhausted.*token/i;

/**
 * Patch / edit tool failures from real LLM traces (edit_patch, apply_patch,
 * search_replace, StrReplace, fuzzy match, etc.).
 */
const EDIT_MISMATCH_RE =
  /patch\s*(mismatch|failed|error)|search[_\s-]?replace|str\s*replace|anchor\s*(not\s*found|mismatch)|malformed\s*(diff|patch)|hunk\s*failed|edit_patch.*fail|edit[_\s-]?file[_\s-]?patch.*fail|apply[_\s-]?(multi[_-]?)?file[_\s-]?patch.*fail|fuzzy\s*match\s*fail|ENOENT.*patch|old_string\s*(not\s*found|mismatch)|string\s*to\s*replace\s*not\s*found|did\s*not\s*find.*old[_ ]string|no\s*matching\s*(context|hunk)|failed\s*to\s*apply\s*(patch|diff)/i;

const STUCK_LOOP_RE =
  /stuck\s*loop|identical\s*failure|repeated\s*(tool|edit)|oscillat|tool_error_loop|loop\s*breaker|no\s*progress/i;

/** Compile / unit-test / assertion failures from grader + live tool output. */
const TEST_REGRESSION_RE =
  /typecheck|tsc\b|test_failed|tests?\s*failed|assert(ion)?\s*fail|AssertionError|Expected\b|received\b|compile\s*error|vitest|jest|mocha|node:assert|exit\s*[1-9]|Command failed \((test|typecheck)\)/i;

/**
 * Genuine OS / sandbox denial signals only.
 *
 * Intentionally excludes bare `sandbox` / `isolationMode` metadata that
 * appears in every bash tool result under linux-bwrap soft-policy wrappers
 * (AG-14 / V9-4 false-positive: realworld-patch-applier → permission_denied).
 */
const PERMISSION_RE =
  /permission\s*denied|EACCES|EPERM|Read-only file system|Operation not permitted|blocked by sandbox policy|sandbox\s*(policy|denied|block|reject|acl)|path\s*(escape|acl|policy)|command\s*(denied|blocked|not\s*allowed)|scope_violation|forbidden\s*(path|tool)|Forbidden path was modified|Forbidden tool used/i;

/**
 * Strip benign JSON metadata that embeds the substring "sandbox" / isolation
 * mode labels without indicating an ACL denial (e.g.
 * `"isolationMode":"linux-bwrap"`, `"sandbox":true`, `"sandbox":{...}`).
 */
export function stripBenignSandboxMetadata(text: string): string {
  return text
    .replace(/"isolationMode"\s*:\s*"[^"]*"/gi, '"isolationMode":"<redacted>"')
    .replace(/"sandbox"\s*:\s*(?:true|false|null)/gi, '"sandbox":null')
    .replace(/"sandbox"\s*:\s*\{[^{}]*\}/gi, '"sandbox":{}')
    .replace(/"sandbox"\s*:\s*"[^"]*"/gi, '"sandbox":"<redacted>"');
}

/** Fatal run-abort timeout / hang signals (not mid-tool recoveries). */
const FATAL_TIMEOUT_RE =
  /Exceeded task timeout|Runner timed out|wall[- ]?clock|hung\s*(process|subprocess)|watchdog.*(?:kill|abort)|process\s*group\s*kill|SIGKILL|run\s*aborted.*timeout/i;

/**
 * True when the run was aborted by wall-clock timeout or an unrecovered hung
 * subprocess — not when a tool call timed out mid-trajectory and the agent
 * continued (those earlier timeouts must not overshadow final grader reasons).
 */
export function isFatalTimeoutOrHang(
  trace: EvalRunTrace,
  reasons: readonly string[] = [],
): boolean {
  if (trace.timedOut) return true;
  const abortText = [trace.error ?? "", trace.notes ?? "", ...reasons].join("\n");
  return FATAL_TIMEOUT_RE.test(abortText);
}

/**
 * Plan incomplete / early stop — includes live engine stopReason `max_turns`
 * (underscore form) which previously fell through to `unknown`.
 */
const INCOMPLETE_RE =
  /required\s*(path|tool)\s*not|not\s*modified|stopped\s*early|acceptance\s*criteria|max[_]?turns|incomplete|missing\s*required|Exceeded maxTurns|Required path not modified|Required tool not used|budget_exhausted/i;

const MAX_TURNS_RE =
  /\bmax[_]?turns\b|Exceeded maxTurns|turn\s*budget|ran\s*out\s*of\s*turns/i;

const TOKEN_BUDGET_RE =
  /\btoken[_]?budget\b|\bcost[_]?budget\b|token\s*limit|context\s*(overflow|window|limit)/i;

const EXPLORE_ONLY_TOOLS_RE =
  /^(read_file|list_dir|glob_files|grep_search|grep_workspace|codegraph_query|lsp_definition|lsp_references|lsp_type_info|lsp_diagnostics|run_diagnostics|select_impacted_tests|bash|shell|run_shell)$/i;

const MUTATING_TOOLS_RE =
  /^(write_file|edit_file|edit_patch|edit_file_patch|apply_patch|apply_multi_file_patch|search_replace|refactor_symbol|Edit|Write|StrReplace)$/i;

export function emptyTrajectoryTaxonomyCounts(): Record<FailureTaxonomy, number> {
  return {
    provider_quota_error: 0,
    context_overflow: 0,
    edit_mismatch: 0,
    stuck_loop: 0,
    test_regression: 0,
    permission_denied: 0,
    timeout_or_hang: 0,
    incomplete_plan: 0,
    unknown: 0,
  };
}

export function fixHintFor(bucket: FailureTaxonomy): string {
  return FIX_HINTS[bucket];
}

export function pickPrimaryBucket(
  buckets: readonly FailureTaxonomy[],
): FailureTaxonomy {
  if (buckets.length === 0) return "unknown";
  let best: FailureTaxonomy = buckets[0]!;
  let bestRank = TRAJECTORY_FAILURE_PRIORITY.indexOf(best);
  for (const bucket of buckets.slice(1)) {
    const rank = TRAJECTORY_FAILURE_PRIORITY.indexOf(bucket);
    if (rank >= 0 && (bestRank < 0 || rank < bestRank)) {
      best = bucket;
      bestRank = rank;
    }
  }
  return best;
}

function pushUnique(out: FailureTaxonomy[], bucket: FailureTaxonomy): void {
  if (!out.includes(bucket)) out.push(bucket);
}

function collectText(trace: EvalRunTrace, reasons: readonly string[]): string {
  const parts: string[] = [];
  if (trace.error) parts.push(trace.error);
  if (trace.notes) parts.push(trace.notes);
  for (const reason of reasons) parts.push(reason);
  for (const call of trace.toolCalls) {
    if (call.error) parts.push(`${call.name}: ${call.error}`);
    if (!call.ok) parts.push(`${call.name} failed`);
  }
  return parts.join("\n");
}

function diagnosticExcerpt(text: string, max = 480): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (!trimmed) return "(no diagnostic text)";
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

function hasOscillatingEdits(trace: EvalRunTrace): boolean {
  const writes = trace.toolCalls.filter(
    (c) =>
      c.path &&
      /^(write_file|edit_file|edit_patch|apply_patch|search_replace|Edit|Write)$/i.test(c.name),
  );
  if (writes.length < 4) return false;
  const recent = writes.slice(-6).map((c) => `${c.name}:${c.path ?? ""}:${c.ok ? "ok" : "err"}`);
  const unique = new Set(recent);
  // Oscillation: many writes but few unique path/outcome pairs (A/B flip-flop).
  return unique.size <= Math.max(2, Math.floor(recent.length / 2));
}

/** True when the agent only explored (read/list/grep) and never mutated source. */
export function isExploreOnlyZeroEdit(trace: EvalRunTrace): boolean {
  if (trace.filesWritten.length > 0) return false;
  if (trace.toolCalls.length === 0) return false;
  const hasMutatingAttempt = trace.toolCalls.some((c) => MUTATING_TOOLS_RE.test(c.name));
  if (hasMutatingAttempt) return false;
  return trace.toolCalls.every((c) => EXPLORE_ONLY_TOOLS_RE.test(c.name));
}

/** True when mutating tools were attempted but every attempt failed. */
function hasOnlyFailedMutations(trace: EvalRunTrace): boolean {
  const mutating = trace.toolCalls.filter((c) => MUTATING_TOOLS_RE.test(c.name));
  return mutating.length > 0 && mutating.every((c) => !c.ok);
}

/**
 * Deterministically classify a single task trajectory.
 * Passed tasks return `null`.
 */
export function classifyTrajectory(input: {
  task: EvalTaskDefinition;
  trace: EvalRunTrace;
  /** Optional grader reasons / taxonomy already computed. */
  grade?: Pick<EvalGradeResult, "passed" | "failureTaxonomy" | "reasons">;
}): TrajectoryClassification | null {
  const { task, trace } = input;
  const grade = input.grade;
  if (grade?.passed) return null;

  const reasons = grade?.reasons ?? [];
  const text = collectText(trace, reasons);
  const buckets: FailureTaxonomy[] = [];
  const evidence: string[] = [];

  // X10-D: provider quota / auth (HTTP 402 / Insufficient Balance / 401)
  // outranks every capability bucket — never misclassify as incomplete_plan
  // or test_regression, and flag as invalid_due_to_quota for Pass@1.
  const quota = detectProviderQuotaError({
    error: trace.error ?? null,
    notes: trace.notes ?? null,
    stopReason: trace.stopReason ?? null,
    reasons,
    toolErrors: trace.toolCalls
      .map((c) => c.error)
      .filter((e): e is string => typeof e === "string" && e.length > 0),
  });
  if (quota.matched || grade?.failureTaxonomy === PROVIDER_QUOTA_TAXONOMY) {
    return {
      primary: PROVIDER_QUOTA_TAXONOMY,
      allBuckets: [PROVIDER_QUOTA_TAXONOMY],
      confidence: "high",
      evidence: [
        quota.reason || "Provider quota / auth error (grader taxonomy)",
        "invalid_due_to_quota — excluded from capability Pass@1",
      ],
      diagnosticExcerpt: diagnosticExcerpt(text),
      fixHint: fixHintFor(PROVIDER_QUOTA_TAXONOMY),
    };
  }

  // Runner never executed (missing CLI / auth) — do not let downstream
  // file/test grade noise override the unavailable root cause.
  // Note: HTTP 401 / invalid key already handled above as provider_quota_error.
  if (/unavailable on PATH|not on PATH|adapter unavailable|runner unavailable|DEEPSEEK_API_KEY is unset|MissingApiKey|API key.*(missing|unset)/i.test(text)) {
    return {
      primary: "unknown",
      allBuckets: ["unknown"],
      confidence: "high",
      evidence: ["Runner/engine unavailable — trajectory never executed"],
      diagnosticExcerpt: diagnosticExcerpt(text),
      fixHint: fixHintFor("unknown"),
    };
  }

  // V8-4: only fatal aborts count as timeout_or_hang. Earlier non-fatal tool
  // timeouts that the agent recovered from must not overshadow final grader
  // failure reasons (tsc / unit tests → test_regression, must-touch → incomplete_plan).
  if (isFatalTimeoutOrHang(trace, reasons)) {
    pushUnique(buckets, "timeout_or_hang");
    evidence.push(
      trace.timedOut
        ? "Run aborted by wall-clock timeout (trace.timedOut)"
        : "Fatal timeout / unrecovered hung-subprocess abort signal",
    );
  }

  // Strip bash soft-policy metadata before permission matching so
  // `"isolationMode":"linux-bwrap"` / `"sandbox":…` never flip the primary.
  const permissionText = stripBenignSandboxMetadata(text);
  if (PERMISSION_RE.test(permissionText)) {
    pushUnique(buckets, "permission_denied");
    evidence.push("Sandbox / path / command permission signal");
  }

  const maxConsecutive = task.grading.maxConsecutiveToolErrors ?? 3;
  const behavioralVerificationFailed =
    grade?.failureTaxonomy === "test_regression" ||
    grade?.failureTaxonomy === "stuck_loop" ||
    reasons.some((r) => /Command failed \((?:test|typecheck)\)/u.test(r)) ||
    reasons.some((r) => /behavioral tests\/tsc did not pass/u.test(r));
  if (
    hasIdenticalFailingToolLoop(trace, maxConsecutive) ||
    shouldFailStuckLoop({
      trace,
      maxConsecutive,
      behavioralVerificationFailed,
    }) ||
    hasOscillatingEdits(trace) ||
    STUCK_LOOP_RE.test(text)
  ) {
    pushUnique(buckets, "stuck_loop");
    evidence.push(
      hasIdenticalFailingToolLoop(trace, maxConsecutive)
        ? "Identical failing tool calls repeated without adapting"
        : "Repeated failing tools or oscillating edits",
    );
  }

  // Token / context budget exhaustion → context_overflow (before generic incomplete).
  if (TOKEN_BUDGET_RE.test(text) || CONTEXT_OVERFLOW_RE.test(text)) {
    pushUnique(buckets, "context_overflow");
    evidence.push(
      TOKEN_BUDGET_RE.test(text)
        ? "token_budget / context pressure (budget exhaustion)"
        : "Context window / compaction pressure signal",
    );
  }

  if (
    EDIT_MISMATCH_RE.test(text) ||
    hasOnlyFailedMutations(trace) ||
    reasons.some((r) =>
      /File contents mismatch|Missing expected file|forbidden substring|missing required substring/i.test(
        r,
      ),
    )
  ) {
    pushUnique(buckets, "edit_mismatch");
    evidence.push(
      hasOnlyFailedMutations(trace)
        ? "All mutating tool calls failed (patch / edit mismatch)"
        : "Patch / file content mismatch signal",
    );
  }

  // Test failures after an edit → test_regression. When the agent never wrote
  // source files, failing fixture tests are a consequence of an incomplete plan
  // (not a regression introduced by a bad patch) — skip this bucket.
  const attemptedEdit =
    trace.filesWritten.length > 0 ||
    trace.toolCalls.some((c) => MUTATING_TOOLS_RE.test(c.name) && c.ok);
  if (
    attemptedEdit &&
    (TEST_REGRESSION_RE.test(text) ||
      reasons.some((r) => /Command failed \((test|typecheck)\)/i.test(r)))
  ) {
    pushUnique(buckets, "test_regression");
    evidence.push("Compile / typecheck / unit test left failing");
  }

  const mustTouchMissed = reasons.some((r) =>
    /Required path not modified|Required tool not used/i.test(r),
  );
  const exploreOnly = isExploreOnlyZeroEdit(trace);

  // max_turns exhaustion (live stopReason) → incomplete_plan with explicit reason.
  if (MAX_TURNS_RE.test(text)) {
    pushUnique(buckets, "incomplete_plan");
    evidence.push(
      exploreOnly
        ? "max_turns exhausted after explore-only trajectory (no source edits)"
        : "max_turns / turn budget exhausted before acceptance criteria met",
    );
    if (exploreOnly) {
      evidence.push("agent explored without modifying any source file");
    }
  } else if (
    INCOMPLETE_RE.test(text) ||
    mustTouchMissed ||
    reasons.some((r) => /Exceeded maxTurns/i.test(r))
  ) {
    pushUnique(buckets, "incomplete_plan");
    evidence.push("Stopped before verifying acceptance criteria");
  }

  // Explore-only zero-edit only when grader also says must-touch / tools unmet
  // (avoid classifying opaque provider aborts as incomplete_plan).
  if (exploreOnly && mustTouchMissed) {
    pushUnique(buckets, "incomplete_plan");
    if (!evidence.some((e) => /without modifying/i.test(e))) {
      evidence.push("agent explored without modifying any source file");
    }
  }

  // Empty filesWritten + must-touch unmet (even if some non-explore tools ran).
  if (trace.filesWritten.length === 0 && mustTouchMissed) {
    pushUnique(buckets, "incomplete_plan");
    if (!evidence.some((e) => /without modifying|explore-only|max_turns/i.test(e))) {
      evidence.push("agent explored without modifying any source file");
    }
  }

  // Map legacy grader taxonomy if present and still no buckets.
  if (buckets.length === 0 && grade?.failureTaxonomy) {
    pushUnique(buckets, grade.failureTaxonomy);
    evidence.push(`Inherited grader taxonomy: ${grade.failureTaxonomy}`);
  }

  if (buckets.length === 0) {
    pushUnique(buckets, "unknown");
    evidence.push("No specific taxonomy signal matched");
  }

  const primary = pickPrimaryBucket(buckets);
  const confidence: TrajectoryClassification["confidence"] =
    evidence.length >= 2 || buckets.length === 1
      ? "high"
      : buckets.length > 1
        ? "medium"
        : "low";

  return {
    primary,
    allBuckets: TRAJECTORY_FAILURE_PRIORITY.filter((b) => buckets.includes(b)),
    confidence,
    evidence,
    diagnosticExcerpt: diagnosticExcerpt(text),
    fixHint: fixHintFor(primary),
  };
}

/**
 * Classify every failed task in a suite and aggregate a distribution summary.
 */
export function classifySuiteTrajectories(input: {
  tasks: readonly EvalTaskDefinition[];
  traces: readonly EvalRunTrace[];
  grades: readonly EvalGradeResult[];
}): {
  perTask: Readonly<Record<string, TrajectoryClassification | null>>;
  distribution: TrajectoryFailureDistribution;
} {
  const byTrace = new Map(input.traces.map((t) => [t.taskId, t]));
  const byGrade = new Map(input.grades.map((g) => [g.taskId, g]));
  const perTask: Record<string, TrajectoryClassification | null> = {};
  const counts = emptyTrajectoryTaxonomyCounts();
  const fixHints: Partial<Record<FailureTaxonomy, string>> = {};
  let classifiedFailures = 0;

  for (const task of input.tasks) {
    const trace = byTrace.get(task.id);
    const grade = byGrade.get(task.id);
    if (!trace || !grade) {
      perTask[task.id] = null;
      continue;
    }
    const classification = classifyTrajectory({ task, trace, grade });
    perTask[task.id] = classification;
    if (classification) {
      classifiedFailures += 1;
      counts[classification.primary] += 1;
      fixHints[classification.primary] = classification.fixHint;
    }
  }

  const topBuckets = (
    Object.entries(counts) as Array<[FailureTaxonomy, number]>
  )
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([bucket, count]) => ({ bucket, count }));

  return {
    perTask,
    distribution: {
      totalClassified: classifiedFailures,
      counts,
      topBuckets,
      fixHints,
    },
  };
}

/** Map a grader-emitted taxonomy into the trajectory bucket set (identity for V4). */
export function normalizeFailureTaxonomy(
  taxonomy: FailureTaxonomy | null | undefined,
): FailureTaxonomy | null {
  return taxonomy ?? null;
}
