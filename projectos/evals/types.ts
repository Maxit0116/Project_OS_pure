/**
 * Shared types for the deterministic Agent Eval benchmark suite.
 * Scores compare engines offline — they never become user-task acceptance.
 */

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

/** Coding-task suite membership. Stress harness scenarios use `--suite stress`. */
export type EvalTaskSuite = "core" | "endurance";

export type FailureTaxonomy =
  | "patch_mismatch"
  | "context_missing"
  | "typecheck_failed"
  | "test_failed"
  | "tool_error_loop"
  | "timeout"
  | "scope_violation"
  | "other";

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
  commands?: readonly EvalCommandSpec[];
  requiredTools?: readonly string[];
  forbiddenTools?: readonly string[];
  maxTurns?: number;
  /** Consecutive tool failures before classifying tool_error_loop. */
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
}

/** Optional token / cost telemetry captured from live Path A / Path B runners. */
export interface EvalRunTelemetry {
  inputTokens?: number;
  outputTokens?: number;
  totalCostUsd?: number;
  toolCalls?: number;
}

export interface EvalRunTrace {
  taskId: string;
  turns: number;
  durationMs: number;
  toolCalls: readonly EvalToolCallTrace[];
  /** Workspace-relative paths the runner reports writing. */
  filesWritten: readonly string[];
  timedOut?: boolean;
  error?: string;
  /** Optional free-form notes for reports. */
  notes?: string;
  /** Optional usage / cost telemetry from live engines. */
  telemetry?: EvalRunTelemetry;
}

export interface EvalGradeResult {
  taskId: string;
  category: EvalCategory;
  passed: boolean;
  failureTaxonomy: FailureTaxonomy | null;
  reasons: readonly string[];
  turns: number;
  durationMs: number;
  changedPaths: readonly string[];
  telemetry?: EvalRunTelemetry;
}

export interface EvalTaskReport extends EvalGradeResult {
  name: string;
  prompt: string;
}

export interface EvalReportTelemetryTotals {
  inputTokens: number;
  outputTokens: number;
  totalCostUsd: number;
  tasksWithTelemetry: number;
}

export interface EvalReport {
  schemaVersion: 1;
  generatedAt: string;
  runnerId: string;
  total: number;
  passed: number;
  failed: number;
  passAt1: number;
  totalTurns: number;
  totalDurationMs: number;
  avgTurns: number;
  avgDurationMs: number;
  failureTaxonomyCounts: Readonly<Record<FailureTaxonomy, number>>;
  tasks: readonly EvalTaskReport[];
  /** Aggregated token/cost telemetry when runners report it. */
  telemetryTotals?: EvalReportTelemetryTotals;
}

export interface ReportComparison {
  baselineRunnerId: string;
  candidateRunnerId: string;
  baselinePassAt1: number;
  candidatePassAt1: number;
  passAt1Delta: number;
  regressions: readonly string[];
  improvements: readonly string[];
  turnCountDelta: number;
  durationDeltaMs: number;
  topFailureTaxonomy: readonly { taxonomy: FailureTaxonomy; count: number }[];
  /** True when candidate has zero regressions vs baseline. */
  gatePass: boolean;
  gateReasons: readonly string[];
}

export interface EvalAgentRunner {
  readonly id: string;
  runTask(ctx: EvalTaskContext): Promise<EvalRunTrace>;
}
