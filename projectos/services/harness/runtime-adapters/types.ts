/**
 * Unified ACP-style coding runtime contract (Claude Code CLI, Codex CLI,
 * generic ACP JSON-RPC agents, and the built-in AgentToolLoop).
 *
 * Adapters spawn a local binary with an argv array (never a shell string),
 * stream normalized events, support native session resume, mid-run abort with
 * POSIX process-group cleanup, worktree binding, and structured approval hooks.
 */

export const CLAUDE_CODE_RUNTIME_ID = "claude-code" as const;
export const CODEX_RUNTIME_ID = "codex" as const;
export const ACP_RUNTIME_ID = "acp" as const;
export const BUILTIN_TOOL_LOOP_RUNTIME_ID = "builtin-tool-loop" as const;
/** Path C V13-4 flagship Cloud Agents API runtime. */
export const GROK_BUILD_RUNTIME_ID = "grok-build" as const;

/** Legacy two-CLI profile ids (still used by harness executor selection). */
export type RuntimeProfileId =
  | typeof CLAUDE_CODE_RUNTIME_ID
  | typeof CODEX_RUNTIME_ID;

/** Full Path C engine surface including ACP + built-in tool-loop + Grok Build. */
export type CodingEngineId =
  | RuntimeProfileId
  | typeof ACP_RUNTIME_ID
  | typeof BUILTIN_TOOL_LOOP_RUNTIME_ID
  | typeof GROK_BUILD_RUNTIME_ID;

export type RuntimePreference = RuntimeProfileId | "auto";

export type CodingEnginePreference = CodingEngineId | "auto";

export interface RuntimeUsage {
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number;
  totalCostUsd?: number;
  /**
   * Prompt-cache hit / cache-read tokens when the CLI JSON stream reports them
   * (Claude `cache_read_input_tokens`, Codex cached usage, ACP usage updates).
   */
  promptCacheHitTokens?: number;
}

/**
 * Path C V10-3 flagship stream vocabulary (emitted alongside legacy aliases).
 * Prefer these names for new consumers; adapters still emit `text_delta` /
 * `tool_result` / `diff_preview` for back-compat.
 */
export type FlagshipRuntimeStreamEventType =
  | "tool_start"
  | "tool_end"
  | "file_diff"
  | "assistant_delta"
  | "usage"
  | "error"
  | "done";

/**
 * X4-D production stream vocabulary (stable external contract).
 * Prefer these names for new workbench / trajectory consumers; see
 * `production-stream.ts` for the mapper from legacy events.
 */
export type ProductionRuntimeStreamEventType =
  | "token"
  | "tool_start"
  | "tool_end"
  | "file_edit"
  | "diagnostic"
  | "session_id"
  | "completed"
  | "error";

/**
 * X8-B extended stream vocabulary for native CLI adapters
 * (stdout/stderr chunks + heartbeat/progress + idle-stall notices).
 */
export type X8bRuntimeStreamEventType =
  | "stdout_chunk"
  | "stderr_chunk"
  | "heartbeat"
  | "progress"
  | "file_mutation_summary";

/** Default idle-stall watchdog (no stdout/stderr) before SIGTERM. */
export const DEFAULT_IDLE_STALL_TIMEOUT_MS = 120_000;

/** Default bounded retries after a transient disconnect / broken pipe. */
export const DEFAULT_MAX_DISCONNECT_RETRIES = 2;

/**
 * Normalized streaming events shared by every coding runtime adapter.
 * `file_change` is retained for back-compat; prefer `diff_preview` / `file_diff`.
 * V10-3 also emits `assistant_delta` / `tool_end` / `file_diff` aliases.
 * X4-D adds `token` / `file_edit` / `diagnostic` / `completed` production aliases.
 * X8-B adds `stdout_chunk` / `stderr_chunk` / `heartbeat` / `progress` /
 * `file_mutation_summary` for production-hardened CLI observability.
 */
export type RuntimeStreamEvent =
  | { type: "text_delta"; text: string }
  /** V10-3 alias of `text_delta`. */
  | { type: "assistant_delta"; text: string }
  /** X4-D production alias of `text_delta`. */
  | { type: "token"; text: string }
  | { type: "reasoning_delta"; text: string }
  | {
      type: "tool_start";
      toolCallId: string;
      name: string;
      input?: unknown;
    }
  | {
      type: "tool_result";
      toolCallId: string;
      name?: string;
      output?: string;
      isError?: boolean;
    }
  /** V10-3 / X4-D alias of `tool_result`. */
  | {
      type: "tool_end";
      toolCallId: string;
      name?: string;
      output?: string;
      isError?: boolean;
    }
  | {
      type: "diff_preview";
      path: string;
      kind: "add" | "update" | "delete";
      diff?: string;
    }
  /** V10-3 alias of `diff_preview`. */
  | {
      type: "file_diff";
      path: string;
      kind: "add" | "update" | "delete";
      diff?: string;
    }
  /** X4-D production alias of `diff_preview`. */
  | {
      type: "file_edit";
      path: string;
      kind: "add" | "update" | "delete";
      diff?: string;
    }
  | {
      type: "file_change";
      path: string;
      kind: "add" | "update" | "delete";
    }
  /**
   * Aggregated file-mutation summary (X8-B). Emitted after one or more
   * diff/file_change events so consumers can render a compact tally.
   */
  | {
      type: "file_mutation_summary";
      added: number;
      updated: number;
      deleted: number;
      paths: string[];
    }
  | {
      type: "approval_request";
      requestId: string;
      toolName: string;
      input?: unknown;
      reason?: string;
    }
  | { type: "session_id"; sessionId: string }
  | { type: "usage"; usage: RuntimeUsage }
  /** Raw stdout chunk (opt-in via `emitIoChunks`). */
  | { type: "stdout_chunk"; text: string }
  /** Raw stderr chunk (opt-in via `emitIoChunks`). */
  | { type: "stderr_chunk"; text: string }
  /**
   * Periodic liveness signal while the child process is still alive and the
   * idle-stall watchdog has not fired.
   */
  | {
      type: "heartbeat";
      elapsedMs: number;
      idleMs: number;
      message?: string;
    }
  /** Engine / adapter progress notice (ACP `$/progress`, tool mid-status, …). */
  | {
      type: "progress";
      message: string;
      percent?: number;
      code?: string;
    }
  /**
   * Non-fatal stream / parse / hang notice. Prefer this over `error` with
   * `fatal: false` for new emitters (malformed NDJSON, stall hints, …).
   */
  | {
      type: "diagnostic";
      message: string;
      code?: string;
      severity?: "info" | "warning" | "error";
    }
  | {
      type: "done";
      result?: string;
      usage?: RuntimeUsage;
      exitCode?: number | null;
      sessionId?: string;
    }
  /** X4-D production alias of `done`. */
  | {
      type: "completed";
      result?: string;
      usage?: RuntimeUsage;
      exitCode?: number | null;
      sessionId?: string;
    }
  | {
      type: "error";
      message: string;
      /** When true the run should stop; transient notices stay false. */
      fatal?: boolean;
    };

/** Alias used by the Path C CodingRuntimeSession surface. */
export type CodingRuntimeStreamEvent = RuntimeStreamEvent;

export type ApprovalDecision = "allow" | "deny" | "allow-session";

export interface ApprovalRequest {
  requestId: string;
  toolName: string;
  input?: unknown;
  reason?: string;
}

/**
 * Structured permission-approval result for headless / CI hooks.
 * Prefer this over stringly {@link ApprovalDecision} for new callers.
 */
export interface PermissionDecision {
  approved: boolean;
  /** Optional deny / allow rationale surfaced in logs / events. */
  reason?: string;
  /**
   * When `approved` is true, remember the decision for the rest of the run
   * (maps to legacy `"allow-session"`).
   */
  rememberForSession?: boolean;
}

/** Default wall-clock budget for a permission hook before safe-deny. */
export const DEFAULT_PERMISSION_TIMEOUT_MS = 15_000;

export type PermissionRequestHandler = (
  request: ApprovalRequest,
) => PermissionDecision | Promise<PermissionDecision>;

export type ApprovalRequestHandler = (
  request: ApprovalRequest,
) => ApprovalDecision | Promise<ApprovalDecision>;

/**
 * Worktree / cwd binding for an isolated coding run. `cwd` is required and
 * becomes the child process working directory. Optional metadata describes a
 * git worktree created by Path A delegation / sandbox.
 */
export interface WorktreeBinding {
  cwd: string;
  worktreePath?: string;
  branch?: string;
  baseRef?: string;
  isolated?: boolean;
}

export interface RuntimeProbeResult {
  id: CodingEngineId;
  available: boolean;
  command: string;
  version?: string;
  detail?: string;
}

export interface RuntimeRunInput {
  /** Absolute workspace directory; becomes the child process `cwd`. */
  cwd: string;
  /** User / task objective passed as a single argv element (no shell). */
  prompt: string;
  signal?: AbortSignal;
  /** Wall-clock limit; defaults are adapter-specific. */
  timeoutMs?: number;
  /**
   * Extra environment variables merged over a scrubbed process env
   * (`buildSanitizedCliEnv`). Never pass the full parent env.
   */
  env?: NodeJS.ProcessEnv;
  onEvent?: (event: RuntimeStreamEvent) => void;
  /**
   * Optional richer worktree metadata. When omitted, adapters synthesize
   * `{ cwd }` from `cwd`. Prefer `worktree.cwd` / `worktree.worktreePath`
   * for isolated Path A / DAG runs.
   */
  worktree?: WorktreeBinding;
  /**
   * Optional top-level worktree path alias. When `worktree` is omitted,
   * adapters bind `{ cwd: worktreePath ?? cwd, worktreePath }`.
   */
  worktreePath?: string;
  /**
   * Absolute workspace / repo root used as the containment boundary.
   * When set (or when `worktree.worktreePath` differs from `cwd`), adapters
   * reject path escapes outside this root before spawning.
   */
  workspaceRoot?: string;
  /** Resume an existing native session when the engine supports it. */
  sessionId?: string;
  /**
   * Alias of {@link sessionId} for follow-up turns (`--resume <id>` /
   * Codex `exec resume` / ACP `session/load`).
   */
  resumeSessionId?: string;
  /**
   * Structured permission/approval hook (legacy string decisions).
   * Prefer {@link onPermissionRequest} for new code.
   */
  onApprovalRequest?: ApprovalRequestHandler;
  /**
   * Structured permission-approval hook. When both hooks are set,
   * `onPermissionRequest` wins. Timed out / missing decisions deny safely
   * so headless CI never hangs on interactive stdin.
   */
  onPermissionRequest?: PermissionRequestHandler;
  /**
   * Wall-clock budget for a single permission hook invocation.
   * Defaults to {@link DEFAULT_PERMISSION_TIMEOUT_MS}; timeout → deny.
   */
  permissionTimeoutMs?: number;
  /**
   * Idle-stall watchdog: kill the child when no stdout/stderr arrives for
   * this many ms. `0` disables. Defaults to adapter
   * {@link DEFAULT_IDLE_STALL_TIMEOUT_MS} when unset.
   */
  idleStallTimeoutMs?: number;
  /**
   * Emit periodic `heartbeat` events while the child is alive.
   * `0` disables. Defaults to `Math.min(15_000, idleStallTimeoutMs / 2)`
   * when an idle stall watchdog is active.
   */
  heartbeatIntervalMs?: number;
  /**
   * When true, also emit raw `stdout_chunk` / `stderr_chunk` events
   * (capped). Default false to avoid flooding consumers.
   */
  emitIoChunks?: boolean;
  /**
   * Bounded retries after a transient disconnect / broken pipe when a
   * native session id is known. `0` disables. Default
   * {@link DEFAULT_MAX_DISCONNECT_RETRIES}.
   */
  maxDisconnectRetries?: number;
}

/** Path C run input (worktree-first; `cwd` derived when absent). */
export interface CodingRuntimeRunInput {
  prompt: string;
  worktree: WorktreeBinding;
  signal?: AbortSignal;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  sessionId?: string;
  resumeSessionId?: string;
  workspaceRoot?: string;
  onEvent?: (event: CodingRuntimeStreamEvent) => void;
  onApprovalRequest?: ApprovalRequestHandler;
  onPermissionRequest?: PermissionRequestHandler;
  permissionTimeoutMs?: number;
  idleStallTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  emitIoChunks?: boolean;
  maxDisconnectRetries?: number;
}

export interface RuntimeHangDiagnostics {
  runner: string;
  lastStartedTest: string | null;
  unfinishedTest: string | null;
  passedCount: number | null;
  failedCount: number | null;
  rootCauseHint: string;
  diagnosticBlock: string;
  elapsedMs: number;
  command: string;
}

export interface RuntimeRunResult {
  ok: boolean;
  cancelled: boolean;
  timedOut: boolean;
  /**
   * True when the idle-stall watchdog killed the child after no I/O
   * (distinct from wall-clock `timedOut`).
   */
  stalled?: boolean;
  exitCode: number | null;
  resultText?: string;
  usage?: RuntimeUsage;
  events: RuntimeStreamEvent[];
  errorMessage?: string;
  /** Native session id captured for `--resume` / follow-ups. */
  sessionId?: string;
  /** Present when the CLI stalled and was killed after the wall-clock timeout. */
  hangDiagnostics?: RuntimeHangDiagnostics;
  /** How many transient disconnect retries were attempted (0 = none). */
  disconnectRetries?: number;
}

export interface RuntimeAdapter {
  readonly id: RuntimeProfileId;
  readonly label: string;
  readonly command: string;
  /** Build the argv array that would be spawned (no shell). */
  buildArgv(
    input: Pick<RuntimeRunInput, "prompt" | "cwd" | "sessionId">,
  ): string[];
  probe(): Promise<RuntimeProbeResult>;
  run(input: RuntimeRunInput): Promise<RuntimeRunResult>;
  /**
   * Continue an existing native session with a follow-up prompt.
   * Default adapters implement this via `run({ …, sessionId })`.
   */
  resumeSession?(
    sessionId: string,
    followUpPrompt: string,
    input?: Omit<RuntimeRunInput, "prompt" | "sessionId">,
  ): Promise<RuntimeRunResult>;
}

/**
 * Unified ACP-style session contract shared by Claude Code, Codex, generic
 * ACP JSON-RPC agents, and the built-in AgentToolLoop.
 */
export interface CodingRuntimeSession {
  readonly engineId: CodingEngineId;
  readonly label: string;
  readonly command: string;
  probe(): Promise<RuntimeProbeResult>;
  run(input: CodingRuntimeRunInput): Promise<RuntimeRunResult>;
  resumeSession(
    sessionId: string,
    followUpPrompt: string,
    input?: Omit<CodingRuntimeRunInput, "prompt" | "sessionId">,
  ): Promise<RuntimeRunResult>;
}

/**
 * Resolve the effective native session id for a run
 * (`resumeSessionId` wins over `sessionId` when both are set).
 */
export function resolveResumeSessionId(input: {
  sessionId?: string;
  resumeSessionId?: string;
}): string | undefined {
  const resume = input.resumeSessionId?.trim();
  if (resume) return resume;
  const session = input.sessionId?.trim();
  return session || undefined;
}

/**
 * Resolve the worktree / cwd binding for a legacy {@link RuntimeRunInput}.
 */
export function resolveWorktreeBinding(input: RuntimeRunInput): WorktreeBinding {
  if (input.worktree) {
    const cwd = input.worktree.cwd?.trim() || input.cwd;
    return {
      ...input.worktree,
      cwd,
      ...(input.worktreePath && !input.worktree.worktreePath
        ? { worktreePath: input.worktreePath }
        : {}),
    };
  }
  const worktreePath = input.worktreePath?.trim();
  if (worktreePath) {
    return {
      cwd: worktreePath,
      worktreePath,
      isolated: true,
    };
  }
  return { cwd: input.cwd };
}

/** Convert a legacy RuntimeRunInput into the Path C worktree-first shape. */
export function toCodingRunInput(input: RuntimeRunInput): CodingRuntimeRunInput {
  const sessionId = resolveResumeSessionId(input);
  return {
    prompt: input.prompt,
    worktree: resolveWorktreeBinding(input),
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    ...(input.env ? { env: input.env } : {}),
    ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(input.resumeSessionId
      ? { resumeSessionId: input.resumeSessionId }
      : {}),
    ...(input.onEvent ? { onEvent: input.onEvent } : {}),
    ...(input.onApprovalRequest
      ? { onApprovalRequest: input.onApprovalRequest }
      : {}),
    ...(input.onPermissionRequest
      ? { onPermissionRequest: input.onPermissionRequest }
      : {}),
    ...(input.permissionTimeoutMs !== undefined
      ? { permissionTimeoutMs: input.permissionTimeoutMs }
      : {}),
    ...(input.idleStallTimeoutMs !== undefined
      ? { idleStallTimeoutMs: input.idleStallTimeoutMs }
      : {}),
    ...(input.heartbeatIntervalMs !== undefined
      ? { heartbeatIntervalMs: input.heartbeatIntervalMs }
      : {}),
    ...(input.emitIoChunks !== undefined
      ? { emitIoChunks: input.emitIoChunks }
      : {}),
    ...(input.maxDisconnectRetries !== undefined
      ? { maxDisconnectRetries: input.maxDisconnectRetries }
      : {}),
  };
}

/** Convert Path C input back to the argv/spawn-friendly RuntimeRunInput. */
export function toRuntimeRunInput(
  input: CodingRuntimeRunInput,
): RuntimeRunInput {
  const sessionId = resolveResumeSessionId(input);
  return {
    cwd: input.worktree.cwd,
    prompt: input.prompt,
    worktree: input.worktree,
    ...(input.worktree.worktreePath
      ? { worktreePath: input.worktree.worktreePath }
      : {}),
    ...(input.workspaceRoot ? { workspaceRoot: input.workspaceRoot } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    ...(input.env ? { env: input.env } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(input.resumeSessionId
      ? { resumeSessionId: input.resumeSessionId }
      : {}),
    ...(input.onEvent ? { onEvent: input.onEvent } : {}),
    ...(input.onApprovalRequest
      ? { onApprovalRequest: input.onApprovalRequest }
      : {}),
    ...(input.onPermissionRequest
      ? { onPermissionRequest: input.onPermissionRequest }
      : {}),
    ...(input.permissionTimeoutMs !== undefined
      ? { permissionTimeoutMs: input.permissionTimeoutMs }
      : {}),
    ...(input.idleStallTimeoutMs !== undefined
      ? { idleStallTimeoutMs: input.idleStallTimeoutMs }
      : {}),
    ...(input.heartbeatIntervalMs !== undefined
      ? { heartbeatIntervalMs: input.heartbeatIntervalMs }
      : {}),
    ...(input.emitIoChunks !== undefined
      ? { emitIoChunks: input.emitIoChunks }
      : {}),
    ...(input.maxDisconnectRetries !== undefined
      ? { maxDisconnectRetries: input.maxDisconnectRetries }
      : {}),
  };
}
