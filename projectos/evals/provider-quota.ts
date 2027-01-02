/**
 * X10-D — Provider quota / auth fail-fast detection & classification helpers.
 *
 * Milestone X9's 56-task DeepSeek run hit `HTTP 402 Insufficient Balance` on
 * the final tasks; the runner + failure miner misclassified those as
 * capability failures (`incomplete_plan` / `test_regression`). This module
 * centralizes detection so classifier, grader, suite runner, reports, and
 * the failure miner share one definition.
 */

/** Canonical taxonomy bucket for provider quota / auth exhaustion. */
export const PROVIDER_QUOTA_TAXONOMY = "provider_quota_error" as const;

/**
 * Detect HTTP 402 / Insufficient Balance / HTTP 401 / fatal quota exhaustion
 * signals in free-form provider or runner error text.
 *
 * Intentionally does NOT match soft rate-limit 429 (retryable) — only fatal
 * auth / payment / balance / quota-exhausted outcomes that cannot recover
 * within the same suite run.
 */
export const PROVIDER_QUOTA_ERROR_RE =
  /(?:\bHTTP\s*402\b|\b402\b[^.\n]{0,40}\b(?:payment|balance|quota|insufficient)\b|\bInsufficient\s+Balance\b|\binufficient\s+balance\b|\bHTTP\s*401\b|\b401\b[^.\n]{0,40}\b(?:unauthori[sz]ed|auth|invalid\s*(?:api\s*)?key|forbidden)\b|\bunauthori[sz]ed\b|\binvalid\s*(?:api\s*)?key\b|\bquota\s*(?:exceeded|exhausted|limit)\b|\bpayment\s*required\b|\bbilling\s*(?:error|required|issue)\b|\baccount\s*(?:balance|credit)\s*(?:too\s*low|exhausted|empty|insufficient)\b)/iu;

export type ProviderQuotaMatch = {
  matched: boolean;
  /** Short stable reason for reports / abort notes. */
  reason: string;
};

/**
 * True when `text` (error / notes / grader reason / tool error) indicates a
 * fatal provider quota or auth failure.
 */
export function isProviderQuotaErrorText(
  text: string | null | undefined,
): boolean {
  if (!text) return false;
  return PROVIDER_QUOTA_ERROR_RE.test(text);
}

/**
 * Inspect common trace / grade surfaces for a provider quota / auth signal.
 */
export function detectProviderQuotaError(input: {
  error?: string | null | undefined;
  notes?: string | null | undefined;
  stopReason?: string | null | undefined;
  reasons?: readonly string[] | undefined;
  toolErrors?: readonly string[] | undefined;
}): ProviderQuotaMatch {
  const parts: string[] = [];
  if (input.error) parts.push(input.error);
  if (input.notes) parts.push(input.notes);
  if (input.stopReason) parts.push(input.stopReason);
  for (const reason of input.reasons ?? []) parts.push(reason);
  for (const toolError of input.toolErrors ?? []) parts.push(toolError);
  const blob = parts.join("\n");
  if (!isProviderQuotaErrorText(blob)) {
    return { matched: false, reason: "" };
  }
  let reason = "Provider quota / auth error";
  if (/\bHTTP\s*402\b|Insufficient\s+Balance|payment\s*required/iu.test(blob)) {
    reason = "HTTP 402 / Insufficient Balance (provider quota exhausted)";
  } else if (/\bHTTP\s*401\b|unauthori[sz]ed|invalid\s*(?:api\s*)?key/iu.test(blob)) {
    reason = "HTTP 401 / unauthorized (provider auth failure)";
  } else if (/quota\s*(?:exceeded|exhausted|limit)/iu.test(blob)) {
    reason = "Provider quota exhausted";
  }
  return { matched: true, reason };
}

/** Suite / report flag: task is invalid for capability Pass@1 scoring. */
export const INVALID_DUE_TO_QUOTA = "invalid_due_to_quota" as const;

export type InvalidDueToQuotaFlag = typeof INVALID_DUE_TO_QUOTA;
