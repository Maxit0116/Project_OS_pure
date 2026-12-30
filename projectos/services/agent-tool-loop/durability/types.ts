/**
 * Live durability / safety options for AgentToolLoop (V4-1 / AG-07/08/09/11).
 *
 * All features are opt-in; defaults leave existing loop behavior unchanged.
 */

import type { CheckpointStore } from "../checkpoint/store.js";
import type { StuckLoopBreakerOptions } from "../watchdog/types.js";
import type { CommandPolicyDecision } from "../sandbox/command-policy.js";
import type { GitSnapshot, RollbackResult } from "../sandbox/git-snapshot.js";
import type { StuckLoopDiagnosticReport } from "../watchdog/types.js";

/** How CommandSandbox decisions are enforced. */
export type CommandSandboxStrictness =
  /** Classify + emit events only; never block (safest for existing tests). */
  | "observe"
  /**
   * Block hard `deny`. Treat `ask` as allow when the run already has
   * sandbox/policy approval resolved; otherwise block ask.
   */
  | "soft"
  /** Block both `deny` and unresolved `ask`. */
  | "enforce";

export interface AgentToolLoopCheckpointOptions {
  /** Defaults to true when the checkpoint object is provided. */
  enabled?: boolean;
  /**
   * Absolute run state directory. When omitted, uses
   * `<workspaceRoot>/.projectos/runs/<runId>/`.
   */
  stateDirectory?: string;
  /** Inject an existing store (tests). */
  store?: CheckpointStore;
  /**
   * When true, load the latest verified checkpoint for this runId and continue
   * without re-executing completed mutating side effects.
   */
  resume?: boolean;
  /** Optional rollback target before resume (inclusive step). */
  rollbackToStep?: number;
}

export interface AgentToolLoopStuckLoopOptions extends StuckLoopBreakerOptions {
  /** Defaults to true when the stuckLoop object is provided. */
  enabled?: boolean;
}

export interface AgentToolLoopSubprocessWatchdogOptions {
  /** Defaults to true when the subprocessWatchdog object is provided. */
  enabled?: boolean;
  /** Override wall-clock timeout (ms). Defaults to the tool's timeoutMs. */
  wallClockTimeoutMs?: number;
  /** Idle stdout/stderr timeout (ms). Default 30_000. */
  idleTimeoutMs?: number;
  /** SIGTERM→SIGKILL grace period (ms). Default 1_000. */
  gracePeriodMs?: number;
}

export interface AgentToolLoopCommandSandboxOptions {
  /** Defaults to true when the commandSandbox object is provided. */
  enabled?: boolean;
  /**
   * Enforcement strictness. Default `soft` when enabled as `true` /
   * object without strictness — non-breaking for typical eval shells.
   */
  strictness?: CommandSandboxStrictness;
  /**
   * When true, `ask`-tier commands may proceed as allow (still never
   * overrides hard deny).
   */
  approved?: boolean;
}

export interface AgentToolLoopGitSnapshotOptions {
  /** Defaults to true when the gitSnapshot object is provided. */
  enabled?: boolean;
  /** Capture a shadow snapshot before the first turn (default true). */
  captureOnStart?: boolean;
  /**
   * When true, roll the worktree back to the start snapshot if the run ends
   * in failed / stuck_loop / aborted. Default false (expose refs only).
   */
  rollbackOnFailure?: boolean;
  /** Optional fixed snapshot id (tests). */
  snapshotId?: string;
  /** Optional snapshot message. */
  message?: string;
}

export interface ResolvedDurabilityHooks {
  checkpoint: {
    enabled: boolean;
    resume: boolean;
    stateDirectory?: string;
    store?: CheckpointStore;
    rollbackToStep?: number;
  };
  stuckLoop: {
    enabled: boolean;
  } & StuckLoopBreakerOptions;
  subprocessWatchdog: {
    enabled: boolean;
    wallClockTimeoutMs?: number;
    idleTimeoutMs: number;
    gracePeriodMs: number;
  };
  commandSandbox: {
    enabled: boolean;
    strictness: CommandSandboxStrictness;
    approved: boolean;
  };
  gitSnapshot: {
    enabled: boolean;
    captureOnStart: boolean;
    rollbackOnFailure: boolean;
    snapshotId?: string;
    message?: string;
  };
}

export interface AgentToolLoopDurabilityMeta {
  checkpointLastStep?: number;
  resumedFromStep?: number;
  gitSnapshot?: GitSnapshot;
  rollback?: RollbackResult;
  stuckLoopReport?: StuckLoopDiagnosticReport;
  lastCommandSandboxDecision?: CommandPolicyDecision;
}
