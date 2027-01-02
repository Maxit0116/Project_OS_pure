/**
 * Milestone X4-D — Dual-engine failover for external CLI runtime adapters.
 *
 * Connects {@link DualEngineRoutingPolicy} with {@link AdapterHealthProber}
 * so a primary external adapter that times out, crashes, or stalls yields an
 * automatic failover handoff brief and a healthy standby (`native-loop` or
 * another CLI).
 *
 * Pure orchestration helpers — no real network / paid API calls. Callers still
 * own spawning the standby adapter; this module decides *whether* / *where* to
 * fail over and builds the handoff brief.
 */

import {
  DualEngineRoutingPolicy,
  NATIVE_LOOP_ENGINE,
  type DualEngineFailoverDecision,
  type DualEngineId,
  type DualEngineSelection,
  type DualEngineTaskProfile,
  type EngineHealthSnapshot,
} from "../role-model-router.js";
import {
  AdapterHealthProber,
  classifyRunFailure,
  createAdapterHealthProber,
  toDualEngineId,
  type AdapterFailureKind,
  type AdapterHealthProberOptions,
  type AdapterHealthSnapshot,
} from "./adapter-health.js";
import type { RuntimeRunResult } from "./types.js";

export type FailoverTrigger =
  | "timeout"
  | "crash"
  | "stall"
  | "spawn_error"
  | "fatal_stream"
  | "circuit_open"
  | "unavailable"
  | "policy";

export interface FailoverHandoffBrief {
  /** Compact machine-readable brief (also embedded in policy handoffBrief). */
  brief: string;
  from: DualEngineId;
  to: DualEngineId;
  trigger: FailoverTrigger;
  failureKind?: AdapterFailureKind;
  /** Goal / constraints / files to preserve across the handoff. */
  preserve: readonly string[];
  /** Optional free-form context the standby should see first. */
  context?: string;
}

export interface DualEngineFailoverOrchestratorOptions
  extends AdapterHealthProberOptions {
  /** Default task profile used by `selectPrimary` when omitted. */
  defaultTaskProfile?: DualEngineTaskProfile;
  /**
   * Extra preserve keys appended to every handoff brief
   * (default: goal, constraints, touched_files, last_verifier_verdict,
   * session_id).
   */
  preserveKeys?: readonly string[];
}

export interface EvaluateFailoverInput {
  currentEngine: DualEngineId;
  /** Latest run result from the current engine (optional for pre-run checks). */
  result?: Pick<
    RuntimeRunResult,
    | "ok"
    | "timedOut"
    | "cancelled"
    | "exitCode"
    | "errorMessage"
    | "hangDiagnostics"
    | "sessionId"
  >;
  /**
   * When true, record the failure on the health prober before deciding
   * (default true when `result` indicates failure).
   */
  recordFailure?: boolean;
  consecutiveDeadEnds?: number;
  rollbackCount?: number;
  /** Optional free-form context for the handoff brief. */
  context?: string;
  /** Override available engines (defaults to live probeAll). */
  availableEngines?: readonly EngineHealthSnapshot[];
}

export interface EvaluateFailoverResult {
  decision: DualEngineFailoverDecision;
  handoff?: FailoverHandoffBrief;
  health: AdapterHealthSnapshot[];
  /** Failure kind derived from `result`, when present. */
  failureKind?: AdapterFailureKind;
}

const DEFAULT_PRESERVE = [
  "goal",
  "constraints",
  "touched_files",
  "last_verifier_verdict",
  "session_id",
] as const;

function triggerFromFailure(
  kind: AdapterFailureKind | undefined,
  circuitOpen: boolean,
  available: boolean,
): FailoverTrigger {
  if (kind === "timeout") return "timeout";
  if (kind === "stall") return "stall";
  if (kind === "crash") return "crash";
  if (kind === "spawn_error") return "spawn_error";
  if (kind === "fatal_stream") return "fatal_stream";
  if (circuitOpen) return "circuit_open";
  if (!available) return "unavailable";
  return "policy";
}

/**
 * Orchestrates primary selection + automatic failover using
 * DualEngineRoutingPolicy + AdapterHealthProber.
 */
export class DualEngineFailoverOrchestrator {
  readonly health: AdapterHealthProber;
  readonly policy: DualEngineRoutingPolicy;
  private readonly defaultTaskProfile: DualEngineTaskProfile;
  private readonly preserveKeys: readonly string[];

  constructor(options: DualEngineFailoverOrchestratorOptions = {}) {
    this.health = createAdapterHealthProber(options);
    this.policy = options.policy ?? this.health.policy;
    this.defaultTaskProfile = options.defaultTaskProfile ?? {};
    this.preserveKeys = options.preserveKeys ?? DEFAULT_PRESERVE;
  }

  /** Select a healthy primary engine for a task profile. */
  selectPrimary(
    taskProfile: DualEngineTaskProfile = this.defaultTaskProfile,
    availableEngines?: readonly EngineHealthSnapshot[],
  ): DualEngineSelection {
    const snapshots =
      availableEngines ?? this.health.toPolicySnapshots(this.health.probeAll());
    return this.policy.selectEngine(taskProfile, snapshots);
  }

  /**
   * Evaluate whether to fail over after a run (or when the primary is already
   * unhealthy). Records timeouts / crashes / stalls on the circuit breaker,
   * then asks DualEngineRoutingPolicy for the next engine + handoff brief.
   */
  evaluateFailover(input: EvaluateFailoverInput): EvaluateFailoverResult {
    const health = this.health.probeAll();
    const currentSnap =
      health.find((snap) => snap.id === input.currentEngine) ??
      this.health.probe(input.currentEngine);

    let failureKind: AdapterFailureKind | undefined;
    if (input.result) {
      failureKind = classifyRunFailure(input.result);
      const shouldRecord = input.recordFailure !== false && failureKind;
      if (shouldRecord) {
        this.health.recordFailure(
          input.currentEngine,
          failureKind!,
          input.result.errorMessage ??
            input.result.hangDiagnostics?.rootCauseHint,
        );
      } else if (input.result.ok) {
        this.health.recordSuccess(input.currentEngine);
      }
    }

    // Refresh after potential recordFailure.
    const refreshed = this.health.probeAll();
    const available =
      input.availableEngines ?? this.health.toPolicySnapshots(refreshed);
    const currentAfter =
      refreshed.find((snap) => snap.id === input.currentEngine) ?? currentSnap;

    // Force a dead-end / unavailable signal when the run itself failed hard so
    // the policy recommends failover even on the first timeout/crash/stall.
    const hardFailure =
      failureKind === "timeout" ||
      failureKind === "stall" ||
      failureKind === "crash" ||
      failureKind === "spawn_error" ||
      failureKind === "fatal_stream";

    const consecutiveDeadEnds = hardFailure
      ? Math.max(2, Math.floor(input.consecutiveDeadEnds ?? 2))
      : Math.max(0, Math.floor(input.consecutiveDeadEnds ?? 0));
    const rollbackCount = Math.max(0, Math.floor(input.rollbackCount ?? 0));

    // If the circuit just opened or binary vanished, mark current unavailable
    // in the snapshot list so policy reason becomes `current_unavailable`.
    const policySnapshots: EngineHealthSnapshot[] = available.map((snap) => {
      if (snap.id !== input.currentEngine) return snap;
      if (hardFailure || currentAfter.circuitOpen || !currentAfter.available) {
        return { id: snap.id, available: false, health: 0 };
      }
      return snap;
    });

    const decision = this.policy.decideFailover({
      currentEngine: input.currentEngine,
      consecutiveDeadEnds,
      rollbackCount,
      availableEngines: policySnapshots,
    });

    const trigger = triggerFromFailure(
      failureKind,
      currentAfter.circuitOpen,
      currentAfter.available,
    );

    let handoff: FailoverHandoffBrief | undefined;
    if (decision.shouldFailover) {
      handoff = this.buildHandoffBrief({
        from: input.currentEngine,
        to: decision.nextEngine,
        trigger,
        ...(failureKind !== undefined ? { failureKind } : {}),
        ...(input.context !== undefined ? { context: input.context } : {}),
        ...(input.result?.sessionId
          ? { sessionId: input.result.sessionId }
          : {}),
        policyBrief: decision.handoffBrief,
      });
    }

    return {
      decision,
      ...(handoff !== undefined ? { handoff } : {}),
      health: refreshed,
      ...(failureKind !== undefined ? { failureKind } : {}),
    };
  }

  /**
   * Convenience: after a primary run, either return the original result or a
   * structured failover plan the caller can use to re-invoke a standby.
   */
  afterPrimaryRun(input: {
    currentEngine: DualEngineId | string;
    result: RuntimeRunResult;
    context?: string;
    consecutiveDeadEnds?: number;
    rollbackCount?: number;
  }): {
    ok: boolean;
    failover: EvaluateFailoverResult;
    /** True when the caller should re-run on `failover.decision.nextEngine`. */
    shouldRerunOnStandby: boolean;
  } {
    const current =
      toDualEngineId(input.currentEngine) ?? NATIVE_LOOP_ENGINE;
    const failover = this.evaluateFailover({
      currentEngine: current,
      result: input.result,
      ...(input.context !== undefined ? { context: input.context } : {}),
      ...(input.consecutiveDeadEnds !== undefined
        ? { consecutiveDeadEnds: input.consecutiveDeadEnds }
        : {}),
      ...(input.rollbackCount !== undefined
        ? { rollbackCount: input.rollbackCount }
        : {}),
    });
    return {
      ok: input.result.ok === true,
      failover,
      shouldRerunOnStandby: failover.decision.shouldFailover === true,
    };
  }

  buildHandoffBrief(input: {
    from: DualEngineId;
    to: DualEngineId;
    trigger: FailoverTrigger;
    failureKind?: AdapterFailureKind;
    context?: string;
    sessionId?: string;
    policyBrief?: string;
  }): FailoverHandoffBrief {
    const preserve = [...this.preserveKeys];
    const parts = [
      `failover:${input.trigger}`,
      `from=${input.from}`,
      `to=${input.to}`,
      ...(input.failureKind ? [`failure=${input.failureKind}`] : []),
      ...(input.sessionId ? [`session_id=${input.sessionId}`] : []),
      `preserve:${preserve.join(",")}`,
    ];
    if (input.policyBrief) {
      parts.push(`policy=${input.policyBrief}`);
    }
    if (input.context?.trim()) {
      parts.push(`context=${input.context.trim().slice(0, 240)}`);
    }
    return {
      brief: parts.join(";"),
      from: input.from,
      to: input.to,
      trigger: input.trigger,
      ...(input.failureKind !== undefined
        ? { failureKind: input.failureKind }
        : {}),
      preserve,
      ...(input.context !== undefined ? { context: input.context } : {}),
    };
  }
}

export function createDualEngineFailoverOrchestrator(
  options?: DualEngineFailoverOrchestratorOptions,
): DualEngineFailoverOrchestrator {
  return new DualEngineFailoverOrchestrator(options);
}

/**
 * Format a handoff brief as a follow-up prompt prefix the standby adapter can
 * prepend to the original user prompt.
 */
export function formatHandoffPromptPrefix(handoff: FailoverHandoffBrief): string {
  const lines = [
    "[dual-engine failover handoff]",
    `trigger: ${handoff.trigger}`,
    `from: ${handoff.from}`,
    `to: ${handoff.to}`,
    `preserve: ${handoff.preserve.join(", ")}`,
    `brief: ${handoff.brief}`,
  ];
  if (handoff.failureKind) {
    lines.splice(4, 0, `failure: ${handoff.failureKind}`);
  }
  if (handoff.context?.trim()) {
    lines.push(`context: ${handoff.context.trim()}`);
  }
  lines.push("[end handoff — continue the original goal below]");
  return lines.join("\n");
}
