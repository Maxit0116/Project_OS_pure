/**
 * ProviderRetry — generic async retry wrapper for LLM / provider HTTP clients.
 *
 * Supports Retry-After (delta-seconds & HTTP-date), exponential backoff with
 * jitter, AbortSignal cancellation, and a hard fail-fast set so auth / quota
 * errors never burn retries.
 */

export const RETRYABLE_HTTP_STATUSES = [
  429, 502, 503, 504, 529,
] as const;

export const FAIL_FAST_HTTP_STATUSES = [
  400, 401, 402, 403, 404,
] as const;

export const RETRYABLE_SYSTEM_ERROR_CODES = [
  "ECONNRESET",
  "ETIMEDOUT",
  "EPIPE",
] as const;

export type ProviderRetryOptions = {
  /** Total attempts including the first try. Default 4. */
  maxAttempts?: number;
  /** Base delay for exponential backoff. Default 200ms. */
  baseDelayMs?: number;
  /** Cap for computed backoff (Retry-After may still be capped separately). */
  maxDelayMs?: number;
  /** Absolute max wait honoring a single Retry-After header. Default 60s. */
  maxRetryAfterMs?: number;
  /** Jitter ratio in [0, 1]. Default 0.2 (±20%). */
  jitterRatio?: number;
  signal?: AbortSignal;
  /** Injected sleeper (tests). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Injected clock (tests). */
  now?: () => number;
  /** Injected RNG in [0, 1) (tests). */
  random?: () => number;
  /** Optional override for retry classification. */
  isRetryable?: (error: unknown) => boolean;
};

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly retryable: boolean;

  constructor(
    status: number,
    message?: string,
    headers: Record<string, string> = {},
  ) {
    super(message ?? `HTTP ${status}`);
    this.name = "ProviderHttpError";
    this.status = status;
    this.headers = normalizeHeaderMap(headers);
    this.retryable = (RETRYABLE_HTTP_STATUSES as readonly number[]).includes(
      status,
    );
  }
}

export class ProviderRetryAbortedError extends Error {
  constructor(message = "Provider retry aborted") {
    super(message);
    this.name = "ProviderRetryAbortedError";
  }
}

function normalizeHeaderMap(
  headers: Record<string, string> | Headers | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  if (typeof (headers as Headers).forEach === "function") {
    (headers as Headers).forEach((value, key) => {
      out[key.toLowerCase()] = value;
    });
    return out;
  }
  for (const [key, value] of Object.entries(headers as Record<string, string>)) {
    if (typeof value === "string") out[key.toLowerCase()] = value;
  }
  return out;
}

function readErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === "string") return direct;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const nested = (cause as { code?: unknown }).code;
    if (typeof nested === "string") return nested;
  }
  return undefined;
}

function readHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  if (error instanceof ProviderHttpError) return error.status;
  const status = (error as { status?: unknown; statusCode?: unknown }).status
    ?? (error as { statusCode?: unknown }).statusCode;
  return typeof status === "number" && Number.isFinite(status)
    ? status
    : undefined;
}

function readRetryAfterHeader(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  if (error instanceof ProviderHttpError) {
    return error.headers["retry-after"];
  }
  const headers = (error as { headers?: unknown }).headers;
  if (!headers) return undefined;
  const map = normalizeHeaderMap(
    headers as Record<string, string> | Headers,
  );
  return map["retry-after"];
}

/**
 * Parse a Retry-After header value (delta-seconds or HTTP-date) into a delay
 * in milliseconds. Returns null when the header is missing or invalid.
 */
export function parseRetryAfterMs(
  header: string | null | undefined,
  options: { now?: number; maxMs?: number } = {},
): number | null {
  if (header == null) return null;
  const trimmed = header.trim();
  if (!trimmed) return null;

  const maxMs = options.maxMs ?? Number.POSITIVE_INFINITY;
  const now = options.now ?? Date.now();

  if (/^\d+(\.\d+)?$/u.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.min(seconds * 1000, maxMs);
  }

  const when = Date.parse(trimmed);
  if (Number.isNaN(when)) return null;
  const delta = when - now;
  if (delta <= 0) return 0;
  return Math.min(delta, maxMs);
}

export function isFailFastHttpStatus(status: number): boolean {
  return (FAIL_FAST_HTTP_STATUSES as readonly number[]).includes(status);
}

export function isRetryableHttpStatus(status: number): boolean {
  return (RETRYABLE_HTTP_STATUSES as readonly number[]).includes(status);
}

export function isRetryableSystemErrorCode(code: string | undefined): boolean {
  if (!code) return false;
  return (RETRYABLE_SYSTEM_ERROR_CODES as readonly string[]).includes(code);
}

/**
 * Classify whether an unknown thrown value is a transient provider failure.
 * Fail-fast HTTP statuses always return false.
 */
export function isTransientProviderError(error: unknown): boolean {
  if (error instanceof ProviderRetryAbortedError) return false;
  const status = readHttpStatus(error);
  if (typeof status === "number") {
    if (isFailFastHttpStatus(status)) return false;
    return isRetryableHttpStatus(status);
  }
  const code = readErrorCode(error);
  if (isRetryableSystemErrorCode(code)) return true;

  if (error instanceof Error) {
    const message = error.message.toLowerCase();
    if (
      message.includes("econnreset")
      || message.includes("etimedout")
      || message.includes("epipe")
    ) {
      return true;
    }
  }
  return false;
}

export async function cancellableSleep(
  ms: number,
  signal?: AbortSignal,
): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) throw new ProviderRetryAbortedError();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ProviderRetryAbortedError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function computeBackoffMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  jitterRatio: number,
  random: () => number,
): number {
  const exp = Math.min(
    maxDelayMs,
    baseDelayMs * 2 ** Math.max(0, attempt - 1),
  );
  if (jitterRatio <= 0) return exp;
  const jitter = exp * jitterRatio * (random() * 2 - 1);
  return Math.max(0, Math.min(maxDelayMs, Math.round(exp + jitter)));
}

/**
 * Run `fn` with transient-error retries. Attempt is 1-indexed.
 */
export async function withProviderRetry<T>(
  fn: (attempt: number) => Promise<T>,
  options: ProviderRetryOptions = {},
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 4);
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 200);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? 8_000);
  const maxRetryAfterMs = Math.max(0, options.maxRetryAfterMs ?? 60_000);
  const jitterRatio = Math.min(1, Math.max(0, options.jitterRatio ?? 0.2));
  const sleep = options.sleep ?? cancellableSleep;
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const classify = options.isRetryable ?? isTransientProviderError;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options.signal?.aborted) {
      throw new ProviderRetryAbortedError();
    }
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      const status = readHttpStatus(error);
      if (typeof status === "number" && isFailFastHttpStatus(status)) {
        throw error;
      }
      const retryable = classify(error);
      if (!retryable || attempt >= maxAttempts) {
        throw error;
      }

      const retryAfter = parseRetryAfterMs(readRetryAfterHeader(error), {
        now: now(),
        maxMs: maxRetryAfterMs,
      });
      const delay = retryAfter
        ?? computeBackoffMs(
          attempt,
          baseDelayMs,
          maxDelayMs,
          jitterRatio,
          random,
        );
      await sleep(delay, options.signal);
    }
  }

  throw lastError;
}
