import type {
  ApprovalDecision,
  ApprovalRequest,
  RuntimeHangDiagnostics,
  RuntimeRunResult,
  RuntimeStreamEvent,
  RuntimeUsage,
} from "./types.js";

/**
 * Collect session id + usage from a normalized event stream, preferring the
 * first session_id (canonical for Claude `--resume` — later system.init tags
 * on resume invocations are not trustworthy).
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
    if (event.type === "done") {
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
  exitCode: number | null;
  spawnError?: string;
  resultTextOverride?: string;
  hangDiagnostics?: RuntimeHangDiagnostics;
}): RuntimeRunResult {
  const meta = collectSessionMeta(input.events);
  const fatal = input.events.find(
    (event) => event.type === "error" && event.fatal,
  );
  const resultText = input.resultTextOverride ?? meta.resultText;
  return {
    ok:
      !input.cancelled &&
      !input.timedOut &&
      !fatal &&
      input.exitCode === 0,
    cancelled: input.cancelled,
    timedOut: input.timedOut,
    exitCode: input.exitCode,
    events: input.events,
    ...(resultText !== undefined ? { resultText } : {}),
    ...(meta.usage !== undefined ? { usage: meta.usage } : {}),
    ...(meta.sessionId !== undefined ? { sessionId: meta.sessionId } : {}),
    ...(input.hangDiagnostics
      ? { hangDiagnostics: input.hangDiagnostics }
      : {}),
    ...(fatal && fatal.type === "error"
      ? { errorMessage: fatal.message }
      : input.spawnError
        ? { errorMessage: input.spawnError }
        : {}),
  };
}

/**
 * Resolve an approval decision, defaulting to `allow` when no hook is
 * provided (matches headless acceptEdits / workspace-write defaults).
 */
export async function resolveApproval(
  request: ApprovalRequest,
  onApprovalRequest?: (
    request: ApprovalRequest,
  ) => ApprovalDecision | Promise<ApprovalDecision>,
): Promise<ApprovalDecision> {
  if (!onApprovalRequest) return "allow";
  const decision = await onApprovalRequest(request);
  if (decision === "allow" || decision === "deny" || decision === "allow-session") {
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
  const existing = events.find((event) => event.type === "done");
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
  if (existing.type === "done") {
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
