/** How long after workspace `ready` catch-up notices stay mailbox-only. */
export const REPO_OPEN_SILENT_WINDOW_MS = 4_000

/**
 * Provisional hold while open is in flight (before first `ready` paint).
 * Long enough to cover slow opens without leaving the window stuck forever.
 */
export const REPO_OPEN_SILENT_PROVISIONAL_MS = 60_000

export function isWithinRepoOpenSilentWindow(
  untilMs: number,
  nowMs = Date.now(),
): boolean {
  return Number.isFinite(untilMs) && untilMs > 0 && nowMs < untilMs
}

export function provisionalRepoOpenSilentUntil(nowMs = Date.now()): number {
  return nowMs + REPO_OPEN_SILENT_PROVISIONAL_MS
}

export function readyRepoOpenSilentUntil(nowMs = Date.now()): number {
  return nowMs + REPO_OPEN_SILENT_WINDOW_MS
}
