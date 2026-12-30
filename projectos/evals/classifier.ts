/**
 * AG-14: Deterministic trajectory failure-taxonomy classifier.
 *
 * Analyzes failed / degraded eval trajectories and maps root causes into
 * structured taxonomy buckets with multi-failure prioritization and fix hints.
 */

import type {
  EvalGradeResult,
  EvalRunTrace,
  EvalTaskDefinition,
  FailureTaxonomy,
  TrajectoryClassification,
  TrajectoryFailureDistribution,
} from "./types.js";

/** Priority order for multi-failure primary selection (most actionable root cause first). */
export const TRAJECTORY_FAILURE_PRIORITY: readonly FailureTaxonomy[] = [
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

const CONTEXT_OVERFLOW_RE =
  /context\s*(overflow|window|limit|full)|compaction|compacted|truncated\s*(prompt|context)|token\s*limit|dropped\s*(requirement|criteria)|summarizer\s*drop/i;
const EDIT_MISMATCH_RE =
  /patch\s*(mismatch|failed|error)|search[_\s-]?replace|anchor\s*(not\s*found|mismatch)|malformed\s*(diff|patch)|hunk\s*failed|edit_patch.*fail|fuzzy\s*match\s*fail|ENOENT.*patch/i;
const STUCK_LOOP_RE =
  /stuck\s*loop|identical\s*failure|repeated\s*(tool|edit)|oscillat|tool_error_loop|loop\s*breaker|no\s*progress/i;
const TEST_REGRESSION_RE =
  /typecheck|tsc\b|test_failed|tests?\s*failed|assert(ion)?\s*fail|compile\s*error|vitest|jest|exit\s*[1-9]/i;
const PERMISSION_RE =
  /permission\s*denied|EACCES|EPERM|sandbox|path\s*(escape|acl|policy)|command\s*(denied|blocked|not\s*allowed)|scope_violation|forbidden\s*(path|tool)/i;
const TIMEOUT_RE =
  /timed?\s*out|timeout|watchdog|hung\s*(process|subprocess)|wall[- ]?clock|Exceeded task timeout|SIGKILL|process\s*group\s*kill/i;
const INCOMPLETE_RE =
  /required\s*(path|tool)\s*not|not\s*modified|stopped\s*early|acceptance\s*criteria|maxTurns|incomplete|missing\s*required/i;

export function emptyTrajectoryTaxonomyCounts(): Record<FailureTaxonomy, number> {
  return {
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

function hasToolErrorLoop(trace: EvalRunTrace, maxConsecutive: number): boolean {
  let streak = 0;
  for (const call of trace.toolCalls) {
    if (!call.ok) {
      streak += 1;
      if (streak >= maxConsecutive) return true;
    } else {
      streak = 0;
    }
  }
  return false;
}

function hasOscillatingEdits(trace: EvalRunTrace): boolean {
  const writes = trace.toolCalls.filter(
    (c) =>
      c.path &&
      /^(write_file|edit_patch|apply_patch|search_replace|Edit|Write)$/i.test(c.name),
  );
  if (writes.length < 4) return false;
  const recent = writes.slice(-6).map((c) => `${c.name}:${c.path ?? ""}:${c.ok ? "ok" : "err"}`);
  const unique = new Set(recent);
  // Oscillation: many writes but few unique path/outcome pairs (A/B flip-flop).
  return unique.size <= Math.max(2, Math.floor(recent.length / 2));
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

  // Runner never executed (missing CLI / auth) — do not let downstream
  // file/test grade noise override the unavailable root cause.
  if (/unavailable on PATH|not on PATH|adapter unavailable|runner unavailable/i.test(text)) {
    return {
      primary: "unknown",
      allBuckets: ["unknown"],
      confidence: "high",
      evidence: ["Runner/engine unavailable — trajectory never executed"],
      diagnosticExcerpt: diagnosticExcerpt(text),
      fixHint: fixHintFor("unknown"),
    };
  }

  if (trace.timedOut || TIMEOUT_RE.test(text)) {
    pushUnique(buckets, "timeout_or_hang");
    evidence.push("Timeout / hang signal in trace or reasons");
  }

  if (PERMISSION_RE.test(text)) {
    pushUnique(buckets, "permission_denied");
    evidence.push("Sandbox / path / command permission signal");
  }

  const maxConsecutive = task.grading.maxConsecutiveToolErrors ?? 3;
  if (
    hasToolErrorLoop(trace, maxConsecutive) ||
    hasOscillatingEdits(trace) ||
    STUCK_LOOP_RE.test(text)
  ) {
    pushUnique(buckets, "stuck_loop");
    evidence.push("Repeated failing tools or oscillating edits");
  }

  if (CONTEXT_OVERFLOW_RE.test(text)) {
    pushUnique(buckets, "context_overflow");
    evidence.push("Context window / compaction pressure signal");
  }

  if (
    EDIT_MISMATCH_RE.test(text) ||
    reasons.some((r) => /File contents mismatch|Missing expected file|forbidden substring|missing required substring/i.test(r))
  ) {
    pushUnique(buckets, "edit_mismatch");
    evidence.push("Patch / file content mismatch signal");
  }

  if (
    TEST_REGRESSION_RE.test(text) ||
    reasons.some((r) => /Command failed \((test|typecheck)\)/i.test(r))
  ) {
    pushUnique(buckets, "test_regression");
    evidence.push("Compile / typecheck / unit test left failing");
  }

  if (
    INCOMPLETE_RE.test(text) ||
    reasons.some((r) =>
      /Required path not modified|Required tool not used|Exceeded maxTurns/i.test(r),
    )
  ) {
    pushUnique(buckets, "incomplete_plan");
    evidence.push("Stopped before verifying acceptance criteria");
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
    evidence.length >= 2 || buckets.length === 1 ? "high" : buckets.length > 1 ? "medium" : "low";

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
