/**
 * Shared types for AG-08 stuck-loop breaker & hung subprocess watchdog.
 */

/** A single tool-call observation fed into the stuck-loop breaker. */
export interface ToolCallObservation {
  turn: number;
  toolName: string;
  /** Raw tool arguments (normalized before fingerprinting). */
  arguments?: Record<string, unknown>;
  /** True when the tool reported success. */
  ok: boolean;
  /** Tool result / error content (timestamps stripped before fingerprinting). */
  content: string;
  isError?: boolean;
  /**
   * Optional signal that verification / tests advanced (passed assertions grew,
   * diagnostics cleared, etc.). Oscillation detection ignores pairs when this
   * is true.
   */
  testProgress?: boolean;
  /** Paths touched by an edit tool (used for A→B→A oscillation detection). */
  modifiedFiles?: readonly string[];
  /**
   * X8-A: pre-execution JSON-schema validation failure (empty `{}` / missing
   * required field). These are non-executing framing errors — they must not
   * permanently poison the stuck_loop halt path the way genuine infinite
   * execution loops do.
   */
  schemaValidationError?: boolean;
}

export type StuckLoopReason =
  | "repeated_failure"
  | "oscillating_edits"
  | "escalation_exhausted";

export type StuckLoopInterventionKind = "none" | "reflect" | "halt";

export interface StuckLoopDiagnosticReport {
  reason: StuckLoopReason;
  fingerprint: string;
  consecutiveCount: number;
  reflectionCount: number;
  escalationBudget: number;
  recentFingerprints: string[];
  observationCount: number;
  summary: string;
  generatedAt: string;
}

export interface StuckLoopIntervention {
  kind: StuckLoopInterventionKind;
  reason?: StuckLoopReason;
  fingerprint?: string;
  consecutiveCount?: number;
  /** Concrete strategy-switch / reflection system message (reflect only). */
  systemMessage?: string;
  /** Structured halt diagnostic (halt only). */
  diagnosticReport?: StuckLoopDiagnosticReport;
}

export interface StuckLoopBreakerOptions {
  /** Consecutive identical/near-identical failures before first intervention. */
  consecutiveFailureThreshold?: number;
  /**
   * How many reflection interventions are allowed before a graceful halt.
   * Default 1: first stuck → reflect; still stuck after that → halt.
   */
  escalationBudget?: number;
  /** Minimum edit observations in the oscillation window (default 3: A→B→A). */
  oscillationMinSteps?: number;
  /** Max recent fingerprints retained for diagnostics (default 16). */
  historyLimit?: number;
  /** Optional clock override for deterministic diagnostics. */
  now?: () => string;
}

export type ProcessRunMode = "foreground" | "background";

export type ProcessWatchdogStopReason =
  | "exit"
  | "wall_clock"
  | "idle"
  | "abort"
  | "spawn_error";

export type ProcessCleanupMode =
  | "process-group"
  | "direct-child-only"
  | "failed"
  | "not_needed";

export interface ProcessWatchdogOptions {
  command: string;
  args?: readonly string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /**
   * Foreground commands enforce wall-clock + idle timeouts.
   * Background (dev servers / watchers) skip idle timeout by default so
   * intermittent silence does not kill a healthy long-lived process; wall-clock
   * still applies when provided, and AbortSignal always stops the tree.
   */
  mode?: ProcessRunMode;
  /** Hard wall-clock timeout in ms. Required for foreground; optional for background. */
  wallClockTimeoutMs?: number;
  /**
   * Idle stdout/stderr timeout in ms. Required for foreground; ignored for
   * background unless `enforceIdleOnBackground` is true.
   */
  idleTimeoutMs?: number;
  /** When true, background mode still enforces idle timeout. */
  enforceIdleOnBackground?: boolean;
  signal?: AbortSignal;
  /** Grace period between SIGTERM and SIGKILL of the process group. */
  gracePeriodMs?: number;
  /**
   * V16: after the shell/process `'exit'` event, wait this many ms for
   * buffered stdout/stderr to drain before force-reaping the process group
   * and destroying pipes. Defaults to 150ms. Set `0` to skip the drain.
   */
  exitDrainMs?: number;
  maxOutputBytes?: number;
  /** Optional stdin payload (written then stdin closed). */
  stdin?: string | Buffer;
}

export interface ProcessWatchdogResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  idleTimedOut: boolean;
  aborted: boolean;
  reason: ProcessWatchdogStopReason;
  processCleanup: ProcessCleanupMode;
  mode: ProcessRunMode;
  pid?: number;
  /** PIDs still alive after cleanup (should be empty on success). */
  lingeringPids: number[];
  spawnError?: string;
}

export interface ProcessWatchdogHandle {
  readonly pid: number | undefined;
  readonly mode: ProcessRunMode;
  /** Resolves when the process exits or is stopped by the watchdog. */
  readonly result: Promise<ProcessWatchdogResult>;
  /** Graceful stop: SIGTERM → grace → SIGKILL of the process tree. */
  stop(reason?: "abort" | "wall_clock" | "idle"): void;
}
