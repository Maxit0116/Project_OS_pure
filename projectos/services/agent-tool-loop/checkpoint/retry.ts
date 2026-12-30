/**
 * Transient fault backoff & retry for provider 429 / 5xx / network (AG-07).
 *
 * Exponential backoff with full jitter, Retry-After respect, AbortSignal, and
 * an optional provider-fallback hook.
 */

import {
  DEFAULT_CHECKPOINT_RETRY_POLICY,
  type RetryFault,
  type RetryPolicy,
  type RetryableFaultKind,
  type WithRetryOptions,
  type WithRetryResult,
} from "./types.js";

export class CheckpointRetryAbortedError extends Error {
  readonly fault: RetryFault;

  constructor(fault: RetryFault) {
    super(fault.message || "Checkpoint retry aborted");
    this.name = "CheckpointRetryAbortedError";
    this.fault = fault;
  }
}

export class CheckpointRetryExhaustedError extends Error {
  readonly faults: RetryFault[];
  readonly attempts: number;
  readonly delaysMs: number[];

  constructor(input: {
    message: string;
    faults: RetryFault[];
    attempts: number;
    delaysMs: number[];
  }) {
    super(input.message);
    this.name = "CheckpointRetryExhaustedError";
    this.faults = input.faults;
    this.attempts = input.attempts;
    this.delaysMs = input.delaysMs;
  }
}

export async function cancellableSleep(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    throw new CheckpointRetryAbortedError({
      kind: "abort",
      message: "Aborted before retry sleep",
    });
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(
        new CheckpointRetryAbortedError({
          kind: "abort",
          message: "Aborted during retry sleep",
        }),
      );
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Parse Retry-After as delta-seconds or HTTP-date. Returns ms, capped to maxMs.
 */
export function parseRetryAfterMs(
  header: string | undefined,
  maxMs: number,
  nowMs: number = Date.now(),
): number | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;

  const asInt = Number(trimmed);
  if (Number.isFinite(asInt) && asInt >= 0) {
    return Math.min(asInt * 1000, maxMs);
  }

  const when = Date.parse(trimmed);
  if (!Number.isNaN(when)) {
    const delta = when - nowMs;
    if (delta > 0) return Math.min(delta, maxMs);
    return 0;
  }
  return null;
}

export function mergeRetryPolicy(
  partial?: Partial<RetryPolicy>,
): RetryPolicy {
  return {
    ...DEFAULT_CHECKPOINT_RETRY_POLICY,
    ...partial,
  };
}

/**
 * Full-jitter exponential backoff:
 *   delay = random(0, min(maxDelay, base * 2^(attempt-1)))
 * When Retry-After is present it wins (still capped), without extra jitter
 * below the server-requested wait.
 */
export function computeBackoffDelayMs(input: {
  attempt: number;
  policy: RetryPolicy;
  fault: RetryFault;
  random?: () => number;
  nowMs?: number;
}): number {
  const random = input.random ?? Math.random;
  const retryAfter = parseRetryAfterMs(
    input.fault.retryAfterHeader,
    input.policy.maxRetryAfterMs,
    input.nowMs,
  );
  if (retryAfter !== null) {
    return retryAfter;
  }

  const exp = Math.max(0, input.attempt - 1);
  const raw = Math.min(
    input.policy.maxDelayMs,
    input.policy.baseDelayMs * 2 ** exp,
  );
  const jitterRatio = Math.min(1, Math.max(0, input.policy.jitterRatio));
  if (jitterRatio <= 0) return raw;
  const floor = raw * (1 - jitterRatio);
  return Math.floor(floor + random() * (raw - floor));
}

export function classifyProviderError(error: unknown): RetryFault {
  if (error instanceof CheckpointRetryAbortedError) {
    return error.fault;
  }

  if (isAbortLike(error)) {
    return {
      kind: "abort",
      message: errorMessage(error),
      cause: error,
    };
  }

  const status = extractStatus(error);
  const retryAfterHeader = extractRetryAfterHeader(error);

  if (status === 429) {
    const fault: RetryFault = {
      kind: "rate_limit",
      status: 429,
      message: errorMessage(error) || "HTTP 429 rate limited",
      cause: error,
    };
    if (retryAfterHeader !== undefined) {
      fault.retryAfterHeader = retryAfterHeader;
    }
    return fault;
  }

  if (status !== undefined && status >= 500 && status <= 599) {
    const fault: RetryFault = {
      kind: "server_error",
      status,
      message: errorMessage(error) || `HTTP ${status} server error`,
      cause: error,
    };
    if (retryAfterHeader !== undefined) {
      fault.retryAfterHeader = retryAfterHeader;
    }
    return fault;
  }

  if (isNetworkLike(error)) {
    return {
      kind: "network",
      message: errorMessage(error) || "Transient network error",
      cause: error,
    };
  }

  if (status !== undefined) {
    return {
      kind: "non_retryable",
      status,
      message: errorMessage(error) || `HTTP ${status}`,
      cause: error,
    };
  }

  return {
    kind: "non_retryable",
    message: errorMessage(error) || "Non-retryable error",
    cause: error,
  };
}

export function isRetryableFault(kind: RetryableFaultKind): boolean {
  return kind === "rate_limit" || kind === "server_error" || kind === "network";
}

/**
 * Run `operation` with exponential backoff + jitter until success, abort, or
 * exhaustion. Optionally switches providers via `providerFallback`.
 */
export async function withTransientRetry<T>(
  options: WithRetryOptions<T>,
): Promise<WithRetryResult<T>> {
  const policy = mergeRetryPolicy(options.policy);
  const sleep = options.sleep ?? cancellableSleep;
  const classify = options.classify ?? classifyProviderError;
  const delaysMs: number[] = [];
  const faults: RetryFault[] = [];
  let usedProviderFallback = false;
  let operation = options.operation;

  if (options.signal?.aborted) {
    throw new CheckpointRetryAbortedError({
      kind: "abort",
      message: "Aborted before first attempt",
    });
  }

  for (let attempt = 1; attempt <= policy.maxAttempts; attempt += 1) {
    if (options.signal?.aborted) {
      throw new CheckpointRetryAbortedError({
        kind: "abort",
        message: "Aborted before attempt",
      });
    }

    try {
      const value = await operation();
      return {
        value,
        attempts: attempt,
        delaysMs,
        faults,
        usedProviderFallback,
      };
    } catch (error) {
      const fault = classify(error) ?? {
        kind: "non_retryable" as const,
        message: errorMessage(error),
        cause: error,
      };
      faults.push(fault);

      if (fault.kind === "abort" || options.signal?.aborted) {
        throw new CheckpointRetryAbortedError(fault);
      }

      if (!isRetryableFault(fault.kind)) {
        throw error;
      }

      const canRetry = attempt < policy.maxAttempts;
      if (!canRetry) {
        if (options.providerFallback) {
          const fallbackOp = await options.providerFallback.onProviderFault(
            fault,
            attempt,
          );
          if (fallbackOp) {
            usedProviderFallback = true;
            operation = fallbackOp as () => Promise<T>;
            try {
              const value = await operation();
              return {
                value,
                attempts: attempt + 1,
                delaysMs,
                faults,
                usedProviderFallback,
              };
            } catch (fallbackError) {
              const fallbackFault = classify(fallbackError) ?? {
                kind: "non_retryable" as const,
                message: errorMessage(fallbackError),
                cause: fallbackError,
              };
              faults.push(fallbackFault);
              throw new CheckpointRetryExhaustedError({
                message: `Retry exhausted after provider fallback: ${fallbackFault.message}`,
                faults,
                attempts: attempt + 1,
                delaysMs,
              });
            }
          }
        }

        throw new CheckpointRetryExhaustedError({
          message: `Retry exhausted after ${attempt} attempt(s): ${fault.message}`,
          faults,
          attempts: attempt,
          delaysMs,
        });
      }

      const delayMs = computeBackoffDelayMs({
        attempt,
        policy,
        fault,
        ...(options.random ? { random: options.random } : {}),
      });
      delaysMs.push(delayMs);
      options.onRetry?.({ attempt, delayMs, fault });
      await sleep(delayMs, options.signal);
    }
  }

  throw new CheckpointRetryExhaustedError({
    message: "Retry exhausted",
    faults,
    attempts: policy.maxAttempts,
    delaysMs,
  });
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return String(error);
}

function isAbortLike(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = "name" in error ? String((error as { name?: unknown }).name) : "";
  const message = errorMessage(error);
  return (
    name === "AbortError" ||
    /aborted|cancelled|canceled/i.test(message)
  );
}

function isNetworkLike(error: unknown): boolean {
  const message = errorMessage(error);
  return /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network|fetch failed|temporarily unavailable/i.test(
    message,
  );
}

function extractStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const record = error as Record<string, unknown>;
  for (const key of ["status", "statusCode", "httpStatus"] as const) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  if (record.response && typeof record.response === "object") {
    const status = (record.response as { status?: unknown }).status;
    if (typeof status === "number" && Number.isFinite(status)) return status;
  }
  return undefined;
}

function extractRetryAfterHeader(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const record = error as Record<string, unknown>;
  if (typeof record.retryAfter === "string") return record.retryAfter;
  if (typeof record.retryAfter === "number") return String(record.retryAfter);

  const headers =
    (record.headers as Record<string, unknown> | undefined) ??
    ((record.response as { headers?: Record<string, unknown> } | undefined)
      ?.headers as Record<string, unknown> | undefined);
  if (!headers || typeof headers !== "object") return undefined;

  const direct =
    headers["retry-after"] ??
    headers["Retry-After"] ??
    headers["RETRY-AFTER"];
  if (typeof direct === "string") return direct;
  if (typeof direct === "number") return String(direct);

  // Headers object with .get (Fetch API)
  if (typeof (headers as { get?: unknown }).get === "function") {
    const value = (
      headers as { get: (name: string) => string | null }
    ).get("retry-after");
    if (value) return value;
  }
  return undefined;
}
