/**
 * Milestone X4-D — Adapter health prober with recent-failure circuit breaker.
 *
 * Combines live binary availability (`probe*`) with a sliding-window failure
 * record so DualEngineRoutingPolicy can soft-exclude adapters that recently
 * timed out, crashed, or stalled — without permanently blacklisting them.
 */

import {
  DualEngineRoutingPolicy,
  NATIVE_LOOP_ENGINE,
  type DualEngineId,
  type EngineHealthSnapshot,
} from "../role-model-router.js";
import {
  ACP_DEFAULT_COMMAND,
  CLAUDE_CODE_COMMAND,
  CODEX_COMMAND,
  probeAcp,
  probeClaudeCode,
  probeCodex,
  whichOnPath,
  type WhichImpl,
} from "./probe.js";
import {
  ACP_RUNTIME_ID,
  BUILTIN_TOOL_LOOP_RUNTIME_ID,
  CLAUDE_CODE_RUNTIME_ID,
  CODEX_RUNTIME_ID,
  type CodingEngineId,
  type RuntimeProbeResult,
  type RuntimeRunResult,
} from "./types.js";

/** Failure kinds that trip the circuit breaker. */
export type AdapterFailureKind =
  | "timeout"
  | "crash"
  | "stall"
  | "spawn_error"
  | "fatal_stream"
  | "unknown";

export interface AdapterFailureRecord {
  engine: DualEngineId;
  kind: AdapterFailureKind;
  atMs: number;
  detail?: string;
}

export interface AdapterHealthProberOptions {
  which?: WhichImpl;
  acpCommand?: string;
  /**
   * Sliding window for recent failures (default 60_000ms). Failures older than
   * this no longer reduce health / availability soft-flags.
   */
  failureWindowMs?: number;
  /**
   * Number of recent failures inside the window that open the circuit
   * (default 2). Open circuit → `available: false` for external CLIs so the
   * dual-engine policy fails over.
   */
  openAfterFailures?: number;
  /** Clock injection for deterministic tests. */
  now?: () => number;
  /** Optional DualEngineRoutingPolicy instance (defaults to a fresh one). */
  policy?: DualEngineRoutingPolicy;
}

export interface AdapterHealthSnapshot extends EngineHealthSnapshot {
  /** Underlying binary probe when applicable. */
  probe?: RuntimeProbeResult;
  /** Recent failures still inside the sliding window. */
  recentFailures: number;
  /** True when the circuit is open (soft-unavailable). */
  circuitOpen: boolean;
  detail?: string;
}

const DEFAULT_FAILURE_WINDOW_MS = 60_000;
const DEFAULT_OPEN_AFTER = 2;

/**
 * Map CodingEngineId / harness ids onto DualEngineId.
 * `codex` → `codex-cli`, `builtin-tool-loop` → `native-loop`.
 */
export function toDualEngineId(
  engine: CodingEngineId | DualEngineId | string,
): DualEngineId | undefined {
  if (engine === "claude-code" || engine === "acp") return engine;
  if (engine === "codex" || engine === "codex-cli") return "codex-cli";
  if (
    engine === BUILTIN_TOOL_LOOP_RUNTIME_ID ||
    engine === NATIVE_LOOP_ENGINE ||
    engine === "native-loop"
  ) {
    return NATIVE_LOOP_ENGINE;
  }
  return undefined;
}

/** Inverse: DualEngineId → preferred CodingEngineId for adapter construction. */
export function toCodingEngineId(
  engine: DualEngineId,
): CodingEngineId {
  if (engine === "codex-cli") return CODEX_RUNTIME_ID;
  if (engine === "native-loop") return BUILTIN_TOOL_LOOP_RUNTIME_ID;
  return engine;
}

/**
 * Classify a finished {@link RuntimeRunResult} into a failure kind, or
 * `undefined` when the run succeeded.
 */
export function classifyRunFailure(
  result: Pick<
    RuntimeRunResult,
    "ok" | "timedOut" | "cancelled" | "exitCode" | "errorMessage" | "hangDiagnostics"
  >,
): AdapterFailureKind | undefined {
  if (result.ok) return undefined;
  if (result.cancelled) return undefined;
  if (result.timedOut || result.hangDiagnostics) {
    return result.hangDiagnostics ? "stall" : "timeout";
  }
  if (
    result.exitCode !== null &&
    result.exitCode !== 0 &&
    result.exitCode !== undefined
  ) {
    return "crash";
  }
  if (result.errorMessage) {
    if (/spawn|ENOENT|not found|unavailable/i.test(result.errorMessage)) {
      return "spawn_error";
    }
    return "fatal_stream";
  }
  return "unknown";
}

/**
 * Stateful health prober: binary availability + recent-failure circuit breaker.
 */
export class AdapterHealthProber {
  private readonly which: WhichImpl;
  private readonly acpCommand: string;
  private readonly failureWindowMs: number;
  private readonly openAfterFailures: number;
  private readonly now: () => number;
  readonly policy: DualEngineRoutingPolicy;
  private readonly failures: AdapterFailureRecord[] = [];

  constructor(options: AdapterHealthProberOptions = {}) {
    this.which = options.which ?? whichOnPath;
    this.acpCommand = options.acpCommand?.trim() || ACP_DEFAULT_COMMAND;
    this.failureWindowMs =
      typeof options.failureWindowMs === "number" &&
      Number.isFinite(options.failureWindowMs) &&
      options.failureWindowMs > 0
        ? Math.floor(options.failureWindowMs)
        : DEFAULT_FAILURE_WINDOW_MS;
    this.openAfterFailures =
      typeof options.openAfterFailures === "number" &&
      Number.isFinite(options.openAfterFailures) &&
      options.openAfterFailures >= 1
        ? Math.floor(options.openAfterFailures)
        : DEFAULT_OPEN_AFTER;
    this.now = options.now ?? (() => Date.now());
    this.policy = options.policy ?? new DualEngineRoutingPolicy();
  }

  /** Record a failure for an engine (opens the circuit after the threshold). */
  recordFailure(
    engine: DualEngineId | CodingEngineId | string,
    kind: AdapterFailureKind,
    detail?: string,
  ): void {
    const id = toDualEngineId(engine);
    if (!id || id === NATIVE_LOOP_ENGINE) return;
    const record: AdapterFailureRecord = {
      engine: id,
      kind,
      atMs: this.now(),
      ...(detail !== undefined ? { detail } : {}),
    };
    this.failures.push(record);
    this.prune();
  }

  /** Record a successful run (does not clear history; window expiry does). */
  recordSuccess(engine: DualEngineId | CodingEngineId | string): void {
    // Success does not wipe the window — soft recovery is time-based so a
    // flapping binary stays dampened briefly. Prune only.
    void engine;
    this.prune();
  }

  /** Observe a finished run and update the circuit breaker. */
  observeRun(
    engine: DualEngineId | CodingEngineId | string,
    result: Pick<
      RuntimeRunResult,
      "ok" | "timedOut" | "cancelled" | "exitCode" | "errorMessage" | "hangDiagnostics"
    >,
  ): AdapterFailureKind | undefined {
    const kind = classifyRunFailure(result);
    if (kind) {
      this.recordFailure(
        engine,
        kind,
        result.errorMessage ?? result.hangDiagnostics?.rootCauseHint,
      );
    } else if (result.ok) {
      this.recordSuccess(engine);
    }
    return kind;
  }

  /** Recent failures for one engine still inside the sliding window. */
  recentFailureCount(engine: DualEngineId): number {
    this.prune();
    return this.failures.filter((failure) => failure.engine === engine).length;
  }

  /** Soft health 0..1 from recent failures (1 = fully healthy). */
  healthScore(engine: DualEngineId): number {
    const count = this.recentFailureCount(engine);
    if (count <= 0) return 1;
    if (count >= this.openAfterFailures) return 0;
    return Math.max(0, 1 - count / this.openAfterFailures);
  }

  circuitOpen(engine: DualEngineId): boolean {
    return this.recentFailureCount(engine) >= this.openAfterFailures;
  }

  /** Probe one DualEngineId (binary + circuit). */
  probe(engine: DualEngineId): AdapterHealthSnapshot {
    this.prune();
    if (engine === NATIVE_LOOP_ENGINE) {
      return {
        id: NATIVE_LOOP_ENGINE,
        available: true,
        health: 1,
        recentFailures: 0,
        circuitOpen: false,
        detail: "In-process AgentToolLoop (native-loop)",
        probe: {
          id: BUILTIN_TOOL_LOOP_RUNTIME_ID,
          available: true,
          command: "builtin-tool-loop",
          detail: "In-process AgentToolLoop",
        },
      };
    }

    let probe: RuntimeProbeResult;
    if (engine === "claude-code") {
      probe = probeClaudeCode(this.which);
    } else if (engine === "codex-cli") {
      probe = probeCodex(this.which);
    } else {
      probe = probeAcp(this.which, this.acpCommand);
    }

    const recentFailures = this.recentFailureCount(engine);
    const open = recentFailures >= this.openAfterFailures;
    const health = this.healthScore(engine);
    const available = probe.available && !open;

    const snapshot: AdapterHealthSnapshot = {
      id: engine,
      available,
      health,
      recentFailures,
      circuitOpen: open,
      probe,
    };
    if (!probe.available) {
      snapshot.detail = probe.detail ?? `'${probe.command}' unavailable`;
    } else if (open) {
      snapshot.detail = `circuit open after ${recentFailures} recent failure(s)`;
    }
    return snapshot;
  }

  /** Probe every DualEngineId the policy understands. */
  probeAll(): AdapterHealthSnapshot[] {
    return (
      ["claude-code", "codex-cli", "acp", NATIVE_LOOP_ENGINE] as const
    ).map((engine) => this.probe(engine));
  }

  /** EngineHealthSnapshot[] suitable for DualEngineRoutingPolicy. */
  toPolicySnapshots(
    snapshots: readonly AdapterHealthSnapshot[] = this.probeAll(),
  ): EngineHealthSnapshot[] {
    return snapshots.map((snap) => {
      const out: EngineHealthSnapshot = {
        id: snap.id,
        available: snap.available,
      };
      if (typeof snap.health === "number") out.health = snap.health;
      return out;
    });
  }

  /** Clear recorded failures (tests / manual reset). */
  reset(): void {
    this.failures.length = 0;
  }

  private prune(): void {
    const cutoff = this.now() - this.failureWindowMs;
    while (this.failures.length > 0 && this.failures[0]!.atMs < cutoff) {
      this.failures.shift();
    }
  }
}

export function createAdapterHealthProber(
  options?: AdapterHealthProberOptions,
): AdapterHealthProber {
  return new AdapterHealthProber(options);
}

/** Convenience: commands the default prober looks for. */
export const ADAPTER_HEALTH_COMMANDS = {
  [CLAUDE_CODE_RUNTIME_ID]: CLAUDE_CODE_COMMAND,
  [CODEX_RUNTIME_ID]: CODEX_COMMAND,
  [ACP_RUNTIME_ID]: ACP_DEFAULT_COMMAND,
} as const;
