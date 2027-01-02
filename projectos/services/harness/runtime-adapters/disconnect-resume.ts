/**
 * Milestone X8-B — Resilient disconnect recovery for native CLI adapters.
 *
 * When a Claude Code / Codex / ACP subprocess exits with a transient
 * disconnect (broken pipe, EPIPE, ECONNRESET, abrupt SIGPIPE, …) and a
 * native session id / checkpoint cursor is known, retry with bounded
 * resume rather than failing the whole run.
 */

import {
  DEFAULT_MAX_DISCONNECT_RETRIES,
  type RuntimeRunResult,
  type RuntimeStreamEvent,
} from "./types.js";
import {
  persistCheckpointCursor,
  type RuntimeSessionAdapterId,
  type RuntimeSessionCheckpoint,
} from "./session-store.js";

export { DEFAULT_MAX_DISCONNECT_RETRIES };

const TRANSIENT_MESSAGE_RE =
  /broken pipe|epipe|econnreset|econnrefused|socket hang up|connection reset|EPIPE|ECONNRESET|SIGPIPE|EOF|disconnect(?:ed)?|temporarily unavailable|try again|EAGAIN|ETIMEDOUT|network.*(error|fail)|transport.*(error|close)/iu;

/** SIGPIPE is the only exit code treated as transient without a message match. */
const SIGPIPE_EXIT_CODE = 128 + 13;

export function isTransientDisconnectMessage(message: string | undefined): boolean {
  if (!message?.trim()) return false;
  return TRANSIENT_MESSAGE_RE.test(message);
}

export function isTransientDisconnectResult(result: {
  ok: boolean;
  cancelled?: boolean;
  timedOut?: boolean;
  stalled?: boolean;
  exitCode?: number | null;
  errorMessage?: string;
  spawnError?: string;
  events?: readonly RuntimeStreamEvent[];
}): boolean {
  if (result.ok) return false;
  if (result.cancelled || result.timedOut || result.stalled) return false;

  const messages: string[] = [];
  if (result.errorMessage) messages.push(result.errorMessage);
  if (result.spawnError) messages.push(result.spawnError);
  for (const event of result.events ?? []) {
    if (event.type === "error" && event.message) {
      messages.push(event.message);
    }
    if (
      event.type === "diagnostic" &&
      (event.code === "disconnect" || event.code === "disconnect_retry")
    ) {
      messages.push(event.message);
    }
  }
  if (messages.some(isTransientDisconnectMessage)) return true;

  // Bare SIGPIPE with no semantic fatal error is treated as a reconnectable
  // disconnect. Plain exit 1 is too common (policy deny, tool failure) to
  // auto-resume without a transient message match.
  if (result.exitCode === SIGPIPE_EXIT_CODE) {
    const hasNonTransientFatal = (result.events ?? []).some(
      (event) =>
        event.type === "error" &&
        event.fatal === true &&
        !isTransientDisconnectMessage(event.message),
    );
    return !hasNonTransientFatal;
  }
  return false;
}

/**
 * Build a durable checkpoint cursor from the normalized event stream so a
 * disconnect resume can report progress and preserve the session id.
 */
export function checkpointFromEvents(
  events: readonly RuntimeStreamEvent[],
  sessionId?: string,
): RuntimeSessionCheckpoint {
  let lastToolCallId: string | undefined;
  let lastProgressMessage: string | undefined;
  let eventCount = 0;
  for (const event of events) {
    eventCount += 1;
    if (event.type === "tool_start" || event.type === "tool_end" || event.type === "tool_result") {
      lastToolCallId = event.toolCallId;
    }
    if (event.type === "progress") {
      lastProgressMessage = event.message;
    }
    if (event.type === "heartbeat" && event.message) {
      lastProgressMessage = event.message;
    }
  }
  return {
    eventCount,
    ...(sessionId ? { sessionId } : {}),
    ...(lastToolCallId ? { lastToolCallId } : {}),
    ...(lastProgressMessage ? { lastProgressMessage } : {}),
    updatedAt: new Date().toISOString(),
  };
}

export function resolveMaxDisconnectRetries(
  value: number | undefined,
  defaultValue = DEFAULT_MAX_DISCONNECT_RETRIES,
): number {
  if (value === undefined) return defaultValue;
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(5, Math.floor(value));
}

export interface DisconnectResumeAttemptMeta {
  attempt: number;
  maxAttempts: number;
  sessionId?: string;
  reason: string;
}

export interface RunWithDisconnectResumeInput<TInput> {
  /** Initial run input (may already include a resume session id). */
  input: TInput;
  /** Execute one attempt. */
  runOnce: (input: TInput, attempt: number) => Promise<RuntimeRunResult>;
  /** Extract / inject the native session id for resume. */
  getSessionId: (result: RuntimeRunResult, input: TInput) => string | undefined;
  withResumeSession: (input: TInput, sessionId: string) => TInput;
  maxDisconnectRetries?: number;
  /** Optional durable checkpoint persistence. */
  persist?: {
    workspaceRoot: string;
    adapter: RuntimeSessionAdapterId;
    enabled?: boolean;
  };
  onRetry?: (meta: DisconnectResumeAttemptMeta) => void;
  emit?: (event: RuntimeStreamEvent) => void;
}

/**
 * Run `runOnce`, and on transient disconnects with a known session id,
 * retry with resume up to `maxDisconnectRetries` times.
 */
export async function runWithDisconnectResume<TInput>(
  options: RunWithDisconnectResumeInput<TInput>,
): Promise<RuntimeRunResult> {
  const maxRetries = resolveMaxDisconnectRetries(options.maxDisconnectRetries);
  const maxAttempts = maxRetries + 1;
  let input = options.input;
  let lastResult: RuntimeRunResult | undefined;
  let disconnectRetries = 0;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const result = await options.runOnce(input, attempt);
    const sessionId = options.getSessionId(result, input)?.trim() || undefined;

    if (options.persist && options.persist.enabled !== false && sessionId) {
      persistCheckpointCursor({
        workspaceRoot: options.persist.workspaceRoot,
        adapter: options.persist.adapter,
        sessionId,
        checkpoint: checkpointFromEvents(result.events, sessionId),
        status: result.ok
          ? "ok"
          : result.timedOut || result.stalled
            ? "timed_out"
            : result.cancelled
              ? "cancelled"
              : "error",
      });
    }

    const annotated: RuntimeRunResult = {
      ...result,
      ...(disconnectRetries > 0 ? { disconnectRetries } : {}),
    };

    if (annotated.ok || attempt >= maxAttempts - 1) {
      return annotated;
    }

    if (!isTransientDisconnectResult(annotated) || !sessionId) {
      return annotated;
    }

    const reason =
      annotated.errorMessage ||
      annotated.events.find((e) => e.type === "error")?.message ||
      `transient disconnect (exit ${annotated.exitCode ?? "?"})`;

    disconnectRetries += 1;
    options.emit?.({
      type: "diagnostic",
      code: "disconnect_retry",
      severity: "warning",
      message: `Transient disconnect; resuming session ${sessionId} (retry ${disconnectRetries}/${maxRetries}): ${reason}`,
    });
    options.onRetry?.({
      attempt: disconnectRetries,
      maxAttempts: maxRetries,
      sessionId,
      reason,
    });

    input = options.withResumeSession(input, sessionId);
    lastResult = annotated;
  }

  return (
    lastResult ?? {
      ok: false,
      cancelled: false,
      timedOut: false,
      exitCode: null,
      events: [],
      errorMessage: "disconnect resume exhausted without a result",
      disconnectRetries,
    }
  );
}
