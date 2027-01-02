/**
 * Shared types for the deterministic Agent Eval benchmark suite.
 * Scores compare engines offline — they never become user-task acceptance.
 */

import type {
  EvalX2AdoptionTelemetry,
  EvalX2AdoptionTotals,
  EvalX3AdoptionTelemetry,
} from "./x2-adoption-telemetry.js";

export type { EvalX2AdoptionTelemetry, EvalX2AdoptionTotals, EvalX3AdoptionTelemetry };

export type EvalCategory =
  | "bugfix"
  | "feature"
  | "refactor"
  | "self_heal"
  | "multi_turn"
  | "tool_use"
  /** Long-horizon multi-file endurance (AG-13). */
  | "endurance"
  /** Crash / checkpoint resume fault-injection (AG-13). */
  | "fault_injection"
  /** Stuck-loop / hung-subprocess adversarial (AG-13). */
  | "adversarial"
  /** Parallel worktree isolation + rollback stress (AG-13). */
  | "worktree_stress";

/**
 * Coding-task suite membership.
 * Stress harness uses `--suite stress`; multi-lang commit-replay uses
 * `--suite multi-lang-commit-replay` (both are non-coding-task harnesses).
 */
export type EvalTaskSuite =
  | "core"
  | "endurance"
  | "realworld"
  | "self-repo"
  | "large-repo"
  | "real-repo-replay"
  | "runtime-fullstack"
  | "hard-engineering"
  | "tier3-engineering"
  | "x5b-hard-regressions"
  | "hard-runtime-regressions"
  | "hard-architecture-refactor"
  | "hard-polyglot-and-spec-contract"
  | "multi-lang-commit-replay";

/**
 * V4 / AG-14 trajectory failure taxonomy buckets.
 * Deterministic classifier + grader share this vocabulary.
 *
 * X10-D adds `provider_quota_error` for HTTP 402 / Insufficient Balance /
 * HTTP 401 / fatal quota exhaustion — excluded from capability Pass@1.
 */
export type FailureTaxonomy =
  | "provider_quota_error"
  | "context_overflow"
  | "edit_mismatch"
  | "stuck_loop"
  | "test_regression"
  | "permission_denied"
  | "timeout_or_hang"
  | "incomplete_plan"
  | "unknown";

export interface EvalFileAssertion {
  /** Workspace-relative path. */
  path: string;
  contains?: readonly string[];
  notContains?: readonly string[];
  /** Exact file contents (UTF-8). */
  equals?: string;
}

export interface EvalCommandSpec {
  /** Executable (must be local; no network). */
  command: string;
  args?: readonly string[];
  /** Classify failure when exit !== 0. */
  kind: "test" | "typecheck" | "other";
  timeoutMs?: number;
}

export interface EvalGradingSpec {
  fileAssertions?: readonly EvalFileAssertion[];
  /** Paths that must be modified relative to the fixture snapshot. */
  mustTouchPaths?: readonly string[];
  /** Paths that must remain byte-identical to the fixture. */
  mustNotTouchPaths?: readonly string[];
  /**
   * Minimum number of files that must differ from the fixture snapshot.
   * Use instead of brittle exact `mustTouchPaths` lists when any valid
   * multi-file fix should pass (behavioral commands still decide correctness).
   */
  minChangedPaths?: number;
  commands?: readonly EvalCommandSpec[];
  requiredTools?: readonly string[];
  forbiddenTools?: readonly string[];
  maxTurns?: number;
  /** Consecutive tool failures before classifying stuck_loop. */
  maxConsecutiveToolErrors?: number;
}

export interface EvalTaskDefinition {
  id: string;
  name: string;
  category: EvalCategory;
  /**
   * Suite membership for CLI `--suite` filtering.
   * Defaults to `["core"]` when omitted (keeps CI on the fast 22-task set).
   */
  suites?: readonly EvalTaskSuite[];
  /** Primary user prompt for turn 1. */
  prompt: string;
  /** Additional prompts for multi-turn tasks (applied after turn 1). */
  followUps?: readonly string[];
  /**
   * Directory name under `evals/tasks/fixtures/<fixtureId>/`.
   * Defaults to `id` when omitted.
   */
  fixtureId?: string;
  /**
   * Directory name under `evals/tasks/expected/<expectedId>/` with corrected files.
   * Used by the mock-reference runner and as a grading oracle for equals checks.
   * Defaults to `id` when omitted.
   */
  expectedId?: string;
  grading: EvalGradingSpec;
  timeoutMs?: number;
}

export interface EvalTaskContext {
  task: EvalTaskDefinition;
  /** Absolute path to an isolated temp workspace (fixture copy). */
  workspaceDir: string;
  signal?: AbortSignal;
}

export interface EvalToolCallTrace {
  name: string;
  ok: boolean;
  error?: string;
  path?: string;
  /**
   * Tool arguments when available (used by stuck_loop identical-call detection).
   * Stable JSON-serializable object; omitted when the runner cannot recover args.
   */
  args?: Record<string, unknown>;
  /**
   * Path C V17: wall-clock duration of the tool execution in milliseconds.
   * Propagated into TrajectoryStore `durationMs` (was hard-coded 0 in V16).
   */
  durationMs?: number;
  /**
   * Path C V17: redacted, bounded preview of tool stdout/result content for
   * TrajectoryStore `outputPreview` (was mostly empty in V16).
   */
  outputPreview?: string;
}

/**
 * Conditional Best-of-N telemetry attached to every BoN-enabled task
 * (passing and failing alike).
 */
export interface EvalBestOfNTelemetry {
  maxAttempts: number;
  attemptsRun: number;
  escalated: boolean;
  winnerIndex: number;
  winnerPassed: boolean;
  /** True when a later attempt rescued a failed earlier attempt. */
  rescued: boolean;
}

/**
 * Post-edit DiffVerifier counters captured from AgentToolLoop
 * `post_edit_verifier` events (V9-4 eval telemetry).
 */
export interface EvalVerifierMetrics {
  /** Deterministic / clean-context verification invocations. */
  checksRun: number;
  /** Verifications that reported failure (needs repair). */
  failuresCaught: number;
  /** Repair rounds that later reached `approved`. */
  repairsSucceeded: number;
  /** Typecheck steps skipped (no tsconfig / unavailable). */
  tscSkippedCount: number;
  /** Alias: verifier was armed and at least one check ran. */
  triggered: number;
  /** Alias: repair_injected event count. */
  repaired: number;
  /** Alias of tscSkippedCount for report consumers. */
  tscSkipped: number;
  /** Last skipped-reason note when typecheck was skipped. */
  skippedReason?: string;
}

/** Optional token / cost telemetry captured from live Path A / Path B runners. */
export interface EvalRunTelemetry {
  inputTokens?: number;
  outputTokens?: number;
  /**
   * Convenience total = inputTokens + outputTokens when both are known.
   * Populated by {@link telemetryFromToolLoopResult} / multi-lang adapters so
   * A/B scorecards never see "0 total tokens" when usage was recorded.
   */
  totalTokens?: number;
  totalCostUsd?: number;
  toolCalls?: number;
  /**
   * Prompt-cache hit tokens aggregated across turns
   * (DeepSeek `usage.prompt_cache_hit_tokens` or OpenAI
   * `usage.prompt_tokens_details.cached_tokens`).
   */
  promptCacheHitTokens?: number;
  /**
   * Alias of {@link promptCacheHitTokens} / AgentToolLoop
   * `usage.cacheReadInputTokens` for multi-lang / scorecard consumers.
   */
  cacheReadTokens?: number;
  /** Hit rate = promptCacheHitTokens / inputTokens (0..1) when inputTokens > 0. */
  cacheHitRate?: number;
  /** Post-edit verifier counters for this task run. */
  verifierMetrics?: EvalVerifierMetrics;
  /** Path C V13-3 / V14-1: `explore_codebase` invocations this run. */
  exploreCalls?: number;
  /**
   * Path C V13-3 / V14-1: sum of explore-child input+output tokens
   * (transparent subagent cost for A/B scorecards).
   */
  subagentTokens?: number;
  /** Path C V14-1: zero-diff finish nudges injected (0 or 1). */
  zeroDiffNudgesTriggered?: number;
  /** V21: dead-end circuit-breaker pivots / hard-blocks this run. */
  deadEndBreakerTriggers?: number;
  /** V24 Path #3: git-native dead-end rollbacks this run (0 or 1). */
  deadEndRollbacks?: number;
  /**
   * V26: dead-end rollback backend armed for this run
   * (`git` | `snapshot` | `disabled`).
   */
  rollbackBackend?: "git" | "snapshot" | "disabled";
  /** V21: behavioral-verification nudges injected this run (0 or 1). */
  behavioralNudges?: number;
  /**
   * V27/V27.1: count of tool-output stubs created by long-horizon
   * KV-safe context compaction this run.
   */
  compactedToolOutputs?: number;
  /**
   * V27/V27.1: approximate characters saved by long-horizon context
   * compaction this run.
   */
  compactedCharsSaved?: number;
  /**
   * V29 / V28 Track B: true when clean-context architectural diagnosis was
   * injected after a dead-end rollback.
   */
  rollbackDiagnosisUsed?: boolean;
  /**
   * V29 Track A: cross-file `[TS Diagnostics]` caller lines surfaced
   * (post compact/debounce) across edit_file/write_file this run.
   */
  crossFileDiagnosticsSurfaced?: number;
  /**
   * V29 Track A: `[Import Cycle]` lines surfaced this run.
   */
  importCycleDiagnosticsSurfaced?: number;
  /**
   * V30 Track A: best-checkpoint restores this run (destructive HEAD amnesia
   * mitigation). Defaults to 0 when absent.
   */
  bestCheckpointRestores?: number;
  /**
   * V30 Track A: zero-edit guard interventions this run (analysis paralysis).
   * Defaults to 0 when absent.
   */
  zeroEditGuardTriggers?: number;
  /**
   * V30 Track A: pre-finish gate interventions this run (premature finish
   * missing prompt-named files / dirty-since-last-test). Defaults to 0 when
   * absent.
   */
  preFinishGateTriggers?: number;
  /**
   * V30 Track B: smart test-hang watchdog kills this run. Defaults to 0 when
   * absent.
   */
  testHangKills?: number;
  /**
   * V30 Track B: source-file mutations accounted via bash (bypass of edit
   * tracking). Defaults to 0 when absent.
   */
  bashMutationEdits?: number;
  /** V21 Path #4: SPEC/contract verifier counters. */
  specVerifier?: {
    checks: number;
    catches: number;
    repairs: number;
  };
  /**
   * Path C V22: heterogeneous fast/flagship per-tier token/call/latency
   * breakdown for exact Pareto Frontier reports.
   */
  tierUsage?: {
    fast: {
      calls: number;
      inputTokens: number;
      outputTokens: number;
      latencyMs: number;
    };
    flagship: {
      calls: number;
      inputTokens: number;
      outputTokens: number;
      latencyMs: number;
    };
  };
  /**
   * X3-B / X2-A: adoption counters from AgentToolLoopResult.x2Adoption.
   * Omitted on older runners / trajectories (backward compatible).
   */
  x2Adoption?: EvalX2AdoptionTelemetry;
  /**
   * X3-B: optional forward-compat X3 counter bag when present on loop results.
   */
  x3Adoption?: EvalX3AdoptionTelemetry;
  /**
   * X4-B: true when `--escalate-on-fail` invoked the failure-escalation
   * pipeline after primary verification failed.
   */
  escalated?: boolean;
  /**
   * X4-B: true when escalation recovered a previously-failing primary
   * (winner promoted and post-escalation verify passed).
   */
  escalationRecovered?: boolean;
  /**
   * X5-B: number of Best-of-N escalation candidates attempted (capped at N=2).
   * 0 when escalation was not armed / not invoked.
   */
  escalationsAttempted?: number;
  /**
   * X5-B: count of escalation recoveries for this task (0 or 1).
   */
  escalationsRecovered?: number;
  /**
   * X5-B: tokens spent inside the failure-escalation pipeline (failure brief
   * + candidate runs), subject to the eval-side token budget cap.
   */
  escalationTokens?: number;
  /**
   * X6-B / X5-D: adaptive turn-budget compaction applications this run.
   * Duck-typed from AgentToolLoopResult once X6-A lands (optional).
   */
  adaptiveComped?: number;
  /**
   * X6-B / X5-D: approximate characters saved by adaptive compaction.
   */
  adaptiveCharsSaved?: number;
  /**
   * X6-B: A→B→A edit oscillation breaker blocks this run.
   */
  oscillationBlocks?: number;
  /**
   * X6-B / X5-C: RuntimeVerifier invocations via the capability bridge.
   */
  runtimeVerifyTriggers?: number;
  /**
   * X6-B / X5-C: SymbolGraph impact / pivot lookups this run.
   */
  symbolGraphPivots?: number;
  /**
   * X6-B / X5-A: protected-path bash auto-reverts this run.
   */
  protectedFileReverts?: number;
  /**
   * X7-A/X7-B: CleanContextDiffVerifier / clean-context critic invocations.
   * Duck-typed from AgentToolLoopResult once X7-A lands; omit or 0 before.
   */
  cleanContextCriticTriggers?: number;
  /**
   * X14 / X14.1: true when terminal last-green snapshot restore ran.
   */
  lastGreenRestored?: boolean;
  /**
   * X14: terminal last-green snapshot restore count.
   */
  lastGreenTerminalRestores?: number;
  /**
   * X14: mid-loop requirement-coverage gap nudges.
   */
  midLoopCoverageNudges?: number;
  /**
   * X14: post-green ad-hoc / probe failure wrap-up nudges.
   */
  postGreenAdhocNudges?: number;
  /**
   * X14: TS2307 / TS2552 missing-types pivot hints.
   */
  missingTypesPivots?: number;
  /**
   * X14.1: cross-file single-file tunnel-vision pivot nudges.
   */
  crossFileTunnelPivots?: number;
}

/**
 * Soft / structured stop reasons that must NOT fail grading by themselves.
 * Workspace assertions still decide Pass@1 (live DeepSeek false-failure fix).
 */
export const NON_FATAL_EVAL_STOP_REASONS = [
  "max_turns",
  "token_budget",
  /** V15-1 canonical alias of token_budget (KV-cache-aware ceiling). */
  "budget_exceeded",
] as const;

export type NonFatalEvalStopReason =
  (typeof NON_FATAL_EVAL_STOP_REASONS)[number];

export function isNonFatalEvalStopReason(
  reason: string | undefined | null,
): reason is NonFatalEvalStopReason {
  return (
    typeof reason === "string" &&
    (NON_FATAL_EVAL_STOP_REASONS as readonly string[]).includes(reason)
  );
}

export interface EvalRunTrace {
  taskId: string;
  /**
   * Turns counted for grading / maxTurns. For Best-of-N this is the
   * **winning candidate's** turn count (not the sum across attempts).
   */
  turns: number;
  /**
   * Sum of turns across every Best-of-N attempt (diagnostic only; not
   * compared against maxTurns).
   */
  totalTurnsAcrossAttempts?: number;
  durationMs: number;
  toolCalls: readonly EvalToolCallTrace[];
  /** Workspace-relative paths the runner reports writing. */
  filesWritten: readonly string[];
  /**
   * Path C V17: resolved model id for this run (e.g. `deepseek-chat`,
   * `deepseek-reasoner`, Grok Build model). Used by TrajectoryStore so
   * `--save-trajectories` does not fall back to `"unknown"` when `--model`
   * was omitted from the CLI.
   */
  model?: string;
  timedOut?: boolean;
  error?: string;
  /**
   * Structured AgentToolLoop / runner stop reason.
   * Canonical V15-1 set: `completed` | `max_turns` | `budget_exceeded` |
   * `aborted` | `error` (plus diagnostic aliases like `wall_clock`).
   * Soft budget stops are recorded here without setting `error`.
   */
  stopReason?: string;
  /** Optional free-form notes for reports. */
  notes?: string;
  /** Optional usage / cost telemetry from live engines. */
  telemetry?: EvalRunTelemetry;
  /** Best-of-N accounting (present on every BoN-enabled task). */
  bestOfN?: EvalBestOfNTelemetry;
}

/** Per-task trajectory classification produced by the AG-14 classifier. */
export interface TrajectoryClassification {
  primary: FailureTaxonomy;
  /** All matched buckets, ordered by TRAJECTORY_FAILURE_PRIORITY. */
  allBuckets: readonly FailureTaxonomy[];
  confidence: "high" | "medium" | "low";
  evidence: readonly string[];
  diagnosticExcerpt: string;
  fixHint: string;
}

export interface TrajectoryFailureDistribution {
  totalClassified: number;
  counts: Readonly<Record<FailureTaxonomy, number>>;
  topBuckets: readonly { bucket: FailureTaxonomy; count: number }[];
  fixHints: Readonly<Partial<Record<FailureTaxonomy, string>>>;
}

export interface EvalGradeResult {
  taskId: string;
  category: EvalCategory;
  passed: boolean;
  failureTaxonomy: FailureTaxonomy | null;
  reasons: readonly string[];
  turns: number;
  /** Sum of turns across Best-of-N attempts (diagnostic). */
  totalTurnsAcrossAttempts?: number;
  durationMs: number;
  changedPaths: readonly string[];
  /**
   * V15-1: structured stop reason propagated from {@link EvalRunTrace}
   * into JSON/Markdown eval reports (`completed` | `max_turns` |
   * `budget_exceeded` | `aborted` | `error` | …).
   */
  stopReason?: string;
  telemetry?: EvalRunTelemetry;
  /** Best-of-N accounting mirrored from the run trace. */
  bestOfN?: EvalBestOfNTelemetry;
  /** Rich trajectory classification (null when passed). */
  trajectoryClassification?: TrajectoryClassification | null;
  /**
   * X10-D: true when the failure is a provider quota / auth exhaustion
   * (`provider_quota_error`). Flagged as `invalid_due_to_quota` in reports
   * and excluded from capability Pass@1 scoring.
   */
  invalidDueToQuota?: boolean;
}

export interface EvalTaskReport extends EvalGradeResult {
  name: string;
  prompt: string;
}

export interface EvalReportTelemetryTotals {
  inputTokens: number;
  outputTokens: number;
  /** Suite-level input+output token sum (explicit for scorecards). */
  totalTokens?: number;
  totalCostUsd: number;
  tasksWithTelemetry: number;
  /** Suite-level sum of prompt-cache hit tokens. */
  promptCacheHitTokens: number;
  /** Suite-level alias of promptCacheHitTokens (X4-B). */
  cacheReadTokens?: number;
  /** Suite-level cache hit rate (promptCacheHitTokens / inputTokens). */
  cacheHitRate: number;
  /** X4-B: tasks that ran failure escalation. */
  escalatedTasks?: number;
  /** X4-B: tasks recovered by failure escalation. */
  escalationRecoveredTasks?: number;
  /** X5-B: suite sum of escalation candidates attempted. */
  escalationsAttempted?: number;
  /** X5-B: suite sum of escalation recoveries. */
  escalationsRecovered?: number;
  /** X5-B: suite sum of escalation pipeline tokens. */
  escalationTokens?: number;
  /** X6-B: suite sum of adaptive compaction applications. */
  adaptiveComped?: number;
  /** X6-B: suite sum of adaptive compaction chars saved. */
  adaptiveCharsSaved?: number;
  /** X6-B: suite sum of oscillation breaker blocks. */
  oscillationBlocks?: number;
  /** X6-B: suite sum of RuntimeVerifier triggers. */
  runtimeVerifyTriggers?: number;
  /** X6-B: suite sum of SymbolGraph pivots. */
  symbolGraphPivots?: number;
  /** X6-B: suite sum of protected-file bash reverts. */
  protectedFileReverts?: number;
  /** Suite-level DiffVerifier counters. */
  verifierMetrics: EvalVerifierMetrics;
  /** Suite-level `explore_codebase` call count (Path C V14-1). */
  exploreCalls?: number;
  /** Suite-level explore-child token sum (Path C V14-1). */
  subagentTokens?: number;
  /** Suite-level zero-diff finish nudges (Path C V14-1). */
  zeroDiffNudgesTriggered?: number;
  /** Suite-level V21 dead-end circuit-breaker triggers. */
  deadEndBreakerTriggers?: number;
  /** Suite-level V24 Path #3 dead-end rollbacks. */
  deadEndRollbacks?: number;
  /**
   * V26: representative rollback backend across tasks that reported one
   * (last non-undefined wins when aggregating).
   */
  rollbackBackend?: "git" | "snapshot" | "disabled";
  /** Suite-level V21 behavioral nudges. */
  behavioralNudges?: number;
  /** Suite-level V27 long-horizon compaction stub count. */
  compactedToolOutputs?: number;
  /** Suite-level V27 long-horizon compaction chars saved. */
  compactedCharsSaved?: number;
  /** Suite-level V29/V28 Track B: tasks that used rollback diagnosis. */
  rollbackDiagnosisUsed?: number;
  /** Suite-level V29 Track A: cross-file diagnostic lines surfaced. */
  crossFileDiagnosticsSurfaced?: number;
  /** Suite-level V29 Track A: import-cycle diagnostic lines surfaced. */
  importCycleDiagnosticsSurfaced?: number;
  /** Suite-level V30 Track A: best-checkpoint restores. */
  bestCheckpointRestores?: number;
  /** Suite-level V30 Track A: zero-edit guard interventions. */
  zeroEditGuardTriggers?: number;
  /** Suite-level V30 Track A: pre-finish gate interventions. */
  preFinishGateTriggers?: number;
  /** Suite-level V30 Track B: test-hang watchdog kills. */
  testHangKills?: number;
  /** Suite-level V30 Track B: bash-accounted source mutations. */
  bashMutationEdits?: number;
  /**
   * X7-B: suite sum of clean-context critic triggers (0 when absent /
   * pre-X7-A).
   */
  cleanContextCriticTriggers?: number;
  /** Suite-level V21 SPEC/contract verifier counters. */
  specVerifier?: {
    checks: number;
    catches: number;
    repairs: number;
  };
  /**
   * X3-B: suite-level X2 adoption aggregates (sums + rate denominators).
   * Omitted when no task reported x2Adoption.
   */
  x2Adoption?: EvalX2AdoptionTotals;
  /**
   * X3-B: merged optional X3 counter bag across tasks (when present).
   */
  x3Adoption?: EvalX3AdoptionTelemetry;
}

export interface EvalReport {
  schemaVersion: 1 | 2;
  generatedAt: string;
  runnerId: string;
  total: number;
  passed: number;
  failed: number;
  /**
   * Capability Pass@1. X10-D: denominator excludes tasks flagged
   * `invalid_due_to_quota` / `provider_quota_error` so quota outages do not
   * pollute regression scoring.
   */
  passAt1: number;
  /**
   * Pass@k for the configured k (defaults to k=1 → same as Pass@1 for
   * single-attempt suites).
   */
  passAtK: number;
  /** k used for passAtK (default 1). */
  passAtKValue: number;
  totalTurns: number;
  totalDurationMs: number;
  avgTurns: number;
  avgDurationMs: number;
  failureTaxonomyCounts: Readonly<Record<FailureTaxonomy, number>>;
  tasks: readonly EvalTaskReport[];
  /** Aggregated token/cost telemetry when runners report it. */
  telemetryTotals?: EvalReportTelemetryTotals;
  /** Suite-level trajectory failure distribution (AG-14). */
  failureDistribution?: TrajectoryFailureDistribution;
  /**
   * X10-D: count of tasks invalidated by provider quota / auth errors
   * (excluded from Pass@1 denominator).
   */
  invalidDueToQuotaCount?: number;
  /**
   * X10-D: true when the suite aborted remaining tasks after a fatal
   * provider quota / auth error (fail-fast).
   */
  abortedDueToQuota?: boolean;
}

/** Configurable thresholds for the AG-14 regression gate. */
export interface RegressionGateThresholds {
  /** Max allowed absolute Pass@1 drop (fraction, e.g. 0.05 = 5pp). Default 0. */
  maxPassAt1Drop?: number;
  /** Max allowed absolute Pass@k drop (fraction). Default 0. */
  maxPassAtKDrop?: number;
  /** Max allowed increase in average turns. Default +Infinity (disabled). */
  maxAvgTurnsIncrease?: number;
  /** Max candidate/baseline total-token ratio. Default +Infinity (disabled). */
  maxTokenIncreaseRatio?: number;
  /** Max candidate/baseline cost ratio. Default +Infinity (disabled). */
  maxCostIncreaseRatio?: number;
  /** Fail when any previously-passing task now fails. Default true. */
  requireNoTaskRegressions?: boolean;
  /**
   * Buckets that fail the gate when they appear in the candidate but were
   * zero in the baseline.
   */
  criticalBuckets?: readonly FailureTaxonomy[];
  /** Per-bucket cap on count growth (candidate − baseline). */
  maxNewFailuresPerBucket?: Readonly<Partial<Record<FailureTaxonomy, number>>>;
}

export interface RegressionGateResult {
  passed: boolean;
  reasons: readonly string[];
  thresholds: RegressionGateThresholds;
  passAt1Drop: number;
  passAtKDrop: number;
  turnCountDelta: number;
  tokenRatio: number;
  costRatio: number;
  failureTaxonomyDelta: Readonly<Record<FailureTaxonomy, number>>;
  newCriticalBuckets: readonly FailureTaxonomy[];
}

export interface ReportComparison {
  baselineRunnerId: string;
  candidateRunnerId: string;
  baselinePassAt1: number;
  candidatePassAt1: number;
  passAt1Delta: number;
  baselinePassAtK: number;
  candidatePassAtK: number;
  passAtKDelta: number;
  regressions: readonly string[];
  improvements: readonly string[];
  turnCountDelta: number;
  durationDeltaMs: number;
  topFailureTaxonomy: readonly { taxonomy: FailureTaxonomy; count: number }[];
  failureTaxonomyDelta: Readonly<Record<FailureTaxonomy, number>>;
  /** True when candidate satisfies the applied regression-gate thresholds. */
  gatePass: boolean;
  gateReasons: readonly string[];
  gate?: RegressionGateResult;
}

export interface EvalAgentRunner {
  readonly id: string;
  runTask(ctx: EvalTaskContext): Promise<EvalRunTrace>;
}
