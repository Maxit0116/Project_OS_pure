import {
  DEFAULT_PERMISSION_TIMEOUT_MS,
  type ApprovalDecision,
  type ApprovalRequest,
  type ApprovalRequestHandler,
  type PermissionDecision,
  type PermissionRequestHandler,
  type RuntimeHangDiagnostics,
  type RuntimeRunResult,
  type RuntimeStreamEvent,
  type RuntimeUsage,
} from "./types.js";

/**
 * Collect session id + usage from a normalized event stream, preferring the
 * first session_id (canonical for Claude `--resume` — later system.init tags
 * on resume invocations are not trustworthy). Also honors X4-D `completed`
 * aliases of `done`.
 */
export function collectSessionMeta(events: readonly RuntimeStreamEvent[]): {
  sessionId?: string;
  usage?: RuntimeUsage;
  resultText?: string;
} {
  let sessionId: string | undefined;
  let usage: RuntimeUsage | undefined;
  let resultText: string | undefined;
  for (const event of events) {
    if (event.type === "session_id" && !sessionId) {
      sessionId = event.sessionId;
    }
    if (event.type === "usage") {
      usage = event.usage;
    }
    if (event.type === "done" || event.type === "completed") {
      if (event.usage) usage = event.usage;
      if (event.result !== undefined) resultText = event.result;
      if (event.sessionId && !sessionId) sessionId = event.sessionId;
    }
  }
  return {
    ...(sessionId !== undefined ? { sessionId } : {}),
    ...(usage !== undefined ? { usage } : {}),
    ...(resultText !== undefined ? { resultText } : {}),
  };
}

export function buildRunResult(input: {
  events: RuntimeStreamEvent[];
  cancelled: boolean;
  timedOut: boolean;
  stalled?: boolean;
  exitCode: number | null;
  spawnError?: string;
  resultTextOverride?: string;
  hangDiagnostics?: RuntimeHangDiagnostics;
  disconnectRetries?: number;
}): RuntimeRunResult {
  const meta = collectSessionMeta(input.events);
  const fatal = input.events.find(
    (event) => event.type === "error" && event.fatal,
  );
  const resultText = input.resultTextOverride ?? meta.resultText;
  const stalled = input.stalled === true;
  return {
    ok:
      !input.cancelled &&
      !input.timedOut &&
      !stalled &&
      !fatal &&
      input.exitCode === 0,
    cancelled: input.cancelled,
    timedOut: input.timedOut,
    ...(stalled ? { stalled: true } : {}),
    exitCode: input.exitCode,
    events: input.events,
    ...(resultText !== undefined ? { resultText } : {}),
    ...(meta.usage !== undefined ? { usage: meta.usage } : {}),
    ...(meta.sessionId !== undefined ? { sessionId: meta.sessionId } : {}),
    ...(input.hangDiagnostics
      ? { hangDiagnostics: input.hangDiagnostics }
      : {}),
    ...(input.disconnectRetries !== undefined && input.disconnectRetries > 0
      ? { disconnectRetries: input.disconnectRetries }
      : {}),
    ...(fatal && fatal.type === "error"
      ? { errorMessage: fatal.message }
      : input.spawnError
        ? { errorMessage: input.spawnError }
        : {}),
  };
}

function permissionToApproval(decision: PermissionDecision): ApprovalDecision {
  if (!decision.approved) return "deny";
  return decision.rememberForSession ? "allow-session" : "allow";
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout: () => T,
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.resolve(onTimeout());
  }
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(onTimeout());
    }, timeoutMs);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        // Hook threw → safe deny (never hang / never auto-allow on failure).
        resolve(onTimeout());
      },
    );
  });
}

export interface ResolveApprovalOptions {
  onApprovalRequest?: ApprovalRequestHandler;
  onPermissionRequest?: PermissionRequestHandler;
  /**
   * Wall-clock budget for the hook. Defaults to
   * {@link DEFAULT_PERMISSION_TIMEOUT_MS}. Timeout → deny.
   */
  timeoutMs?: number;
  /**
   * When no hook is registered, return this decision.
   * Default `"allow"` matches headless acceptEdits / workspace-write defaults.
   */
  defaultDecision?: ApprovalDecision;
}

/**
 * Resolve an approval decision with a hard timeout.
 *
 * Headless / CI runs MUST never hang waiting for interactive stdin: when a hook
 * is provided but does not settle within `timeoutMs`, the decision is `deny`.
 * Prefer {@link onPermissionRequest}; fall back to legacy
 * {@link onApprovalRequest}.
 */
export async function resolveApproval(
  request: ApprovalRequest,
  onApprovalRequestOrOptions?:
    | ApprovalRequestHandler
    | ResolveApprovalOptions,
  maybeTimeoutMs?: number,
): Promise<ApprovalDecision> {
  // Back-compat: resolveApproval(req, handler) and resolveApproval(req, handler, ms)
  let options: ResolveApprovalOptions;
  if (typeof onApprovalRequestOrOptions === "function") {
    options = {
      onApprovalRequest: onApprovalRequestOrOptions,
      ...(maybeTimeoutMs !== undefined ? { timeoutMs: maybeTimeoutMs } : {}),
    };
  } else {
    options = onApprovalRequestOrOptions ?? {};
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_PERMISSION_TIMEOUT_MS;
  const defaultDecision = options.defaultDecision ?? "allow";

  if (!options.onPermissionRequest && !options.onApprovalRequest) {
    return defaultDecision;
  }

  const denyOnTimeout = (): ApprovalDecision => "deny";

  if (options.onPermissionRequest) {
    const hook = options.onPermissionRequest;
    const decision = await withTimeout(
      Promise.resolve().then(() => hook(request)),
      timeoutMs,
      () => ({ approved: false, reason: "permission hook timed out" }),
    );
    return permissionToApproval(decision);
  }

  const hook = options.onApprovalRequest!;
  const decision = await withTimeout(
    Promise.resolve().then(() => hook(request)),
    timeoutMs,
    denyOnTimeout,
  );
  if (
    decision === "allow" ||
    decision === "deny" ||
    decision === "allow-session"
  ) {
    return decision;
  }
  return "deny";
}

/** Ensure a `done` event exists and carry exitCode / sessionId when known. */
export function ensureDoneEvent(
  events: RuntimeStreamEvent[],
  emit: (event: RuntimeStreamEvent) => void,
  opts: {
    exitCode: number | null;
    resultText?: string;
    sessionId?: string;
    usage?: RuntimeUsage;
  },
): void {
  const existing = events.find(
    (event) => event.type === "done" || event.type === "completed",
  );
  if (!existing) {
    emit({
      type: "done",
      exitCode: opts.exitCode,
      ...(opts.resultText !== undefined ? { result: opts.resultText } : {}),
      ...(opts.sessionId !== undefined ? { sessionId: opts.sessionId } : {}),
      ...(opts.usage !== undefined ? { usage: opts.usage } : {}),
    });
    return;
  }
  if (existing.type === "done" || existing.type === "completed") {
    if (existing.exitCode === undefined) existing.exitCode = opts.exitCode;
    if (existing.result === undefined && opts.resultText !== undefined) {
      existing.result = opts.resultText;
    }
    if (existing.sessionId === undefined && opts.sessionId !== undefined) {
      existing.sessionId = opts.sessionId;
    }
    if (existing.usage === undefined && opts.usage !== undefined) {
      existing.usage = opts.usage;
    }
  }
}

/**
 * Extract the canonical resume session id from a completed run result,
 * preferring an explicit result.sessionId then the first stream `session_id`.
 */
export function extractResumeSessionId(result: {
  sessionId?: string;
  events?: readonly RuntimeStreamEvent[];
}): string | undefined {
  const direct = result.sessionId?.trim();
  if (direct) return direct;
  if (!result.events) return undefined;
  return collectSessionMeta(result.events).sessionId?.trim() || undefined;
}
