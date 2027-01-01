/**
 * X14 — Remaining-task-budget cap for bash / run_shell timeouts.
 *
 * When the loop has a remaining wall-clock budget/deadline, every shell
 * command's effective timeout is capped so a single hung command or ad-hoc
 * stress script can never burn the entire task deadline and trigger an
 * unrecoverable outer abort (`timeout_or_hang`).
 *
 * Formula:
 *   Math.max(5_000, Math.min(requestedTimeoutMs, remainingBudgetMs - 20_000))
 *
 * When no remaining budget is known, the requested timeout is returned
 * unchanged (aside from a non-negative clamp).
 */

/** Floor so short probes still get a usable window. */
export const REMAINING_BUDGET_TIMEOUT_FLOOR_MS = 5_000;

/**
 * Reserve kept for loop bookkeeping / finalization after the shell exits.
 * Prevents a command from consuming the entire remaining wall-clock.
 */
export const REMAINING_BUDGET_TIMEOUT_RESERVE_MS = 20_000;

/**
 * Cap a shell command timeout against the loop's remaining wall-clock budget.
 */
export function capTimeoutToRemainingBudget(
  requestedTimeoutMs: number,
  remainingBudgetMs: number | null | undefined,
): number {
  const requested = Math.max(
    0,
    Math.floor(
      Number.isFinite(requestedTimeoutMs) ? requestedTimeoutMs : 0,
    ),
  );
  if (
    remainingBudgetMs === null ||
    remainingBudgetMs === undefined ||
    !Number.isFinite(remainingBudgetMs)
  ) {
    return requested;
  }
  const remaining = Math.floor(remainingBudgetMs);
  return Math.max(
    REMAINING_BUDGET_TIMEOUT_FLOOR_MS,
    Math.min(requested, remaining - REMAINING_BUDGET_TIMEOUT_RESERVE_MS),
  );
}
