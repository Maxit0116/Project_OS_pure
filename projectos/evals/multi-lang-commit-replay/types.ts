/**
 * X2-D — Multi-language real commit-replay benchmark types.
 *
 * A fixture is a mini-repo with a known bugfix commit. The runner reverts
 * production sources to the parent while keeping the fix commit's verification
 * tests, then scores an agent on restoring green verification.
 */

import type {
  EvalBestOfNTelemetry,
  EvalRunTelemetry,
  EvalToolCallTrace,
} from "../types.js";

export type CommitReplayLanguage = "typescript" | "python" | "go" | "rust";

export type CommitReplaySkipReason =
  | "missing-binary"
  | "materialize-failed"
  | "verify-unavailable";

export interface CommitReplayVerifyCommand {
  /** Executable basename or absolute path. */
  command: string;
  args?: readonly string[];
  /** Soft timeout for verification (default 60_000). */
  timeoutMs?: number;
}

export interface CommitReplayFixtureMeta {
  id: string;
  name: string;
  language: CommitReplayLanguage;
  /** Short blind prompt — no file paths or line numbers. */
  prompt: string;
  /**
   * Host binaries required to run verification. When absent, the fixture is
   * skipped (still counts as deterministic offline-runnable when present).
   */
  requiredBinaries: readonly string[];
  verify: CommitReplayVerifyCommand;
  /**
   * Paths treated as verification tests. During replay these are taken from
   * the fix commit while everything else reverts to the parent tree.
   */
  testPathGlobs: readonly string[];
  /** Optional paths that must remain untouched by a correct agent patch. */
  mustNotTouchPaths?: readonly string[];
}

/**
 * In-memory / on-disk representation of a two-commit mini-repo.
 * `parentFiles` = buggy tree; `fixFiles` = fixed tree (superset / overlay).
 */
export interface CommitReplayFixtureDefinition extends CommitReplayFixtureMeta {
  parentFiles: Record<string, string>;
  fixFiles: Record<string, string>;
}

export interface CommitReplayMaterializeResult {
  fixtureId: string;
  workspaceDir: string;
  parentCommit: string;
  fixCommit: string;
  /** HEAD after replay setup (parent sources + fix tests). */
  replayHead: string;
  language: CommitReplayLanguage;
  prompt: string;
  dispose: () => void;
}

export interface CommitReplayEscalationTelemetry {
  /** True when the failure-escalation pipeline was invoked. */
  escalated: boolean;
  /** True when escalation promoted a winner that then passed verify. */
  escalationRecovered: boolean;
  candidateCount?: number;
  winnerStrategy?: string | null;
  primaryKind?: string;
  /**
   * X5-B: candidates attempted (capped at N=2). Equals `candidateCount`
   * when the pipeline ran; 0 when short-circuited.
   */
  escalationsAttempted?: number;
  /**
   * X5-B: 1 when recovery succeeded, else 0.
   */
  escalationsRecovered?: number;
  /**
   * X5-B: tokens spent on failure brief + candidate runs (budget-capped).
   */
  escalationTokens?: number;
  /** X5-B: hard token budget applied to the escalation fan-out. */
  escalationTokenBudgetCap?: number;
}

export interface CommitReplayAgentTrace {
  fixtureId: string;
  durationMs: number;
  filesWritten: string[];
  notes?: string;
  error?: string;
  timedOut?: boolean;
  /**
   * X4-B: agent turn count forwarded from EvalRunTrace / AgentToolLoopResult.
   * When omitted, grade adapters default to 1.
   */
  turns?: number;
  /** Structured stop reason forwarded from live eval runners. */
  stopReason?: string;
  /**
   * X4-B: token/cost/x2Adoption telemetry forwarded from EvalRunTrace
   * (populated by deepseek / tool-loop runners via telemetryFromToolLoopResult).
   */
  telemetry?: EvalRunTelemetry;
  /**
   * X7-B: tool-call summary forwarded from EvalRunTrace so multi-lang
   * trajectories persist `toolCalls` (name / ok / path|command) like TS suites.
   */
  toolCalls?: readonly EvalToolCallTrace[];
  /** Optional Best-of-N accounting when the live runner used BoN. */
  bestOfN?: EvalBestOfNTelemetry;
}

export interface CommitReplayAgentContext {
  fixture: CommitReplayFixtureMeta;
  workspaceDir: string;
  prompt: string;
  signal?: AbortSignal;
}

export interface CommitReplayAgentRunner {
  id: string;
  runTask(ctx: CommitReplayAgentContext): Promise<CommitReplayAgentTrace>;
}

export interface CommitReplayVerifyResult {
  ok: boolean;
  skipped: boolean;
  skipReason?: CommitReplaySkipReason;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  command: string;
  args: string[];
}

export interface CommitReplayGradeResult {
  fixtureId: string;
  language: CommitReplayLanguage;
  passed: boolean;
  skipped: boolean;
  skipReason?: CommitReplaySkipReason;
  reasons: string[];
  verify: CommitReplayVerifyResult;
  baselineFailed: boolean;
  trace: CommitReplayAgentTrace;
  /** X4-B: present when `--escalate-on-fail` was enabled for the suite. */
  escalation?: CommitReplayEscalationTelemetry;
}

export interface CommitReplaySuiteResult {
  runnerId: string;
  grades: CommitReplayGradeResult[];
  passed: number;
  failed: number;
  skipped: number;
  /** Echo of the suite escalate-on-fail flag (default false). */
  escalateOnFail?: boolean;
}
