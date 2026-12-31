/**
 * V28 Track C — Unified HarnessEngineDispatcher.
 *
 * Single typed wiring path that selects among:
 * - Path C AgentToolLoop (`native-loop`)
 * - DagWorktreeRuntime (`dag-worktree`)
 * - Native CLI / ACP adapters (`claude-code` | `codex-cli` | `acp`)
 *
 * Capability probing + automatic fallback to native-loop when an external CLI
 * binary is missing (`engine: "auto"` or `fallbackToNativeLoop: true`).
 * Streams a single discriminated {@link UnifiedEngineEvent} union and propagates
 * AbortSignal to the active backend.
 *
 * Never logs secrets. Adapters / workers / probers are injectable for offline tests.
 */

import {
  createDagWorktreeRuntime,
  type DagRuntimeEvent,
  type DagRuntimeResult,
  type DagRuntimeWorker,
  type DagWorktreeRuntime,
  type DagWorktreeRuntimeOptions,
} from "./dag-worktree-runtime.js";
import type { DagNodeSpec } from "./dag-worktree-orchestrator.js";
import {
  AcpAdapter,
  AgentToolLoopAdapter,
  ClaudeCodeAdapter,
  CodexCliAdapter,
  ACP_DEFAULT_COMMAND,
  CLAUDE_CODE_COMMAND,
  CODEX_COMMAND,
  probeAcp,
  probeClaudeCode,
  probeCodex,
  whichOnPath,
  type BuiltinToolLoopRunner,
  type CodingRuntimeSession,
  type PermissionDecision,
  type PermissionRequestHandler,
  type RuntimeProbeResult,
  type RuntimeRunResult,
  type RuntimeStreamEvent,
  type WhichImpl,
} from "./runtime-adapters/index.js";

// ---------------------------------------------------------------------------
// Public engine ids
// ---------------------------------------------------------------------------

/** Policy / request engine selector (includes `auto`). */
export type HarnessEngineId =
  | "native-loop"
  | "dag-worktree"
  | "claude-code"
  | "codex-cli"
  | "acp"
  | "auto";

/** Concrete engine after selection / fallback (never `auto`). */
export type ResolvedHarnessEngineId = Exclude<HarnessEngineId, "auto">;

/** External CLI engines that require a binary on PATH. */
export type ExternalCliHarnessEngineId = "claude-code" | "codex-cli" | "acp";

const EXTERNAL_CLI_ENGINES: readonly ExternalCliHarnessEngineId[] = [
  "claude-code",
  "codex-cli",
  "acp",
] as const;

/** Auto-selection preference: native CLIs → ACP → in-process loop. */
export const DEFAULT_HARNESS_ENGINE_ORDER: readonly ResolvedHarnessEngineId[] = [
  "claude-code",
  "codex-cli",
  "acp",
  "native-loop",
] as const;

// ---------------------------------------------------------------------------
// Unified event bus
// ---------------------------------------------------------------------------

export type UnifiedEngineEvent =
  | {
      type: "engine_selected";
      engine: ResolvedHarnessEngineId;
      requestedEngine: HarnessEngineId;
      reason?: string;
      timestamp: number;
    }
  | {
      type: "engine_fallback";
      from: HarnessEngineId | ResolvedHarnessEngineId;
      to: "native-loop";
      reason: string;
      timestamp: number;
    }
  | {
      type: "progress";
      message: string;
      phase?: string;
      nodeId?: string;
      timestamp: number;
      raw?: unknown;
    }
  | {
      type: "tool_event";
      toolCallId?: string;
      name?: string;
      phase: "start" | "end" | "result";
      input?: unknown;
      output?: string;
      isError?: boolean;
      timestamp: number;
      raw?: RuntimeStreamEvent;
    }
  | {
      type: "permission_request";
      requestId: string;
      toolName: string;
      input?: unknown;
      reason?: string;
      timestamp: number;
    }
  | {
      type: "completed";
      engine: ResolvedHarnessEngineId;
      ok: boolean;
      cancelled?: boolean;
      resultText?: string;
      sessionId?: string;
      durationMs: number;
      timestamp: number;
      raw?: unknown;
    }
  | {
      type: "failed";
      engine: ResolvedHarnessEngineId;
      error: string;
      cancelled?: boolean;
      durationMs: number;
      timestamp: number;
      raw?: unknown;
    };

export type UnifiedEngineEventHandler = (event: UnifiedEngineEvent) => void;

// ---------------------------------------------------------------------------
// Dispatch request / result
// ---------------------------------------------------------------------------

export interface EngineDispatchRequest {
  /**
   * Engine policy. `"auto"` probes CLI availability and picks the first
   * healthy engine in {@link DEFAULT_HARNESS_ENGINE_ORDER}.
   */
  engine: HarnessEngineId;
  /** Absolute workspace / git repository root. */
  workspaceRoot: string;
  /**
   * User / task prompt. Required for non-DAG engines. For `"dag-worktree"`
   * either `prompt` (single synthetic node) or `dagNodes` must be provided.
   */
  prompt?: string;
  /** DAG nodes when `engine` is `"dag-worktree"`. */
  dagNodes?: readonly DagNodeSpec[];
  /** Resume an existing native session when the engine supports it. */
  resumeSessionId?: string;
  /** Optional isolated worktree cwd binding for CLI / native-loop runs. */
  worktreePath?: string;
  /** Unified streaming event sink. */
  onEvent?: UnifiedEngineEventHandler;
  /**
   * Structured permission hook forwarded to CLI / native-loop adapters.
   * Timed out / missing decisions deny safely inside the adapters.
   */
  onPermissionRequest?: PermissionRequestHandler;
  /** Cancellation signal propagated to the active backend. */
  signal?: AbortSignal;
  /**
   * When true, a missing / unhealthy external CLI falls back to
   * `"native-loop"` with an `engine_fallback` event instead of failing.
   * Implied by `engine: "auto"`.
   */
  fallbackToNativeLoop?: boolean;
  /** Wall-clock timeout forwarded to CLI adapters. */
  timeoutMs?: number;
  /**
   * Extra DAG runtime options (concurrency, baseRef, …). `repoRoot`, `nodes`,
   * `signal`, and `onEvent` are owned by the dispatcher.
   */
  dagOptions?: Omit<
    DagWorktreeRuntimeOptions,
    "repoRoot" | "nodes" | "signal" | "onEvent" | "worker" | "executor" | "session" | "engines" | "loopEngine"
  >;
}

export interface EngineDispatchResult {
  requestedEngine: HarnessEngineId;
  engine: ResolvedHarnessEngineId;
  fellBack: boolean;
  ok: boolean;
  cancelled: boolean;
  resultText?: string;
  sessionId?: string;
  errorMessage?: string;
  durationMs: number;
  events: UnifiedEngineEvent[];
  /** Present when a CodingRuntimeSession / CLI adapter ran. */
  adapterResult?: RuntimeRunResult;
  /** Present when DagWorktreeRuntime ran. */
  dagResult?: DagRuntimeResult;
}

// ---------------------------------------------------------------------------
// Capability probing
// ---------------------------------------------------------------------------

export interface EngineCapabilitySnapshot {
  engine: ExternalCliHarnessEngineId | "native-loop" | "dag-worktree";
  available: boolean;
  command?: string;
  detail?: string;
  /** Underlying runtime-adapter probe when applicable. */
  probe?: RuntimeProbeResult;
}

/**
 * Injectable capability prober. Tests supply a fake that reports specific
 * CLIs missing without touching the real PATH.
 */
export type EngineCapabilityProber = (
  engine: ExternalCliHarnessEngineId | "native-loop" | "dag-worktree",
) => EngineCapabilitySnapshot | Promise<EngineCapabilitySnapshot>;

export interface HarnessEngineDispatcherOptions {
  /** PATH resolver used by the default prober / default adapters. */
  which?: WhichImpl;
  /** Override binary / engine availability checks. */
  prober?: EngineCapabilityProber;
  /**
   * Injected CodingRuntimeSession (or BuiltinToolLoopRunner) for
   * `"native-loop"`. Defaults to {@link AgentToolLoopAdapter} stub.
   */
  nativeLoop?: CodingRuntimeSession | BuiltinToolLoopRunner;
  /**
   * Injected sessions for external CLI engines. When omitted the dispatcher
   * constructs real {@link ClaudeCodeAdapter} / {@link CodexCliAdapter} /
   * {@link AcpAdapter} instances (still offline-safe when binaries are absent).
   */
  adapters?: Partial<Record<ExternalCliHarnessEngineId, CodingRuntimeSession>>;
  /** Injected DAG runtime (defaults to {@link createDagWorktreeRuntime}). */
  dagRuntime?: DagWorktreeRuntime;
  /**
   * Deterministic DAG worker used when the request does not supply its own
   * via `dagOptions` and no custom runtime overrides `worker`. Required for
   * real DAG runs in production; tests always inject one.
   */
  dagWorker?: DagRuntimeWorker;
  /** Absolute / configured ACP agent binary override. */
  acpCommand?: string;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

function isCodingSession(value: unknown): value is CodingRuntimeSession {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as CodingRuntimeSession).run === "function" &&
    typeof (value as CodingRuntimeSession).engineId === "string"
  );
}

function createDefaultProber(
  which: WhichImpl,
  acpCommand: string,
): EngineCapabilityProber {
  return (engine) => {
    if (engine === "native-loop" || engine === "dag-worktree") {
      return {
        engine,
        available: true,
        command: engine === "native-loop" ? "builtin-tool-loop" : "dag-worktree",
        detail:
          engine === "native-loop"
            ? "In-process AgentToolLoop"
            : "In-process DagWorktreeRuntime",
      };
    }
    if (engine === "claude-code") {
      const probe = probeClaudeCode(which);
      return {
        engine,
        available: probe.available,
        command: probe.command,
        ...(probe.detail !== undefined ? { detail: probe.detail } : {}),
        probe,
      };
    }
    if (engine === "codex-cli") {
      const probe = probeCodex(which);
      return {
        engine,
        available: probe.available,
        command: probe.command,
        ...(probe.detail !== undefined ? { detail: probe.detail } : {}),
        probe,
      };
    }
    const probe = probeAcp(which, acpCommand);
    return {
      engine,
      available: probe.available,
      command: probe.command,
      ...(probe.detail !== undefined ? { detail: probe.detail } : {}),
      probe,
    };
  };
}

function now(): number {
  return Date.now();
}

function isExternalCli(
  engine: ResolvedHarnessEngineId,
): engine is ExternalCliHarnessEngineId {
  return (EXTERNAL_CLI_ENGINES as readonly string[]).includes(engine);
}

// ---------------------------------------------------------------------------
// Event normalization
// ---------------------------------------------------------------------------

/** Map a Path C / CLI {@link RuntimeStreamEvent} into unified events. */
export function normalizeRuntimeStreamEvent(
  event: RuntimeStreamEvent,
  timestamp: number = now(),
): UnifiedEngineEvent | null {
  switch (event.type) {
    case "tool_start":
      return {
        type: "tool_event",
        toolCallId: event.toolCallId,
        name: event.name,
        phase: "start",
        ...(event.input !== undefined ? { input: event.input } : {}),
        timestamp,
        raw: event,
      };
    case "tool_result":
      return {
        type: "tool_event",
        toolCallId: event.toolCallId,
        ...(event.name !== undefined ? { name: event.name } : {}),
        phase: "result",
        ...(event.output !== undefined ? { output: event.output } : {}),
        ...(event.isError !== undefined ? { isError: event.isError } : {}),
        timestamp,
        raw: event,
      };
    case "tool_end":
      return {
        type: "tool_event",
        toolCallId: event.toolCallId,
        ...(event.name !== undefined ? { name: event.name } : {}),
        phase: "end",
        ...(event.output !== undefined ? { output: event.output } : {}),
        ...(event.isError !== undefined ? { isError: event.isError } : {}),
        timestamp,
        raw: event,
      };
    case "approval_request":
      return {
        type: "permission_request",
        requestId: event.requestId,
        toolName: event.toolName,
        ...(event.input !== undefined ? { input: event.input } : {}),
        ...(event.reason !== undefined ? { reason: event.reason } : {}),
        timestamp,
      };
    case "text_delta":
    case "assistant_delta":
      return {
        type: "progress",
        message: event.text,
        phase: "assistant",
        timestamp,
        raw: event,
      };
    case "reasoning_delta":
      return {
        type: "progress",
        message: event.text,
        phase: "reasoning",
        timestamp,
        raw: event,
      };
    case "diff_preview":
    case "file_diff":
      return {
        type: "progress",
        message: `${event.kind} ${event.path}`,
        phase: "file_diff",
        timestamp,
        raw: event,
      };
    case "file_change":
      return {
        type: "progress",
        message: `${event.kind} ${event.path}`,
        phase: "file_change",
        timestamp,
        raw: event,
      };
    case "usage":
      return {
        type: "progress",
        message: "usage update",
        phase: "usage",
        timestamp,
        raw: event,
      };
    case "session_id":
      return {
        type: "progress",
        message: `session ${event.sessionId}`,
        phase: "session",
        timestamp,
        raw: event,
      };
    case "error":
      return {
        type: "progress",
        message: event.message,
        phase: event.fatal ? "error_fatal" : "error",
        timestamp,
        raw: event,
      };
    case "done":
      return {
        type: "progress",
        message: event.result ?? "done",
        phase: "done",
        timestamp,
        raw: event,
      };
    default:
      return null;
  }
}

/** Map a {@link DagRuntimeEvent} into a unified progress (or terminal) event. */
export function normalizeDagRuntimeEvent(
  event: DagRuntimeEvent,
  timestamp: number = event.timestamp || now(),
): UnifiedEngineEvent {
  const nodeId = event.nodeId;
  const baseProgress = (
    message: string,
    phase: string,
  ): UnifiedEngineEvent => ({
    type: "progress",
    message,
    phase,
    ...(nodeId !== undefined ? { nodeId } : {}),
    timestamp,
    raw: event,
  });

  switch (event.type) {
    case "dag_started":
      return baseProgress(
        `DAG started on ${event.integrationBranch ?? "integration"}`,
        "dag_started",
      );
    case "node_queued":
      return baseProgress(`node ${nodeId ?? "?"} queued`, "node_queued");
    case "node_started":
      return baseProgress(
        `node ${nodeId ?? "?"} started${event.worktreePath ? ` @ ${event.worktreePath}` : ""}`,
        "node_started",
      );
    case "node_completed":
      return baseProgress(`node ${nodeId ?? "?"} completed`, "node_completed");
    case "node_failed":
      return baseProgress(
        `node ${nodeId ?? "?"} failed: ${event.error ?? "unknown"}`,
        "node_failed",
      );
    case "merge_started":
      return baseProgress(`merge started for ${nodeId ?? "?"}`, "merge_started");
    case "conflict_repair_started":
      return baseProgress(
        `conflict repair started for ${nodeId ?? "?"}`,
        "conflict_repair_started",
      );
    case "conflict_repair_succeeded":
      return baseProgress(
        `conflict repair succeeded for ${nodeId ?? "?"}`,
        "conflict_repair_succeeded",
      );
    case "node_merged":
      return baseProgress(`node ${nodeId ?? "?"} merged`, "node_merged");
    case "verification_passed":
      return baseProgress(
        `verification passed${nodeId ? ` (${nodeId})` : ""}`,
        "verification_passed",
      );
    case "verification_failed":
      return baseProgress(
        `verification failed: ${event.error ?? "unknown"}`,
        "verification_failed",
      );
    case "dag_rolled_back":
      return baseProgress(
        `DAG rolled back: ${event.error ?? "failure"}`,
        "dag_rolled_back",
      );
    case "dag_finished":
      return baseProgress(
        event.success
          ? "DAG finished successfully"
          : `DAG finished with failure: ${event.error ?? "unknown"}`,
        "dag_finished",
      );
    default:
      return baseProgress(String((event as DagRuntimeEvent).type), "dag");
  }
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

/**
 * Unified engine dispatcher for Project OS local backend / CLI.
 *
 * Construct once (optionally with injectable adapters / prober) and call
 * {@link dispatch} per request.
 */
export class HarnessEngineDispatcher {
  private readonly which: WhichImpl;
  private readonly prober: EngineCapabilityProber;
  private readonly nativeLoop: CodingRuntimeSession;
  private readonly adapters: Partial<
    Record<ExternalCliHarnessEngineId, CodingRuntimeSession>
  >;
  private readonly dagRuntime: DagWorktreeRuntime;
  private readonly dagWorker: DagRuntimeWorker | undefined;
  private readonly acpCommand: string;

  constructor(options: HarnessEngineDispatcherOptions = {}) {
    this.which = options.which ?? whichOnPath;
    this.acpCommand = options.acpCommand ?? ACP_DEFAULT_COMMAND;
    this.prober =
      options.prober ?? createDefaultProber(this.which, this.acpCommand);
    this.nativeLoop = resolveNativeLoop(options.nativeLoop);
    this.adapters = { ...(options.adapters ?? {}) };
    this.dagRuntime = options.dagRuntime ?? createDagWorktreeRuntime();
    this.dagWorker = options.dagWorker;
  }

  /** Probe a single engine's availability. */
  async probeEngine(
    engine: ExternalCliHarnessEngineId | "native-loop" | "dag-worktree",
  ): Promise<EngineCapabilitySnapshot> {
    return this.prober(engine);
  }

  /** Snapshot availability for every selectable concrete engine. */
  async probeAll(): Promise<
    Record<ResolvedHarnessEngineId, EngineCapabilitySnapshot>
  > {
    const engines: ResolvedHarnessEngineId[] = [
      "native-loop",
      "dag-worktree",
      "claude-code",
      "codex-cli",
      "acp",
    ];
    const entries = await Promise.all(
      engines.map(async (engine) => [engine, await this.prober(engine)] as const),
    );
    return Object.fromEntries(entries) as Record<
      ResolvedHarnessEngineId,
      EngineCapabilitySnapshot
    >;
  }

  /**
   * Select and run an engine for `request`. Emits unified events via
   * `request.onEvent` and returns a structured result. Never throws for
   * missing CLI binaries when fallback is enabled — emits `engine_fallback`
   * and continues on `"native-loop"`.
   */
  async dispatch(request: EngineDispatchRequest): Promise<EngineDispatchResult> {
    const started = now();
    const events: UnifiedEngineEvent[] = [];
    const emit = (event: UnifiedEngineEvent): void => {
      events.push(event);
      try {
        request.onEvent?.(event);
      } catch {
        // Listener failures must not break the run.
      }
    };

    if (request.signal?.aborted) {
      const engine: ResolvedHarnessEngineId =
        request.engine === "auto" ? "native-loop" : request.engine;
      emit({
        type: "engine_selected",
        engine,
        requestedEngine: request.engine,
        reason: "already aborted",
        timestamp: now(),
      });
      const failed: UnifiedEngineEvent = {
        type: "failed",
        engine,
        error: "Dispatch aborted before start",
        cancelled: true,
        durationMs: Math.max(1, now() - started),
        timestamp: now(),
      };
      emit(failed);
      return {
        requestedEngine: request.engine,
        engine,
        fellBack: false,
        ok: false,
        cancelled: true,
        errorMessage: "Dispatch aborted before start",
        durationMs: failed.durationMs,
        events,
      };
    }

    const selection = await this.resolveEngine(request);
    if (selection.fallbackReason) {
      emit({
        type: "engine_fallback",
        from: selection.fallbackFrom ?? request.engine,
        to: "native-loop",
        reason: selection.fallbackReason,
        timestamp: now(),
      });
    }
    emit({
      type: "engine_selected",
      engine: selection.engine,
      requestedEngine: request.engine,
      ...(selection.selectReason ? { reason: selection.selectReason } : {}),
      timestamp: now(),
    });

    try {
      if (selection.engine === "dag-worktree") {
        return await this.runDag(request, selection, started, events, emit);
      }
      return await this.runSession(
        request,
        selection,
        started,
        events,
        emit,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const cancelled = Boolean(request.signal?.aborted);
      const durationMs = Math.max(1, now() - started);
      emit({
        type: "failed",
        engine: selection.engine,
        error: message,
        cancelled,
        durationMs,
        timestamp: now(),
      });
      return {
        requestedEngine: request.engine,
        engine: selection.engine,
        fellBack: selection.fellBack,
        ok: false,
        cancelled,
        errorMessage: message,
        durationMs,
        events,
      };
    }
  }

  // ---- selection ----------------------------------------------------------

  private async resolveEngine(request: EngineDispatchRequest): Promise<{
    engine: ResolvedHarnessEngineId;
    fellBack: boolean;
    fallbackFrom?: HarnessEngineId | ResolvedHarnessEngineId;
    fallbackReason?: string;
    selectReason?: string;
  }> {
    const allowFallback =
      request.engine === "auto" || request.fallbackToNativeLoop === true;

    if (request.engine === "auto") {
      for (const candidate of DEFAULT_HARNESS_ENGINE_ORDER) {
        if (candidate === "dag-worktree") continue;
        const snap = await this.prober(
          candidate === "native-loop" ? "native-loop" : candidate,
        );
        if (!snap.available) continue;
        if (candidate === "native-loop") {
          return {
            engine: "native-loop",
            fellBack: true,
            fallbackFrom: "auto",
            fallbackReason:
              "No external CLI binary available; falling back to native-loop",
            selectReason: "auto → native-loop",
          };
        }
        return {
          engine: candidate,
          fellBack: false,
          selectReason: `auto → ${candidate}`,
        };
      }
      return {
        engine: "native-loop",
        fellBack: true,
        fallbackFrom: "auto",
        fallbackReason:
          "No external CLI binary available; falling back to native-loop",
        selectReason: "auto → native-loop (last resort)",
      };
    }

    if (request.engine === "native-loop" || request.engine === "dag-worktree") {
      return {
        engine: request.engine,
        fellBack: false,
        selectReason: `explicit ${request.engine}`,
      };
    }

    // Explicit external CLI
    const snap = await this.prober(request.engine);
    if (snap.available) {
      return {
        engine: request.engine,
        fellBack: false,
        selectReason: `explicit ${request.engine}`,
      };
    }

    const reason =
      snap.detail ??
      `CLI for '${request.engine}' is unavailable` +
        (snap.command ? ` (command: ${snap.command})` : "");

    if (allowFallback) {
      return {
        engine: "native-loop",
        fellBack: true,
        fallbackFrom: request.engine,
        fallbackReason: reason,
        selectReason: `fallback ${request.engine} → native-loop`,
      };
    }

    // Soft-fail path: still "select" the requested engine so runSession can
    // emit a clean `failed` event without throwing.
    return {
      engine: request.engine,
      fellBack: false,
      selectReason: `explicit ${request.engine} (unavailable)`,
    };
  }

  // ---- session runners (native-loop + CLIs) -------------------------------

  private async runSession(
    request: EngineDispatchRequest,
    selection: {
      engine: ResolvedHarnessEngineId;
      fellBack: boolean;
    },
    started: number,
    events: UnifiedEngineEvent[],
    emit: (event: UnifiedEngineEvent) => void,
  ): Promise<EngineDispatchResult> {
    const engine = selection.engine;
    if (engine === "dag-worktree") {
      throw new Error("internal: runSession called for dag-worktree");
    }

    const prompt = request.prompt?.trim();
    if (!prompt) {
      const durationMs = Math.max(1, now() - started);
      const error = `Engine '${engine}' requires a non-empty prompt`;
      emit({
        type: "failed",
        engine,
        error,
        durationMs,
        timestamp: now(),
      });
      return {
        requestedEngine: request.engine,
        engine,
        fellBack: selection.fellBack,
        ok: false,
        cancelled: false,
        errorMessage: error,
        durationMs,
        events,
      };
    }

    // When an explicit CLI was selected but is unavailable and fallback is
    // off, fail cleanly without spawning.
    if (isExternalCli(engine) && !selection.fellBack) {
      const snap = await this.prober(engine);
      if (!snap.available) {
        const durationMs = Math.max(1, now() - started);
        const error =
          snap.detail ??
          `CLI for '${engine}' is unavailable` +
            (snap.command ? ` (command: ${snap.command})` : "");
        emit({
          type: "failed",
          engine,
          error,
          durationMs,
          timestamp: now(),
        });
        return {
          requestedEngine: request.engine,
          engine,
          fellBack: false,
          ok: false,
          cancelled: false,
          errorMessage: error,
          durationMs,
          events,
        };
      }
    }

    const session = this.resolveSession(engine);
    const cwd =
      request.worktreePath?.trim() || request.workspaceRoot.trim();
    if (!cwd) {
      const durationMs = Math.max(1, now() - started);
      const error = "workspaceRoot must be a non-empty absolute path";
      emit({
        type: "failed",
        engine,
        error,
        durationMs,
        timestamp: now(),
      });
      return {
        requestedEngine: request.engine,
        engine,
        fellBack: selection.fellBack,
        ok: false,
        cancelled: false,
        errorMessage: error,
        durationMs,
        events,
      };
    }

    const worktreePath = request.worktreePath?.trim();
    const onPermissionRequest = request.onPermissionRequest
      ? wrapPermissionHandler(request.onPermissionRequest, emit)
      : undefined;

    const adapterResult = await session.run({
      prompt,
      worktree: {
        cwd,
        ...(worktreePath ? { worktreePath, isolated: true } : {}),
      },
      ...(request.signal ? { signal: request.signal } : {}),
      ...(request.timeoutMs !== undefined
        ? { timeoutMs: request.timeoutMs }
        : {}),
      ...(request.resumeSessionId
        ? { resumeSessionId: request.resumeSessionId }
        : {}),
      onEvent: (runtimeEvent) => {
        const unified = normalizeRuntimeStreamEvent(runtimeEvent);
        if (unified) emit(unified);
      },
      ...(onPermissionRequest ? { onPermissionRequest } : {}),
    });

    const durationMs = Math.max(1, now() - started);
    const cancelled = Boolean(adapterResult.cancelled || request.signal?.aborted);

    if (adapterResult.ok && !cancelled) {
      emit({
        type: "completed",
        engine,
        ok: true,
        cancelled: false,
        ...(adapterResult.resultText !== undefined
          ? { resultText: adapterResult.resultText }
          : {}),
        ...(adapterResult.sessionId !== undefined
          ? { sessionId: adapterResult.sessionId }
          : {}),
        durationMs,
        timestamp: now(),
        raw: adapterResult,
      });
    } else {
      emit({
        type: "failed",
        engine,
        error:
          adapterResult.errorMessage ||
          (cancelled ? "Run cancelled" : "Engine run failed"),
        cancelled,
        durationMs,
        timestamp: now(),
        raw: adapterResult,
      });
    }

    return {
      requestedEngine: request.engine,
      engine,
      fellBack: selection.fellBack,
      ok: Boolean(adapterResult.ok) && !cancelled,
      cancelled,
      ...(adapterResult.resultText !== undefined
        ? { resultText: adapterResult.resultText }
        : {}),
      ...(adapterResult.sessionId !== undefined
        ? { sessionId: adapterResult.sessionId }
        : {}),
      ...(!adapterResult.ok || cancelled
        ? {
            errorMessage:
              adapterResult.errorMessage ||
              (cancelled ? "Run cancelled" : "Engine run failed"),
          }
        : {}),
      durationMs,
      events,
      adapterResult,
    };
  }

  private resolveSession(
    engine: Exclude<ResolvedHarnessEngineId, "dag-worktree">,
  ): CodingRuntimeSession {
    if (engine === "native-loop") return this.nativeLoop;
    const injected = this.adapters[engine];
    if (injected) return injected;
    if (engine === "claude-code") {
      return new ClaudeCodeAdapter({
        which: this.which,
        persistSessions: false,
      }).asCodingSession();
    }
    if (engine === "codex-cli") {
      return new CodexCliAdapter({
        which: this.which,
        persistSessions: false,
      }).asCodingSession();
    }
    return new AcpAdapter({
      command: this.acpCommand,
      which: this.which,
      persistSessions: false,
    });
  }

  // ---- DAG runner ---------------------------------------------------------

  private async runDag(
    request: EngineDispatchRequest,
    selection: { engine: ResolvedHarnessEngineId; fellBack: boolean },
    started: number,
    events: UnifiedEngineEvent[],
    emit: (event: UnifiedEngineEvent) => void,
  ): Promise<EngineDispatchResult> {
    const nodes = resolveDagNodes(request);
    if (!nodes || nodes.length === 0) {
      const durationMs = Math.max(1, now() - started);
      const error =
        "Engine 'dag-worktree' requires dagNodes (or a prompt for a single synthetic node)";
      emit({
        type: "failed",
        engine: "dag-worktree",
        error,
        durationMs,
        timestamp: now(),
      });
      return {
        requestedEngine: request.engine,
        engine: "dag-worktree",
        fellBack: selection.fellBack,
        ok: false,
        cancelled: false,
        errorMessage: error,
        durationMs,
        events,
      };
    }

    const worker = this.dagWorker;
    if (!worker) {
      const durationMs = Math.max(1, now() - started);
      const error =
        "DagWorktreeRuntime dispatch requires an injected dagWorker (or a custom dagRuntime that supplies its own worker)";
      emit({
        type: "failed",
        engine: "dag-worktree",
        error,
        durationMs,
        timestamp: now(),
      });
      return {
        requestedEngine: request.engine,
        engine: "dag-worktree",
        fellBack: selection.fellBack,
        ok: false,
        cancelled: false,
        errorMessage: error,
        durationMs,
        events,
      };
    }

    const dagResult = await this.dagRuntime.run({
      ...(request.dagOptions ?? {}),
      repoRoot: request.workspaceRoot,
      nodes,
      worker,
      ...(request.signal ? { signal: request.signal } : {}),
      onEvent: (dagEvent) => {
        emit(normalizeDagRuntimeEvent(dagEvent));
      },
    });

    const durationMs = Math.max(
      1,
      dagResult.durationMs || now() - started,
    );
    const cancelled = Boolean(request.signal?.aborted);
    const ok = Boolean(dagResult.success) && !cancelled;

    if (ok) {
      emit({
        type: "completed",
        engine: "dag-worktree",
        ok: true,
        cancelled: false,
        resultText: summarizeDagResult(dagResult),
        durationMs,
        timestamp: now(),
        raw: dagResult,
      });
    } else {
      emit({
        type: "failed",
        engine: "dag-worktree",
        error:
          dagResult.error ||
          (cancelled ? "DAG run cancelled" : "DAG run failed"),
        cancelled,
        durationMs,
        timestamp: now(),
        raw: dagResult,
      });
    }

    return {
      requestedEngine: request.engine,
      engine: "dag-worktree",
      fellBack: selection.fellBack,
      ok,
      cancelled,
      ...(ok ? { resultText: summarizeDagResult(dagResult) } : {}),
      ...(!ok
        ? {
            errorMessage:
              dagResult.error ||
              (cancelled ? "DAG run cancelled" : "DAG run failed"),
          }
        : {}),
      durationMs,
      events,
      dagResult,
    };
  }
}

export function createHarnessEngineDispatcher(
  options: HarnessEngineDispatcherOptions = {},
): HarnessEngineDispatcher {
  return new HarnessEngineDispatcher(options);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function resolveNativeLoop(
  value: HarnessEngineDispatcherOptions["nativeLoop"],
): CodingRuntimeSession {
  if (!value) return new AgentToolLoopAdapter();
  if (isCodingSession(value)) return value;
  return new AgentToolLoopAdapter({ runner: value });
}

function resolveDagNodes(
  request: EngineDispatchRequest,
): readonly DagNodeSpec[] | undefined {
  if (request.dagNodes && request.dagNodes.length > 0) {
    return request.dagNodes;
  }
  const prompt = request.prompt?.trim();
  if (!prompt) return undefined;
  return [
    {
      id: "main",
      title: "main",
      prompt,
      dependsOn: [],
      engine: "path-c",
    },
  ];
}

function summarizeDagResult(result: DagRuntimeResult): string {
  const merged = result.nodes.filter((n) => n.status === "merged").length;
  return `DAG ${result.success ? "ok" : "failed"}: ${merged}/${result.nodes.length} nodes merged` +
    (result.finalHeadSha ? `; head=${result.finalHeadSha.slice(0, 8)}` : "");
}

function wrapPermissionHandler(
  handler: PermissionRequestHandler,
  emit: (event: UnifiedEngineEvent) => void,
): PermissionRequestHandler {
  return async (approvalRequest) => {
    emit({
      type: "permission_request",
      requestId: approvalRequest.requestId,
      toolName: approvalRequest.toolName,
      ...(approvalRequest.input !== undefined
        ? { input: approvalRequest.input }
        : {}),
      ...(approvalRequest.reason !== undefined
        ? { reason: approvalRequest.reason }
        : {}),
      timestamp: now(),
    });
    const decision: PermissionDecision = await handler(approvalRequest);
    return decision;
  };
}

/** Map dispatcher engine id → default CLI command name (for diagnostics). */
export function defaultCommandForEngine(
  engine: ExternalCliHarnessEngineId,
): string {
  switch (engine) {
    case "claude-code":
      return CLAUDE_CODE_COMMAND;
    case "codex-cli":
      return CODEX_COMMAND;
    case "acp":
      return ACP_DEFAULT_COMMAND;
  }
}
